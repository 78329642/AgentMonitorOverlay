import { createHash, randomUUID } from "node:crypto";
import { BOT_FOLLOW_WHEN, DEFAULT_BOT_PREFERENCES, activeWorkSession, botCanSeeProject, botItemClosed, hasFormalReview, splitAnnotationRefs, splitRoleUpdate, teamWork,
  independentBotWork, readExecutionPlan, type SessionItem, type BotFollow, type BotInput, type BotWorkBoard, type BotWorkBrief, type BotWorkCard, type BotWorkRole, type BotWorkStart,
  type Id, type Session, type StudioBot, type Task, type TaskResult, type Workspace } from "@amo-studio/protocol";
import { boundedText, HostError } from "../../core/shared.js";
import { mentionedWorkspaces } from "../../core/workspace-mentions.js";
import { BotLeadStore } from "../../store/bot-leads.js";
import { BOT_COMMISSION_PREFIX } from "../../store/kv-keys.js";
import type { Store } from "../../store/store.js";
import { botsEnabled, homeModel } from "./data.js";
import type { BotsFeature } from "./service.js";

const prefix = "bots.work:";
const missing = () => new HostError("not_found", "没有可读取的本机任务。请检查项目范围或选择其他任务。");
const text = (value: string, max: number) => value.replace(/\s+/gu, " ").trim().slice(0, max);
const date = () => new Date().toISOString();
export const workSearchKey = (v: string) => v.normalize("NFKC").toLowerCase().replace(/[\s._-]+/gu, "");
const normal = workSearchKey;
type Start = Pick<BotWorkStart, "operationId" | "sessionId" | "sourceItemId" | "workspaceId"> & {
  taskId: Id; autonomous: boolean; fingerprint: string; sourceTaskId?: Id; resultId?: Id;
};
type Follow = BotFollow & { baseline: string; grant?: string; delivery?: boolean; invalid?: boolean };
type Saved = { follows: Follow[]; starts: Start[] };
type Principal = Pick<StudioBot, "id" | "taskId" | "homeSessionId" | "preferences" | "workspaceId" | "profileId" | "permission" | "enabled">;
type Callbacks = {
  latest(id: Id): TaskResult | undefined;
  accepted(task: Task, result: TaskResult, tasks: Task[]): boolean;
  create(bot: StudioBot, data: BotWorkStart, record: (task: Task) => void): Promise<unknown>;
  log(message: string): void;
};

function grant(bot: Principal, path: string) {
  return createHash("sha256").update(JSON.stringify([bot.profileId, bot.permission ?? null, path])).digest("hex");
}
function rootFor(task: Task, visible: Map<Id, Task>) {
  const visited = new Set<Id>();
  let root: Task | undefined = task;
  while (root?.managerTaskId && !visited.has(root.id)) {
    visited.add(root.id);
    root = visible.get(root.managerTaskId);
  }
  return root?.lead && root.topicId && root.holderBot && !root.managerTaskId ? root.id : undefined;
}

/** Key the source by the delivered local message, never by a forwarded request, group turn or a cached MCP client. */
export function directWorkMessage(store: Store, sessionId: Id) {
  const chat = store.getSession(sessionId);
  if (!chat?.taskId || !homeModel(store, chat) || store.getTask(chat.taskId)?.archivedAt) return;
  const item = store.findItems(sessionId, "user", {}, { newest: true, limit: 1 })[0];
  if (item?.type !== "user" || !item.fromPerson || item.delivery || item.botLetter || item.relayFromSessionId || item.answersDecisionId ||
    item.queuedFromDevice || item.id.startsWith("bot-request:") || item.delegationReport || item.queueCancelled) return;
  const body = splitAnnotationRefs(splitRoleUpdate(item.text).text).text.trim();
  if (body) return { id: item.id, text: body, images: !!item.images?.length };
}

export function workActivity(task: Task, sessions: readonly Session[], result: TaskResult | undefined, accepted: boolean, paused = false): Pick<BotWorkCard, "activity" | "status"> {
  const latest = sessions[0];
  if (paused) return { activity: "paused", status: "已暂停" };
  if (sessions.some(s => s.status === "awaiting-approval" || s.status === "awaiting-answer" || s.status === "awaiting-review"))
    return { activity: "waiting", status: "等你处理" };
  if (accepted) return { activity: "accepted", status: "验收通过" };
  if (result?.state === "submitted" && task.column === "review")
    return { activity: "review", status: task.managerTaskId ? "等主控验收" : "等你验收" };
  if (sessions.some(s => s.status === "running")) return { activity: "running", status: "执行中" };
  if (latest?.status === "error" || latest?.status === "interrupted") return { activity: "error", status: latest.status === "error" ? "执行失败" : "已中断" };
  if (result?.state === "returned") return { activity: "returned", status: "已退回" };
  if (task.column === "done") return hasFormalReview(task) ? { activity: "error", status: "交付需复核" } : { activity: "done", status: "已完成" };
  if (task.column === "review" && hasFormalReview(task)) return { activity: "idle", status: "尚未提交交付" };
  if (task.column === "review") return { activity: "review", status: "待审阅" };
  if (task.column === "todo") return { activity: "pending", status: "待开始" };
  if (task.lead) return { activity: "waiting", status: "等待进展" };
  return { activity: "idle", status: latest ? "尚未继续" : "未启动" };
}

function stamp(card: BotWorkCard) {
  return JSON.stringify([card.column, card.activity, card.ownerId, card.managerTaskId, card.evidence?.id, card.evidence?.state, card.progress?.accepted, card.progress?.total,
    card.checklist?.completed, card.checklist?.total, card.decision?.id, card.latestNote?.createdAt]);
}
function reached(f: Follow, card: BotWorkCard) {
  switch (f.when) {
    case "review": return card.activity === "review";
    case "accepted": return card.activity === "accepted";
    case "done": return card.column === "done" && (!card.formalReview || card.activity === "accepted");
    case "change": return stamp(card) !== f.baseline;
  }
}

function publicFollow({ baseline, grant: savedGrant, delivery, invalid, ...follow }: Follow): BotFollow {
  return follow;
}

/** Work is a projection. Only commitments and their delivery receipts live here, never a second task status. */
export class BotWork {
  private readonly subscribed = new Map<Id, Set<Id>>();
  private readonly pending = new Set<Id>();
  private scheduled = false;
  constructor(private readonly bots: BotsFeature, private readonly cb: Callbacks) {}
  private get store() { return this.bots.store; }

  private read(id: Id): Saved {
    const raw = this.store.getKv(prefix + id);
    if (!raw) return { follows: [], starts: [] };
    try {
      const data = JSON.parse(raw.value) as Saved;
      if (Array.isArray(data.follows) && Array.isArray(data.starts)) return data;
    } catch { /* Preserve the record instead of overwriting it. */ }
    throw new HostError("conflict", "工作记录无法读取，请先恢复记录。");
  }

  private index(id: Id, data: Saved) {
    const tasks = new Set(data.follows.filter(f => f.state === "watching" || f.delivery && f.state === "notified").map(f => f.taskId));
    if (tasks.size) this.subscribed.set(id, tasks);
    else this.subscribed.delete(id);
  }

  /** Invalidate write grants synchronously. A revoke and a later re-grant can occur before the queued event check. */
  scopeChanged(bot: Principal, project?: Workspace) {
    if (!this.subscribed.has(bot.id)) return;
    const saved = this.read(bot.id);
    let changed = false;
    for (const f of saved.follows) {
      if (f.state !== "watching" || project && f.workspaceId !== project.id) continue;
      const current = project ?? this.store.getWorkspace(f.workspaceId);
      if (current && botCanSeeProject(bot, current) && (!f.afterAcceptance || f.grant === grant(bot, current.path))) continue;
      this.finish(f, f.afterAcceptance ? "原工作范围或权限已变化，未启动后续任务。" : "原工作范围已变化，已停止跟进。");
      f.invalid = true;
      delete f.delivery;
      changed = true;
    }
    if (changed) this.save(bot.id, saved);
  }

  projectChanged(project: Workspace) {
    for (const id of this.subscribed.keys()) {
      try { this.scopeChanged(this.principal(id), project); }
      catch (error) { this.cb.log(`Cannot verify Bot work scope for ${id}: ${String(error)}`); }
    }
    this.schedule();
  }

  private save(id: Id, data: Saved) {
    this.store.setKv(prefix + id, JSON.stringify(data));
    this.index(id, data);
    this.bots.publish({ type: "bots.changed" });
  }

  clear(id: Id) {
    this.store.deleteKv(prefix + id);
    this.subscribed.delete(id);
    this.pending.delete(id);
  }

  private principal(id: Id): Principal {
    const row = this.store.db.prepare("SELECT data, task_id, home_session_id FROM studio_bots WHERE id = ? AND json_extract(data, '$.deletedAt') IS NULL").get(id) as { data: string; task_id: Id | null; home_session_id: Id | null } | undefined;
    if (!row) throw new HostError("not_found", "机器人已删除。");
    return { ...JSON.parse(row.data) as BotInput, id, taskId: row.task_id, homeSessionId: row.home_session_id };
  }

  caller(sessionId: Id) {
    const message = directWorkMessage(this.store, sessionId);
    const row = this.store.db.prepare("SELECT id FROM studio_bots WHERE home_session_id = ?").get(sessionId) as { id: Id } | undefined;
    if (!message || !row || !this.bots.localPeerTask(this.store.getSession(sessionId)?.taskId ?? null)) throw new HostError("read_only", "请在本机主聊天直接交代工作。转发、群聊和其他设备不能使用此入口。");
    return { bot: this.principal(row.id), message };
  }

  private assertActive(bot: Principal) {
    if (!botsEnabled(this.store) || !bot.enabled || (bot.taskId && this.store.getTask(bot.taskId)?.archivedAt))
      throw new HostError("read_only", "请先恢复机器人。");
  }

  private project(bot: Principal, id: Id) {
    const workspace = this.store.getWorkspace(id);
    if (!workspace || !botCanSeeProject(bot, workspace)) throw new HostError("read_only", "项目不在当前工作范围内，请核对档案中的可见项目和项目的可接卡 Bot 名单。");
    return workspace;
  }

  assertProject(botId: Id, id: Id) {
    this.project(this.principal(botId), id);
  }

  /** Resolve before filtering by access so a restricted name cannot redirect work to the default. */
  directTarget(bot: Principal, request: string) {
    if (!bot.preferences?.directWork) return;
    const projects = this.store.listWorkspaces().filter(w => !w.builtin);
    const named = mentionedWorkspaces(projects, request, true);
    if (named.length > 1) return;
    // An unknown project name or stale ID is not permission to use the default.
    if (!named.length && /\bws-[\w-]+|(?:项目|工程)\s*[:：]|(?:在|给|为)\s*(?!默认|当前|这个)[^\s，。！？]{1,80}?\s*(?:项目|工程)/iu.test(request)) return;
    const target = named[0] ?? projects.find(w => w.id === bot.workspaceId);
    return target && botCanSeeProject(bot, target) ? target.id : undefined;
  }

  private assertDirectWork(bot: Principal, data: BotWorkStart) {
    if (!data.sourceItemId) return;
    if (!bot.preferences?.directWork) throw new HostError("read_only", "请在档案中开启「主聊天直接开工」，或在工作页手动交办任务。");
    const message = data.sessionId && data.sessionId === bot.homeSessionId && directWorkMessage(this.store, data.sessionId);
    if (!message || message.id !== data.sourceItemId || message.text !== data.text || message.images)
      throw new HostError("read_only", "主聊天委托已变化，请核对本人最新一条文字消息。");
    if (this.directTarget(bot, message.text) !== data.workspaceId)
      throw new HostError("read_only", "无法确认目标项目。请在同一条委托中写明一个可见项目的全名或编号，同名时请使用编号。未指定时只能用可见的默认项目。");
  }

  watchedTaskIds() {
    return [...new Set([...this.subscribed.values()].flatMap(ids => [...ids]))];
  }

  followingCounts() {
    const counts: Record<Id, number> = {};
    for (const botId of this.subscribed.keys()) {
      const count = this.read(botId).follows.filter(f => f.state === "watching" && !f.delivery).length;
      if (count) counts[botId] = count;
    }
    return counts;
  }

  /** A private, read-only brief for the person. Query tasks in this Bot's scope only, never peers' private follow records. */
  brief(id: Id, workspaceId?: Id) {
    const bot = this.principal(id);
    const allowed = new Set(this.store.listWorkspaces().filter(w => (!workspaceId || w.id === workspaceId) && botCanSeeProject(bot, w)).map(w => w.id));
    const topics = new Set(this.store.listTopics().filter(t => !t.archivedAt).map(t => t.id));
    const followed = new Set(this.read(id).follows.filter(f => f.state === "watching" && allowed.has(f.workspaceId)).map(f => f.taskId));
    const tasks = this.store.listTasks().filter(t => !t.archivedAt && !t.remote && !t.botId && allowed.has(t.workspaceId) && (!t.topicId || topics.has(t.topicId)) &&
      (t.holderBot || t.capabilityBots?.length || followed.has(t.id)));
    const review = new Set(tasks.filter(t => !t.managerTaskId && hasFormalReview(t) && t.column === "review" && this.cb.latest(t.id)?.state === "submitted").map(t => t.id));
    const groups = teamWork(tasks, this.store.sessionsForTasks(tasks.map(t => t.id)), this.store.listDecisions({ state: "open" }), review, followed);
    return Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, { count: rows.length, recent: rows.slice(0, 8) }]));
  }

  private addProgress(cards: BotWorkCard[], groups: Map<Id, Session[]>) {
    if (!cards.length) return;
    const byId = new Map(cards.map(c => [c.taskId, c]));
    const ids = JSON.stringify([...byId.keys()]);
    // Codex moves a stopped main session back to idle. Only the last turn distinguishes an interrupt from a reply.
    const sessions = cards.flatMap(c => {
      const active = groups.get(c.taskId) ?? [];
      return c.activity === "idle" ? active.slice(0, 1) : active.filter(s => s.status === "running");
    });
    if (sessions.length) {
      const turns = this.store.db.prepare(`SELECT s.task_id AS id, json_extract(i.body, '$.startedAt') AS at, json_extract(i.body, '$.state') AS state,
        (SELECT p.body FROM items p WHERE p.session_id = s.id AND p.seq > i.seq AND json_valid(p.body)
          AND ((p.type = 'tool' AND json_extract(p.body, '$.name') = 'update_plan') OR
            (p.type = 'agent' AND substr(ltrim(json_extract(p.body, '$.markdown')), 1, 11) = '\`\`\`amo-plan'))
          ORDER BY p.seq DESC LIMIT 1) AS plan
        FROM json_each(?) t JOIN sessions s ON s.id = t.value JOIN items i ON i.rowid =
        (SELECT rowid FROM items WHERE session_id = t.value AND type = 'turn' ORDER BY seq DESC LIMIT 1)
        WHERE json_valid(i.body)`).all(JSON.stringify(sessions.map(s => s.id))) as { id: Id; at: string; state: string; plan: string | null }[];
      for (const t of turns) {
        const c = byId.get(t.id)!;
        if (c.activity === "running" && t.state === "running" && t.at && (!c.runningSince || t.at < c.runningSince)) c.runningSince = t.at;
        if (c.activity === "idle" && t.state === "interrupted") { c.activity = "error"; c.status = "已中断"; }
        if (t.plan && (groups.get(t.id) ?? []).filter(s => s.status === "running").length <= 1) {
          const plan = readExecutionPlan(JSON.parse(t.plan) as SessionItem);
          if (plan?.steps.length) {
            const current = t.state === "running" && plan.steps.find(step => step.status === "in-progress");
            c.plan = { completed: plan.completed, total: plan.steps.length, ...(current ? { current: text(current.title, 140) } : {}) };
          }
        }
      }
    }
    const notes = this.store.db.prepare(`SELECT n.task_id AS id, n.created_at AS at, substr(json_extract(n.body, '$.text'), 1, 220) AS note
      FROM json_each(?) t JOIN task_notes n ON n.rowid = (SELECT rowid FROM task_notes WHERE task_id = t.value ORDER BY created_at DESC, rowid DESC LIMIT 1)
      WHERE json_valid(n.body)`).all(ids) as { id: Id; at: string; note: string }[];
    for (const n of notes) {
      const card = byId.get(n.id)!;
      card.latestNote = { text: text(n.note, 220), createdAt: n.at };
      if (n.at > card.updatedAt) card.updatedAt = n.at;
    }
    const steps = this.store.db.prepare(`SELECT task_id AS id, json_extract(body, '$.done') AS done, substr(json_extract(body, '$.text'), 1, 160) AS title,
      json_extract(body, '$.doneAt') AS at FROM checklist_items WHERE task_id IN (SELECT value FROM json_each(?)) AND json_valid(body) ORDER BY task_id, position`)
      .all(ids) as { id: Id; done: number; title: string; at: string | null }[];
    for (const step of steps) {
      const card = byId.get(step.id)!;
      const checklist = card.checklist ??= { completed: 0, total: 0 };
      checklist.total++;
      if (step.done) checklist.completed++;
      else checklist.next ??= text(step.title, 160);
      if (step.at && step.at > card.updatedAt) card.updatedAt = step.at;
    }
    for (const card of cards) {
      if (card.activity === "idle" && card.status === "未启动" && (card.latestNote || card.checklist?.completed)) card.status = "暂无运行会话";
    }
    for (const d of this.store.listDecisions({ state: "open" })) {
      const card = d.taskId ? byId.get(d.taskId) : undefined;
      if (!card || !groups.get(card.taskId)?.some(s => s.id === d.sessionId)) continue;
      const recipient = d.routedToTaskId ? "lead" : d.audience === "plane-requester" ? "requester" : "person";
      if (card.decision?.recipient === "person") continue;
      card.decision = { id: d.id, question: text(d.question, 160), recipient };
      if (card.activity !== "paused") {
        card.activity = "waiting";
        delete card.runningSince;
        card.status = recipient === "person" ? "等你决定" : recipient === "lead" ? "等主控决定" : "等发起人";
      }
      if (d.createdAt > card.updatedAt) card.updatedAt = d.createdAt;
    }
  }

  private card(bot: Principal, task: Task, project: string, data: Saved, tasks: Task[], visible: Map<Id, Task>, sessions: Session[], topic?: string): BotWorkCard {
    const manager = task.managerTaskId && visible.get(task.managerTaskId);
    const origin = data.starts.find(r => r.taskId === task.id && r.workspaceId === task.workspaceId);
    const watch = data.follows.find(f => f.taskId === task.id && f.workspaceId === task.workspaceId && f.state !== "stopped");
    const roles: BotWorkRole[] = [];
    if (task.holderBot?.id === bot.id) roles.push(task.lead ? "lead" : "execute");
    if (!roles.length && task.capabilityBots?.some(member => member.id === bot.id)) roles.push("member");
    if (watch && (!roles.length || !watch.delivery && !roles.includes("execute"))) roles.push("follow");
    const latest = hasFormalReview(task) ? this.cb.latest(task.id) : undefined;
    const result = latest && (latest.managerTaskId ?? null) === (task.managerTaskId ?? null) ? latest : undefined;
    const term = task.lead && new BotLeadStore(this.store).currentTerm(task.id);
    const state = workActivity(task, sessions, result, !!result && result.state === "accepted" && this.cb.accepted(task, result, tasks), !!term && term.runState === "paused");
    if (term && (state.activity === "waiting" && state.status === "等待进展" || state.activity === "idle" || state.activity === "pending")) {
      if (term.runState === "failed" || term.runState === "needs-reconciliation") { state.activity = "error"; state.status = "主控需要处理"; }
      else if (term.runState === "pending" || term.runState === "starting") { state.activity = "pending"; state.status = "主控启动中"; }
      else if (term.runState === "running") { state.activity = "running"; state.status = "带队中"; }
    }
    const direct = task.lead ? [...visible.values()].filter(t => t.managerTaskId === task.id) : [];
    const accepted = direct.filter(child => {
      const last = this.cb.latest(child.id);
      return last?.state === "accepted" && this.cb.accepted(child, last, tasks);
    }).length;
    const source = origin?.sourceTaskId && visible.get(origin.sourceTaskId);
    const basis = source && this.cb.latest(source.id);
    const prerequisite = source && source.workspaceId === task.workspaceId && origin?.resultId ? {
      taskId: source.id, title: source.title, resultId: origin.resultId,
      current: !!basis && basis.id === origin.resultId && basis.state === "accepted" && this.cb.accepted(source, basis, tasks),
    } : undefined;
    const executions = independentBotWork(task) && task.holderBot?.id === bot.id && !task.holderSwitch
      ? sessions.filter(s => s.kind === "main" && !s.parentId && s.writer === "workbench") : [];
    return { taskId: task.id, title: task.title, workspaceId: task.workspaceId, project, roles, column: task.column,
      ...(executions.length === 1 ? { executionSessionId: executions[0]!.id } : {}),
      ...(state.activity === "accepted" && result ? { acceptedAt: result.userReview?.reviewedAt ?? result.updatedAt } : {}),
      formalReview: hasFormalReview(task), leadTaskId: rootFor(task, visible),
      ...(prerequisite ? { prerequisite } : {}),
      updatedAt: [task.updatedAt, sessions[0]?.updatedAt ?? "", result?.updatedAt ?? ""].sort().at(-1)!, ...state,
      ...(task.topicId && topic ? { topic, topicId: task.topicId } : {}),
      ...(manager ? { managerTaskId: manager.id, manager: manager.holderBot?.name ?? manager.title } : {}),
      ...(task.holderBot ? { owner: task.holderBot.name, ownerId: task.holderBot.id } : {}),
      ...(direct.length ? { progress: { accepted, total: direct.length } } : {}),
      ...(result && (state.activity === "accepted" || state.activity === "returned" || state.activity === "review" && result.state === "submitted") ?
        { evidence: { id: result.id, state: result.state, summary: text(result.summary, 220), verification: text(result.verification, 220) } } : {}),
      ...(origin ? { origin: origin.autonomous ? "autonomous" : "assigned", sourceSessionId: origin.sessionId, sourceItemId: origin.sourceItemId }
        : task.holderSource === "intake" || task.holderSource === "lead" ? { origin: task.holderSource } : {}),
      ...(watch ? { follow: { ...publicFollow(watch),
        ...(watch.continuedTaskId && visible.get(watch.continuedTaskId)?.workspaceId !== task.workspaceId ? { continuedTaskId: undefined } : {}) } } : {}) };
  }

  private sessionGroups(ids: Id[]) {
    const groups = new Map<Id, Session[]>();
    for (const session of this.store.sessionsForTasks(ids)) {
      if (!session.taskId || !activeWorkSession(session)) continue;
      const group = groups.get(session.taskId) ?? [];
      group.push(session);
      groups.set(session.taskId, group);
    }
    return groups;
  }

  // Read the directory in one batch. Only the holder/participant or an explicit follow can surface a task.
  directory(ids: Id[]): Record<Id, BotWorkBrief[]> {
    if (!ids.length) return {};
    const tasks = this.store.listTasks();
    const projects = this.store.listWorkspaces();
    const topics = new Set(this.store.listTopics().filter(t => !t.archivedAt).map(t => t.id));
    const local = tasks.filter(t => !t.archivedAt && !t.botId && !t.remote && (!t.topicId || topics.has(t.topicId)));
    const participants = new Map<Id, Id[]>();
    for (const t of local) {
      const members = new Set(t.capabilityBots?.map(b => b.id));
      if (t.holderBot) members.add(t.holderBot.id);
      for (const id of members) {
        const list = participants.get(id) ?? [];
        list.push(t.id);
        participants.set(id, list);
      }
    }
    const indices = ids.flatMap(id => {
      try {
        const bot = this.principal(id);
        const saved = this.read(id);
        const names = new Map(projects.filter(w => botCanSeeProject(bot, w)).map(w => [w.id, w.name]));
        const related = new Set(participants.get(id));
        for (const f of saved.follows) if (f.state === "watching" || f.state === "notified" && !f.seen) related.add(f.taskId);
        return related.size ? [{ bot, saved, names, related }] : [];
      } catch (err) { this.cb.log(`Cannot read Bot directory entry ${id}: ${String(err)}`); return []; }
    });
    const relevant = new Set(indices.flatMap(i => [...i.related]));
    const groups = this.sessionGroups([...relevant]);
    const unique = new Map<Id, BotWorkCard>();
    const rows = indices.map(({ bot, names, saved, related }) => {
      const visible = new Map(local.filter(t => names.has(t.workspaceId)).map(t => [t.id, t]));
      const cards: BotWorkCard[] = [];
      for (const id of related) {
        const t = visible.get(id);
        if (!t) continue;
        const card = this.card(bot, t, names.get(t.workspaceId)!, saved, tasks, visible, groups.get(id) ?? []);
        if (!card.roles.length) continue;
        unique.set(id, card);
        cards.push(card);
      }
      return { bot, cards };
    });
    this.addProgress([...unique.values()], groups);
    const now = Date.now();
    return Object.fromEntries(rows.map(({ bot, cards }) => {
      const list = cards.map(c => {
        // Child visibility depends on this particular employee's scope. Only share facts of the same task.
        const { taskId, title, project, activity, status, updatedAt, runningSince, acceptedAt, checklist, decision, latestNote } = unique.get(c.taskId)!;
        const days = Math.floor((now - Date.parse(updatedAt)) / 86_400_000);
        const stale = (activity === "idle" || activity === "waiting" || activity === "pending") && days >= (bot.preferences?.inactiveDays ?? DEFAULT_BOT_PREFERENCES.inactiveDays);
        return { taskId, title, project, activity, status, updatedAt, runningSince, acceptedAt, progress: c.progress, checklist, roles: c.roles, origin: c.origin,
          plan: unique.get(c.taskId)!.plan, unread: c.follow?.state === "notified" && !c.follow.seen, inactiveDays: stale ? days : undefined,
          issue: decision?.question ?? latestNote?.text.slice(0, 90) };
      });
      return [bot.id, list];
    }));
  }

  board(id: Id, options: { search?: string; workspaceId?: string; taskId?: string; offset?: number; onlyWatches?: boolean } = {}): BotWorkBoard {
    const bot = this.principal(id);
    const saved = this.read(id);
    const projects = this.store.listWorkspaces().filter(w => botCanSeeProject(bot, w)).map(w => ({
      id: w.id, name: w.name, ...(w.description ? { description: text(w.description, 140) } : {}) }));
    const names = new Map(projects.map(p => [p.id, p.name]));
    const tasks = this.store.listTasks();
    const allTopics = this.store.listTopics().filter(topic => !topic.archivedAt);
    const titles = new Map(allTopics.map(t => [t.id, t.title]));
    const visible = new Map(tasks.filter(t => !t.archivedAt && !t.remote && !t.botId && names.has(t.workspaceId) && (!t.topicId || titles.has(t.topicId))).map(t => [t.id, t]));
    const workspaces = new Map(allTopics.map(t => [t.id, new Set(t.workspaceIds.filter(w => names.has(w)))]));
    for (const t of visible.values()) if (t.topicId) workspaces.get(t.topicId)?.add(t.workspaceId);
    const topics = allTopics.flatMap(t => {
      const ids = [...workspaces.get(t.id)!];
      return ids.length ? [{ id: t.id, title: t.title, workspaceIds: ids }] : [];
    });
    const related = new Set(saved.follows.filter(f => f.state !== "stopped" && (!options.onlyWatches || f.state === "watching" || f.delivery) &&
      visible.get(f.taskId)?.workspaceId === f.workspaceId).map(f => f.taskId));
    const unavailable = saved.follows.filter(f => (f.state === "watching" || f.invalid && !f.seen) && !related.has(f.taskId)).map(f => ({ id: f.id, reason: "原任务已归档、移出范围或不可用，已停止自动处理。" }));
    if (!options.onlyWatches) {
      for (const t of visible.values()) if (t.holderBot?.id === id || t.capabilityBots?.some(b => b.id === id)) related.add(t.id);
      for (const start of saved.starts) if (visible.get(start.taskId)?.workspaceId === start.workspaceId) related.add(start.taskId);
    }
    const query = normal(options.search ?? "");
    const tokens = (options.search ?? "").split(/\s+/u).map(normal).filter(Boolean);
    const offset = options.offset ?? 0;
    const matches = [...visible.values()].filter(t => {
      if (options.workspaceId && options.workspaceId !== t.workspaceId) return false;
      if (options.taskId) return t.id === options.taskId;
      if (options.search === undefined && !options.workspaceId) return related.has(t.id);
      const fields = [t.title, t.id, names.get(t.workspaceId), t.topicId && titles.get(t.topicId), t.holderBot?.name];
      return !query || fields.some(field => field && normal(field).includes(query)) ||
        tokens.length > 1 && tokens.every(term => fields.some(field => field && normal(field).includes(term)));
    }).sort((a,b) => Number(!!query && normal(b.title) === query) - Number(!!query && normal(a.title) === query) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    const searching = options.search !== undefined || !!options.workspaceId;
    const page = searching ? matches.slice(offset, offset + 40) : matches;
    const groups = this.sessionGroups(page.map(t => t.id));
    const cards = page.map(t => this.card(bot, t, names.get(t.workspaceId)!, saved, tasks, visible, groups.get(t.id) ?? [], t.topicId ? titles.get(t.topicId) : undefined));
    this.addProgress(cards, groups);
    const now = Date.now();
    for (const card of cards) {
      if (card.activity !== "idle" && card.activity !== "waiting" && card.activity !== "pending") continue;
      const days = Math.floor((now - Date.parse(card.updatedAt)) / 86_400_000);
      if (days >= (bot.preferences?.inactiveDays ?? DEFAULT_BOT_PREFERENCES.inactiveDays)) card.inactiveDays = days;
    }
    if (!searching) cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const assigned = cards.filter(c => c.roles.some(role => role !== "follow"));
    return { projects, topics, cards, unavailable, load: { running: assigned.filter(c => c.activity === "running").length,
      waiting: assigned.filter(c => c.activity === "waiting" || c.activity === "review").length, pending: assigned.filter(c => c.activity === "pending").length },
      ...(searching && matches.length > offset + cards.length ? { nextOffset: offset + cards.length } : {}) };
  }

  follow(id: Id, raw: Record<string, unknown>, sourceItemId?: Id): BotFollow {
    const bot = this.principal(id);
    this.assertActive(bot);
    const taskId = boundedText(raw.taskId, "任务编号", 200);
    if (typeof raw.when !== "string" || !Object.hasOwn(BOT_FOLLOW_WHEN, raw.when)) throw new HostError("bad_request", "请选择跟进条件。");
    const when = raw.when as BotFollow["when"];
    const sessionId = raw.sessionId ? boundedText(raw.sessionId, "来源聊天", 200) : bot.homeSessionId ?? undefined;
    if (sessionId && (!bot.taskId || this.store.getSession(sessionId)?.taskId !== bot.taskId)) throw new HostError("read_only", "请使用自己的聊天。");
    const card = this.board(id, { taskId }).cards[0];
    if (!card) throw missing();
    if (when === "accepted" && !card.formalReview) throw new HostError("bad_request", "普通任务没有正式验收，请选择待审阅或移到完成时通知。");
    const after = raw.afterAcceptance === undefined ? undefined : boundedText(raw.afterAcceptance, "验收后工作", 4000);
    if (after && (when !== "accepted" || sourceItemId || bot.preferences?.autonomousWork === false)) throw new HostError("read_only", "请由本人开启自主工作，指定验收通过后要执行的独立任务。");
    const item = raw.itemId === undefined ? undefined : this.bots.items.list(id).find(i => i.id === raw.itemId || i.number === raw.itemId);
    if (raw.itemId !== undefined && (!item || botItemClosed(item.status) || item.status === "needs_you")) throw new HostError("bad_request", "请关联机器人未结束且无需你决定的事项。");
    const saved = this.read(id);
    const existing = saved.follows.find(f => f.taskId === taskId && f.workspaceId === card.workspaceId);
    if (existing && existing.state !== "stopped") {
      if (existing.when === when && (!after || existing.afterAcceptance === after) && (!item || existing.itemId === item.id) &&
          (existing.state === "watching" || sourceItemId && existing.sourceItemId === sourceItemId || existing.baseline === stamp(card) && when !== "change")) return publicFollow(existing);
      if (existing.state === "watching") throw new HostError("conflict", "已在跟进这张卡。要换条件，请先停止原跟进。");
    }
    if (sourceItemId && existing?.state === "stopped" && existing.sourceItemId === sourceItemId)
      throw new HostError("conflict", "这次跟进已停止，请等用户重新交代。");
    if (item && saved.follows.some(f => f.itemId === item.id && f.state === "watching")) throw new HostError("conflict", "这个事项已有跟进任务。");
    if (saved.follows.filter(f => f.state === "watching").length >= 50) throw new HostError("conflict", "已有 50 项跟进，请先结束部分工作。");
    const follow: Follow = { id: randomUUID(), taskId, workspaceId: card.workspaceId, when, state: "watching", baseline: stamp(card), createdAt: date(),
      ...(sessionId ? { sessionId } : {}), ...(sourceItemId ? { sourceItemId } : {}), ...(item ? { itemId: item.id } : {}),
      ...(after ? { afterAcceptance: after, grant: grant(bot, this.project(bot, card.workspaceId).path) } : {}) };
    if (after && reached(follow, card)) throw new HostError("conflict", "此任务已经通过，请直接交办下一项工作。");
    saved.follows = [follow, ...saved.follows.filter(f => f.taskId !== taskId)];
    this.save(id, saved);
    this.schedule(id);
    return publicFollow(follow);
  }

  action(id: Id, followId: Id, action: unknown): BotFollow {
    const saved = this.read(id);
    const follow = saved.follows.find(f => f.id === followId);
    if (!follow) throw missing();
    if (action === "stop") {
      if (follow.state === "notified" && !follow.invalid) throw new HostError("conflict", "已通知，原跟进已结束。");
      follow.state = "stopped";
      delete follow.afterAcceptance;
      delete follow.grant;
      delete follow.invalid;
    } else if (action === "seen" && follow.state === "notified") follow.seen = true;
    else throw new HostError("bad_request", "此跟进已更改，请刷新。");
    this.save(id, saved);
    return publicFollow(follow);
  }

  async start(id: Id, raw: Record<string, unknown>, continuation?: { followId: Id; source: BotWorkCard }) {
    const bot = this.bots.bot(id);
    this.assertActive(bot);
    const workspace = this.project(bot, boundedText(raw.workspaceId, "项目编号", 200));
    const requestedSession = raw.sessionId ? boundedText(raw.sessionId, "来源聊天", 200) : undefined;
    const sessionId = continuation && requestedSession && !this.store.getSession(requestedSession) ? bot.homeSessionId ?? undefined : requestedSession ?? bot.homeSessionId ?? undefined;
    if (sessionId && (!bot.taskId || this.store.getSession(sessionId)?.taskId !== bot.taskId)) throw new HostError("read_only", "请使用自己的聊天。");
    if (raw.attachments !== undefined && (!Array.isArray(raw.attachments) || raw.attachments.some(id => typeof id !== "string"))) throw new HostError("bad_request", "任务附件无效。");
    const data: BotWorkStart = {
      ...(raw.topicId !== undefined ? { topicId: boundedText(raw.topicId, "专题编号", 200) } : {}),
      ...(Array.isArray(raw.attachments) && raw.attachments.length ? { attachments: raw.attachments } : {}),
      workspaceId: workspace.id, operationId: boundedText(raw.operationId, "操作编号", 220),
      title: boundedText(raw.title, "标题", 100), text: boundedText(raw.text, "工作要求", 20_000), sessionId,
      ...(raw.sourceItemId ? { sourceItemId: boundedText(raw.sourceItemId, "来源消息", 200) } : {}) };
    this.assertDirectWork(bot, data);
    const fingerprint = createHash("sha256").update(JSON.stringify([data.workspaceId, data.title, data.text, requestedSession, data.sourceItemId, ...(data.topicId || data.attachments ? [data.topicId, data.attachments] : [])])).digest("hex");
    const already = this.read(id).starts.find(s => s.operationId === data.operationId);
    if (already) {
      const task = this.store.getTask(already.taskId);
      if (!task || task.remote || task.workspaceId !== workspace.id || task.archivedAt) throw missing();
      if (already.fingerprint !== fingerprint) throw new HostError("conflict", "这次委托已有任务，不能用同一条消息创建其他工作。");
      return { taskId: task.id, repeated: true };
    }
    const match = this.store.listTasks().find(t => !t.remote && !t.botId && !t.archivedAt && t.workspaceId === workspace.id && t.column !== "done" &&
      normal(t.title) === normal(data.title) && (!t.topicId || !this.store.getTopic(t.topicId)?.archivedAt));
    if (match) throw new HostError("conflict", "项目中已有同名工作，请搜索原卡继续，或换一个能区分目标的标题。");
    const basis = continuation?.source;
    if (basis?.evidence) {
      data.text += `\n\n【前置交付，仅供核对】\n原任务 ${basis.title}（${basis.taskId}）已验收，交付版本 ${basis.evidence.id}。请复核该版本是否仍然有效，原任务的管理权和写入权限不会转移。`;
    }
    let taskId: Id | undefined;
    let startupFailed = false;
    await this.cb.create(bot, data, task => {
      // The callback runs in the new task's transaction, before a session can be started.
      const saved = this.read(id);
      const current = this.principal(id);
      this.assertActive(current);
      const activeProject = this.project(current, workspace.id);
      if (grant(current, activeProject.path) !== grant(bot, workspace.path)) throw new HostError("conflict", "工作权限已变化，请重新交办。");
      this.assertDirectWork(current, data);
      if (saved.starts.some(s => s.operationId === data.operationId)) throw new HostError("conflict", "这项工作已经登记，请从工作台打开。");
      saved.starts.unshift({ taskId: task.id, workspaceId: workspace.id, sessionId, sourceItemId: data.sourceItemId, operationId: data.operationId, autonomous: !!continuation, fingerprint,
        ...(basis?.evidence ? { sourceTaskId: basis.taskId, resultId: basis.evidence.id } : {}) });
      // A direct assignment includes a promise to tell the person when the original card is ready to inspect.
      this.store.setKv(BOT_COMMISSION_PREFIX + task.id, "1");
      saved.follows.unshift({ id: randomUUID(), workspaceId: task.workspaceId, taskId: task.id, sessionId, sourceItemId: data.sourceItemId,
        when: "review", state: "watching", baseline: "", delivery: true, createdAt: date() });
      if (continuation) {
        const f = saved.follows.find(entry => entry.id === continuation.followId);
        const parent = f && this.board(id, { taskId: f.taskId, workspaceId: workspace.id }).cards[0];
        if (!f || f.state !== "watching" || f.grant !== grant(current, activeProject.path) || current.preferences?.autonomousWork === false ||
            parent?.activity !== "accepted" || !parent.evidence || parent.evidence.id !== basis?.evidence?.id ||
            f.itemId && !this.bots.items.list(id).some(i => i.id === f.itemId && !botItemClosed(i.status)))
          throw new HostError("conflict", "原跟进或验收依据已变化。");
        f.continuedTaskId = task.id;
        this.finish(f, "验收通过，已建立后续任务。");
        f.baseline = stamp(parent);
      }
      taskId = task.id;
      this.save(id, saved);
    }).catch(error => {
      if (!taskId || !this.store.getTask(taskId)) throw error;
      startupFailed = true;
      const f = this.read(id).follows.find(row => row.taskId === taskId);
      if (f) this.record(id, f.id, "任务已建立，启动未成功。请打开原任务检查并继续。");
      this.cb.log(`Failed starting Bot work ${taskId}: ${String(error)}`);
    });
    if (!taskId) throw new HostError("conflict", "工作未登记，请重新检查任务。");
    return { taskId, repeated: false, ...(startupFailed ? { startupFailed: true } : {}) };
  }

  private finish(f: Follow, report: string) {
    f.state = "notified";
    f.reportedAt = date();
    f.report = report;
    f.seen = false;
    delete f.grant;
    delete f.afterAcceptance;
    delete f.note;
  }

  updates(id: Id): number {
    try {
      const bot = this.principal(id);
      return this.read(id).follows.filter(f => {
        if (f.state !== "notified" || f.seen) return false;
        const task = this.store.getTask(f.taskId);
        const project = this.store.getWorkspace(f.workspaceId);
        return !!project && botCanSeeProject(bot, project) && !!task && !task.archivedAt && !task.remote && !task.botId && task.workspaceId === f.workspaceId &&
          (!task.topicId || !this.store.getTopic(task.topicId)?.archivedAt);
      }).length;
    } catch { return 0; }
  }

  recover() {
    for (const { key } of this.store.listKv(prefix)) {
      const id = key.slice(prefix.length);
      try {
        this.index(id, this.read(id));
      } catch (err) { this.cb.log(`Cannot restore Bot work ${id}: ${String(err)}`); }
    }
    this.schedule();
  }

  onTask(taskId: Id, managerId?: Id | null) {
    for (const [botId, watched] of this.subscribed) {
      if (watched.has(taskId) || managerId && watched.has(managerId)) this.schedule(botId);
    }
  }

  /** Coalesce an accepted result, the task upsert and the corresponding session updates after the Host commits. */
  schedule(id?: Id) {
    if (id) this.pending.add(id);
    else for (const botId of this.subscribed.keys()) this.pending.add(botId);
    if (this.scheduled || !this.pending.size) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      const ids = [...this.pending];
      this.pending.clear();
      for (const botId of ids) {
        if (!this.subscribed.has(botId)) continue;
        try { this.check(botId); }
        catch (err) { this.cb.log(`Cannot update Bot work ${botId}: ${String(err)}`); }
      }
    });
  }

  private check(id: Id) {
    const bot = this.principal(id);
    const paused = !botsEnabled(this.store) || !bot.enabled || bot.taskId && this.store.getTask(bot.taskId)?.archivedAt;
    const { cards } = this.board(id, { onlyWatches: true });
    for (const follow of this.read(id).follows.filter(f => f.state === "watching" || f.delivery && f.state === "notified")) {
      const card = cards.find(c => c.follow?.id === follow.id);
      const item = follow.itemId && this.bots.items.list(id).find(i => i.id === follow.itemId);
      if (follow.itemId && (!item || botItemClosed(item.status))) {
        this.action(id, follow.id, "stop");
        continue;
      }
      if (!card || follow.afterAcceptance && (!card.formalReview || grant(bot, this.project(bot, follow.workspaceId).path) !== follow.grant)) {
        // Do not carry a write authorisation through revocation, a project transfer or a change in permissions.
        const saved = this.read(id);
        const current = saved.follows.find(f => f.id === follow.id)!;
        this.finish(current, current.afterAcceptance ? "原工作范围或权限已变化，未启动后续任务。" : "原任务已不可用，已停止跟进。");
        current.invalid = true;
        delete current.delivery;
        this.save(id, saved);
        continue;
      }
      if (paused) continue;
      if (follow.delivery && follow.state === "notified") {
        // An old review banner must disappear on a return or acceptance. A resubmission gets its own receipt.
        if (card.activity === "review" && card.evidence?.state === "submitted" && follow.baseline !== card.evidence.id) {
          this.record(id, follow.id, [card.status, card.evidence.summary].join(" · "), card);
        } else if (card.activity === "accepted" || card.activity === "returned" || card.activity === "running" ||
                   follow.baseline && !card.evidence && card.activity === "idle") {
          const saved = this.read(id);
          const f = saved.follows.find(row => row.id === follow.id)!;
          if (card.activity === "accepted") {
            f.seen = true;
            f.report = "已验收 · " + (card.evidence?.summary ?? card.title);
            delete f.delivery;
          } else {
            f.state = "watching";
            delete f.report;
            delete f.reportedAt;
            delete f.seen;
          }
          this.save(id, saved);
        }
        continue;
      }
      if (follow.delivery && card.activity === "accepted") {
        this.action(id, follow.id, "stop");
        continue;
      }
      if (follow.delivery && card.activity === "error") {
        this.record(id, follow.id, `${card.status}，请打开原任务查看原因。`);
        continue;
      }
      if (!reached(follow, card)) continue;
      if (follow.afterAcceptance) {
        if (bot.preferences?.autonomousWork === false) continue;
        void this.start(id, { workspaceId: follow.workspaceId, title: text(follow.afterAcceptance, 80), text: follow.afterAcceptance,
          operationId: "after-" + follow.id, sessionId: follow.sessionId }, { followId: follow.id, source: card }).catch(error => {
          this.record(id, follow.id, "后续工作未能启动，请核对原卡与权限后处理。", card);
          this.cb.log(`Bot continuation failed for ${follow.id}: ${String(error)}`);
        });
      } else {
        const report = [card.status, card.progress && `已验收 ${card.progress.accepted}/${card.progress.total} 项`,
          card.checklist && `已核对 ${card.checklist.completed}/${card.checklist.total} 项`, card.evidence?.summary ?? card.decision?.question ?? card.latestNote?.text].filter(Boolean).join(" · ");
        this.record(id, follow.id, report, card);
      }
    }
  }

  private record(id: Id, followId: Id, report: string, card?: BotWorkCard) {
    const saved = this.read(id);
    const f = saved.follows.find(row => row.id === followId);
    if (!f || f.state !== "watching" && !(f.delivery && f.state === "notified")) return;
    if (card) f.baseline = f.delivery && card.evidence ? card.evidence.id : stamp(card);
    this.finish(f, report);
    this.save(id, saved);
  }
}
