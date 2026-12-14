import { gorillaBoardSource, type BotAutoIntake, type IntakeCenterView } from "@amo-studio/protocol";
import { HostError } from "../../core/shared.js";
import { intakeCenter, saveIntakeCenter } from "./intake-center.js";
import { recommendLead } from "./intake-recommend.js";
import type { FeatureHost } from "../../core/feature.js";
import { gorillaReviewer, type GorillaCardDetail, type GorillaTeamBoard } from "../gorilla/board.js";
import type { PlaneBotJobs } from "./plane-bot-jobs.js";
import type { TeamBoardPoller } from "./team-board-poller.js";

/** A card that did not match, or whose intake failed, is not read again for this long; nor is a project that could not be listed. */
export const AUTO_INTAKE_RECHECK_MS = 5 * 60_000;
/** Card details read per round, so a large board is spread over several rounds instead of one burst. */
export const AUTO_INTAKE_READS_PER_ROUND = 20;
const PROJECTS_CACHE_MS = 5 * 60_000;

type Rule = { botId: string; workspaceId: string; rules: BotAutoIntake };
type CardFacts = { projectId: string; title: string; requester: string | null };

const fold = (text: string) => text.trim().toLowerCase();

export function intakeBranch(rules: BotAutoIntake, description?: string | null): string | undefined {
  if (!rules.allowCardBranch) return rules.startBranch;
  const lines = (description ?? "").split(/\r?\n/u).map((line) => line.trim()).filter((line) => /^起始分支\s*[:：]/u.test(line));
  if (!lines.length) return rules.startBranch;
  const branch = lines[0]!.replace(/^起始分支\s*[:：]/u, "").trim();
  if (lines.length !== 1 || !branch || /\s/u.test(branch) || branch.startsWith("amo/review/")) throw new Error("请在工单说明中只写一行「起始分支：本地分支名」，不能使用验收分支。");
  return branch;
}

export function autoIntakeMatches(rules: BotAutoIntake, card: CardFacts): boolean {
  if (rules.projectIds.length && !rules.projectIds.includes(card.projectId)) return false;
  const title = fold(card.title);
  if (rules.keywords.length && !rules.keywords.some((word) => title.includes(fold(word)))) return false;
  const requester = card.requester && fold(card.requester);
  return !rules.requesters.length || (!!requester && rules.requesters.some((name) => fold(name) === requester));
}

type Center = ReturnType<typeof intakeCenter>;
type Target = Pick<Rule, "botId" | "workspaceId">;

function plan({ settings, bots, revision }: Center) {
  const { dispatch } = settings;
  const candidates: Target[] = [], rules: Rule[] = [];
  const canDispatch = settings.enabled && dispatch.enabled && bots.some((bot) => bot.id === dispatch.dispatcherBotId && bot.canDispatch);
  for (const bot of bots) {
    if (!settings.enabled || bot.blocked || !bot.workspaceId) continue;
    const target = { botId: bot.id, workspaceId: bot.workspaceId };
    const rule = settings.rules.find((entry) => entry.botId === bot.id);
    if (rule?.conditions.enabled) rules.push({ ...target, rules: rule.conditions });
    if (canDispatch && dispatch.candidateBotIds.includes(bot.id)) candidates.push(target);
  }
  return { rules, revision, candidates, dispatch };
}
type Plan = ReturnType<typeof plan>;

export class PlaneBotAutoIntake {
  private readonly checks = new Map<string, NonNullable<IntakeCenterView["lastCheck"]>>();
  private lastCheck: IntakeCenterView["lastCheck"] = null;
  private readonly skipped = new Map<string, number>();
  private signature = "";
  private generation = 0;
  private projectCache?: { robotId: string; at: number; ids: string[] };
  private recommending?: AbortController;

  constructor(private readonly host: FeatureHost<"bots">, private readonly gorilla: GorillaTeamBoard, private readonly jobs: PlaneBotJobs,
    private readonly poller: TeamBoardPoller) {
    poller.add("bot-auto-intake", () => this.check());
  }

  view(): IntakeCenterView { return { ...intakeCenter(this.host), lastCheck: this.lastCheck }; }

  save(input: unknown): IntakeCenterView {
    saveIntakeCenter(this.host, input);
    this.refresh();
    return this.view();
  }

  status(botId: string) { return this.checks.get(botId) ?? null; }

  private report(message: string, targets: Target[] = []) {
    const eventAt = Date.now();
    this.lastCheck = { checkedAt: this.lastCheck?.checkedAt ?? eventAt, eventAt, message };
    for (const { botId } of targets) this.checks.set(botId, this.lastCheck);
  }

  watch(): void {
    this.refresh(false);
    this.host.on("event", (event) => {
      if (!["bots.changed", "settings.updated", "profiles.updated", "workspace.upserted", "workspace.removed"].includes(event.type)) return;
      try { this.refresh(); }
      catch (error) { this.host.log(`auto intake rules: ${String(error)}`); }
    });
  }

  private refresh(poke = true) {
    if (!this.host.store.db.isOpen) return;
    const current = plan(intakeCenter(this.host));
    const signature = this.poller.running && (current.rules.length || current.candidates.length) ? current.revision : "";
    if (signature === this.signature) return;
    this.signature = signature;
    this.generation++;
    this.recommending?.abort();
    this.recommending = undefined;
    this.skipped.clear();
    this.checks.clear();
    this.lastCheck = null;
    this.projectCache = undefined;
    if (signature && poke) void this.poller.poke();
  }

  private taken(projectId: string, itemId: string): boolean {
    return !!this.host.store.db.prepare(`SELECT 1 FROM plane_bot_jobs WHERE source = ? AND item_id = ?
      UNION ALL SELECT 1 FROM local_gorilla_board_links WHERE project_id = ? AND item_id = ?
      UNION ALL SELECT 1 FROM gorilla_board_dispatches WHERE project_id = ? AND item_id = ? LIMIT 1`)
      .get(gorillaBoardSource(projectId), itemId, projectId, itemId, projectId, itemId);
  }

  private async projectIds({ rules, dispatch, candidates }: Plan, now: number, robotId: string): Promise<string[]> {
    if (!rules.some((rule) => !rule.rules.projectIds.length)) {
      return [...new Set([...rules.flatMap((rule) => rule.rules.projectIds), ...(candidates.length ? dispatch.projectIds : [])])];
    }
    if (!this.projectCache || this.projectCache.robotId !== robotId || now - this.projectCache.at >= PROJECTS_CACHE_MS) {
      this.projectCache = { robotId, at: now, ids: (await this.gorilla.projects()).projects.map((project) => project.id) };
    }
    return this.projectCache.ids;
  }

  async check(now = Date.now()): Promise<void> {
    if (!this.poller.running) return;
    const current = plan(intakeCenter(this.host));
    const { rules, candidates, dispatch } = current;
    const targets = [...rules, ...candidates];
    if (!targets.length) return;
    const generation = this.generation;
    const active = () => generation === this.generation && this.poller.running;
    this.lastCheck = { ...this.lastCheck, checkedAt: now };
    for (const { botId } of targets) this.checks.set(botId, { ...this.status(botId), checkedAt: now });
    const failed = (error: unknown): never => {
      if (active()) this.report(`检查失败：${String(error)}`, targets);
      throw error;
    };
    const robot = await this.gorilla.currentRobot().catch(failed);
    if (!active()) return;
    if (!robot) { this.report("未连接猩球机器人。", targets); return; }
    const skip = (key: string) => { if (active()) this.skipped.set(key, now + AUTO_INTAKE_RECHECK_MS); };
    for (const [key, until] of this.skipped) if (until <= now) this.skipped.delete(key);
    let reads = 0;
    for (const projectId of await this.projectIds(current, now, robot.id).catch(failed)) {
      if (!active()) return;
      if (this.skipped.has(projectId)) continue;
      const interested = rules.filter(({ rules }) => !rules.projectIds.length || rules.projectIds.includes(projectId));
      const smart = candidates.length > 0 && dispatch.projectIds.includes(projectId);
      const warn = (message: string) => { if (active()) this.report(message, smart ? [...interested, ...candidates] : interested); };
      let cards: { id: string; role?: string }[];
      try { cards = await this.gorilla.robotCards(projectId); }
      catch (error) { warn(`读取看板失败，5 分钟后重试：${String(error)}`); this.host.log(`auto intake: list ${projectId}: ${String(error)}`); skip(projectId); continue; }
      for (const { id, role } of cards) {
        if (!active()) return;
        const key = `${projectId}:${id}`;
        if ((role && role !== "todo") || this.skipped.has(key) || this.taken(projectId, id)) continue;
        if (reads++ >= AUTO_INTAKE_READS_PER_ROUND) return;
        const detail = await this.gorilla.readCardForRobot(id, projectId, robot.id).then((result) => result.detail, (error: unknown) => {
          warn(`读取工单失败：${String(error)}`); this.host.log(`auto intake ${id}: ${String(error)}`); return null;
        });
        if (!active()) return;
        if (!detail || detail.card.role !== "todo" || detail.card.assignee?.kind !== "robot" || detail.card.assignee.id !== robot.id || this.taken(projectId, id)) {
          skip(key); continue;
        }
        const facts = { projectId, title: detail.card.title, requester: gorillaReviewer(detail)?.name ?? null };
        const match = interested.find((rule) => autoIntakeMatches(rule.rules, facts));
        const valid = () => active() && this.gorilla.cachedIdentity()?.id === robot.id && !this.taken(projectId, id) && intakeCenter(this.host).revision === current.revision;
        if (match) {
          if (await this.take(detail, robot.id, match, valid, match.rules)) return;
        } else if (smart && autoIntakeMatches({ ...dispatch, keywords: [] }, facts)) {
          if (this.recommending) continue;
          if (!valid()) return;
          // One recommendation at a time. Keep the shared poller free for the other Bots' pending questions.
          const controller = this.recommending = new AbortController();
          this.report(`${detail.card.key} 正在推荐主控`, candidates);
          skip(key);
          void recommendLead(this.host, dispatch.dispatcherBotId, candidates.map((bot) => bot.botId), facts.title, controller.signal)
            .then(async (lead) => {
              if (!valid()) {
                if (active()) this.report(`${detail.card.key} 已跳过：${this.taken(projectId, id) ? "工单已接走" : "接单条件已变化"}`, candidates);
                return;
              }
              const target = candidates.find((bot) => bot.botId === lead);
              if (!target) { this.report(`${detail.card.key} 未能确定主控，保留待办`, candidates); return; }
              await this.take(detail, robot.id, target, valid);
            }).catch((error: unknown) => this.host.log(`auto intake dispatch: ${String(error)}`))
            .finally(() => { if (controller === this.recommending) this.recommending = undefined; });
          return;
        } else this.report(`${detail.card.key} 未接单：标题关键词或提单人不匹配`, interested);
        skip(key);
      }
    }
  }

  private async take(detail: GorillaCardDetail, robotId: string, target: Target, valid: () => boolean, rules?: BotAutoIntake): Promise<boolean> {
    const { card } = detail;
    if (!valid()) return false;
    const check = () => {
      if (!valid()) throw new HostError("conflict", "接单条件已变化或工单已接走。");
    };
    const checkCard = (live: GorillaCardDetail) => {
      const next = live.card;
      if (next.role !== "todo" || next.assignee?.kind !== "robot" || next.assignee.id !== robotId ||
          next.title !== card.title || next.description !== card.description || JSON.stringify(gorillaReviewer(live)) !== JSON.stringify(gorillaReviewer(detail))) {
        throw new HostError("conflict", "工单已变更，等待重新检查。");
      }
    };
    const generation = this.generation;
    let startBranch: string | undefined;
    try {
      startBranch = rules ? intakeBranch(rules, card.description) : undefined;
      const job = await this.jobs.intake(card.id, { source: gorillaBoardSource(card.projectId), viewerId: robotId, botId: target.botId, workspaceId: target.workspaceId, startBranch }, { check, checkCard });
      if (generation === this.generation && this.poller.running) {
        const bot = intakeCenter(this.host).bots.find(({ id }) => id === job.botId);
        this.report(`已接单 ${card.key} · ${rules ? "规则匹配" : "智能分配"} → ${bot?.name ?? job.botId}`, [target]);
      }
      this.host.log(`auto intake: ${card.key} → Bot ${job.botId}`);
      return true;
    } catch (error) {
      if (generation === this.generation && this.poller.running) this.report(`${card.key} 未接单${startBranch ? `（${startBranch}）` : ""}：${String(error)}`, [target]);
      this.host.log(`auto intake ${card.id}: ${String(error)}`);
      return false;
    }
  }
}
