import { createHash } from "node:crypto";
import { isCommon, parseRemoteProfileId, supportsIsolatedReply, supportsLeadRuntime, type BotInput, type IntakeCenter, type IntakeCenterView } from "@amo-studio/protocol";
import { z } from "zod";
import type { FeatureHost } from "../../core/feature.js";
import { HostError } from "../../core/shared.js";
import { autoIntakeRules } from "../bots/auto-intake.js";
import { botsEnabled } from "../bots/data.js";

const INTAKE_CENTER_KEY = "team-board:intake-center";
const id = z.string().trim().min(1).max(128);
const filters = { projectIds: z.array(z.string()), requesters: z.array(z.string()) };
const schema = z.object({
  enabled: z.boolean(),
  rules: z.array(z.object({ botId: id, conditions: z.object({
    enabled: z.boolean(), ...filters, keywords: z.array(z.string()), startBranch: z.string().optional(), allowCardBranch: z.boolean().optional(),
  }).strict() }).strict()),
  dispatch: z.object({
    enabled: z.boolean(), dispatcherBotId: z.string().trim().max(128), ...filters, candidateBotIds: z.array(id),
  }).strict(),
}).strict();

function readSettings(value: unknown): IntakeCenter {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HostError("bad_request", "接单设置格式无效，请重新加载后再保存。");
  const { enabled, rules, dispatch } = parsed.data;
  if (new Set(rules.map((rule) => rule.botId)).size !== rules.length) throw new HostError("bad_request", "每个主控只能设置一条自动接单规则。");
  const { projectIds, requesters } = autoIntakeRules({ ...dispatch, keywords: [] }).autoIntake!;
  const candidateBotIds = [...new Set(dispatch.candidateBotIds)];
  if (dispatch.enabled && (!dispatch.dispatcherBotId || !projectIds.length || !candidateBotIds.length)) {
    throw new HostError("bad_request", "智能分配需要指定调度机器人、猩球项目和候选主控。");
  }
  return {
    enabled, rules: rules.map(({ botId, conditions }) => ({ botId, conditions: autoIntakeRules(conditions).autoIntake! })),
    dispatch: { ...dispatch, projectIds, requesters, candidateBotIds },
  };
}

type Member = IntakeCenterView["bots"][number];

export function intakeCenter(host: FeatureHost<"bots">): Omit<IntakeCenterView, "lastCheck"> {
  const { store } = host;
  // The previous order was SQLite insertion order. The Bots list is sorted by name and reads unrelated Bot files.
  const rows = store.db.prepare("SELECT id, data FROM studio_bots WHERE json_extract(data, '$.deletedAt') IS NULL ORDER BY rowid").all() as { id: string; data: string }[];
  const legacy: IntakeCenter["rules"] = [];
  const available = botsEnabled(store);
  const stored = store.getKv(INTAKE_CENTER_KEY);
  const identities: unknown[] = [];
  const bots = rows.map(({ id, data }): Member => {
    const bot = JSON.parse(data) as BotInput;
    if (!stored && bot.preferences?.autoIntake) legacy.push({ botId: id, conditions: bot.preferences.autoIntake });
    const workspace = bot.workspaceId && store.getWorkspace(bot.workspaceId);
    const profile = host.profiles.find((p) => p.id === bot.profileId);
    const active = available && bot.enabled && !!profile && !profile.unavailable && !parseRemoteProfileId(profile.id);
    const canDispatch = !!(active && !profile.hidden && supportsIsolatedReply(profile.runtime) && host.runtime.replyOnly);
    const blocked = !available ? "本机 Bots 已停用" : !bot.enabled ? "已暂停接收消息"
      : bot.preferences?.allowPlaneIntake === false ? "已关闭接收猩球工单"
      : !workspace || workspace.archivedAt || isCommon(workspace) ? "需要可用的默认项目"
      : !active || !supportsLeadRuntime(profile.runtime) ? "本机模型不可用" : undefined;
    identities.push([bot.profileId, bot.model, bot.effort, bot.purpose, workspace && workspace.path]);
    return { id, name: bot.name, workspaceId: bot.workspaceId, blocked, canDispatch };
  });
  // Until the first explicit save, use the old rules in place. Once saved, Bot edits can never re-enable a retired rule.
  let settings: IntakeCenter = {
    enabled: legacy.some(({ conditions }) => conditions.enabled), rules: legacy,
    dispatch: { enabled: false, dispatcherBotId: "", projectIds: [], requesters: [], candidateBotIds: [] },
  };
  // A damaged local setting must not block Host startup or make the retired per-Bot rules active again.
  let warning: string | undefined;
  if (stored) {
    try { settings = readSettings(JSON.parse(stored.value)); }
    catch { warning = "本机接单设置损坏，已暂停自动接单。重新保存会替换损坏的设置。"; }
  }
  const revision = createHash("sha256").update(JSON.stringify([settings, bots, identities, warning && stored?.value])).digest("hex");
  return { revision, settings, bots, warning };
}

export function saveIntakeCenter(host: FeatureHost<"bots">, body: unknown): void {
  const request = z.object({ revision: z.string(), settings: z.unknown() }).safeParse(body);
  if (!request.success) throw new HostError("bad_request", "请检查接单设置。");
  const current = intakeCenter(host);
  if (request.data.revision !== current.revision) throw new HostError("conflict", "接单设置或机器人已变化，请重新加载后再保存。");
  const next = readSettings(request.data.settings);
  const { dispatch } = next;
  if (next.enabled) {
    const eligible = (id: string) => current.bots.some((bot) => bot.id === id && !bot.blocked);
    for (const { botId, conditions } of next.rules) {
      if (conditions.enabled && !eligible(botId) && !current.settings.rules.some((rule) => rule.botId === botId && rule.conditions.enabled)) {
        throw new HostError("bad_request", "请为规则选择可接单且有默认项目的主控。");
      }
    }
    if (dispatch.enabled && (!current.bots.some((bot) => bot.id === dispatch.dispatcherBotId && bot.canDispatch) || !dispatch.candidateBotIds.every(eligible))) {
      throw new HostError("bad_request", "请重新选择可用的调度机器人和候选主控。");
    }
  }
  host.store.setKv(INTAKE_CENTER_KEY, JSON.stringify(next));
}
