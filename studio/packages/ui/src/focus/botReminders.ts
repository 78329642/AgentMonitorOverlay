import { useEffect, useMemo, useRef, useState } from "react";
import { BOT_FOLLOW_WHEN, hasFormalReview, type BotReminder, type StateSnapshot, type StudioBot } from "@amo-studio/protocol";
import { useWatches } from "../bots/localWatches.js";
import { activityIndex, changedTurn, newAttention, watchKey, type Watch } from "../bots/watchActivity.js";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";

type LocalNotice = { subscription: string; taskId?: string; sessionId?: string; label: string };
type ReminderRow = {
  key: string; title: string; label: string; taskId?: string; sessionId?: string;
  local: LocalNotice[]; receipts: BotReminder[];
};

// Keep only the latest update for a task, but clear only the receipts that the person actually saw.
export function groupReminders(live: Pick<StateSnapshot, "tasks" | "sessions">, receipts: BotReminder[], local: LocalNotice[]) {
  const tasks = new Map(live.tasks.filter(t => !t.archivedAt && !t.remote).map(t => [t.id, t]));
  const sessions = new Map(live.sessions.filter(s => !s.archivedAt && s.runtime !== "remote").map(s => [s.id, s]));
  const rows = new Map<string, ReminderRow>();
  function row(taskId: string | undefined, sessionId: string | undefined, label: string) {
    const task = taskId && tasks.get(taskId);
    const session = sessionId && sessions.get(sessionId);
    if ((taskId && !task) || (sessionId && !session) || (!task && !session)) return;
    const key = taskId ?? sessionId!;
    const prior = rows.get(key);
    if (prior) {
      if (!prior.sessionId && sessionId) prior.sessionId = sessionId;
      return prior;
    }
    const result: ReminderRow = { key, title: (task && task.title) || (session && session.title) || "新消息", label, taskId, sessionId, local: [], receipts: [] };
    rows.set(key, result);
    return result;
  }
  for (const r of receipts) {
    const task = tasks.get(r.taskId);
    if (!task || task.workspaceId !== r.workspaceId) continue;
    row(r.taskId, undefined, r.when === "review" && hasFormalReview(task) ? "提交交付时" : BOT_FOLLOW_WHEN[r.when])?.receipts.push(r);
  }
  for (const event of local) row(event.taskId, event.sessionId, event.label)?.local.push(event);
  return [...rows.values()];
}

export function useBotReminders(link: HostLink | null, live: StateSnapshot | null, bots: readonly StudioBot[]) {
  const watches = useWatches();
  const subscriptions = useMemo(() => {
    const available = new Set(bots.filter(b => b.enabled).map(b => b.id));
    return new Map(watches.filter(w => available.has(w.botId)).map(w => [watchKey(w), w]));
  }, [watches, bots]);
  const [receipts, set, reload] = useLiveResource<BotReminder[]>({
    initial: [], reset: true, reloadDelay: 180,
    load: link ? () => call(link, "GET /api/bot-reminders", {}) : null,
    onError: () => set([]),
    reloadOn: e => e.type === "bots.changed" || e.type === "data.purged" || e.type === "topic.upserted" ||
      e.type === "workspace.upserted" || e.type === "workspace.removed" || e.type === "task.upserted",
  }, [link?.url, link?.token]);
  const [local, setLocal] = useState<LocalNotice[]>([]);
  const previous = useRef<{ index: ReturnType<typeof activityIndex>; subscriptions: Map<string, Watch> } | null>(null);
  useEffect(() => {
    const before = previous.current;
    if (!link || !live || !subscriptions.size) {
      previous.current = null;
      setLocal(rows => rows.length ? [] : rows);
      return;
    }
    const index = activityIndex(live.tasks, live.sessions);
    previous.current = { index, subscriptions };
    if (!before) return;
    const added: LocalNotice[] = [];
    for (const [subscription, watch] of subscriptions) {
      if (!before.subscriptions.has(subscription)) continue;
      if (watch.kind === "topic") {
        for (const item of newAttention(before.index.topics.get(watch.id) ?? [], index.topics.get(watch.id) ?? []))
          added.push({ subscription, taskId: item.task.id, label: item.reason });
      } else {
        const old = before.index.byId.get(watch.id), now = index.byId.get(watch.id);
        if (old && now && changedTurn(old, now))
          added.push({ subscription, taskId: now.taskId ?? undefined, sessionId: now.id, label: "会话更新" });
      }
    }
    if (added.length || before.subscriptions !== subscriptions) setLocal(rows =>
      [...added, ...rows.filter(r => subscriptions.has(r.subscription) && !added.some(a => a.subscription === r.subscription && a.taskId === r.taskId))].slice(0, 100));
  }, [subscriptions, link?.url, live?.tasks, live?.sessions]);
  const rows = useMemo(() => live && link ? groupReminders(live, receipts, local) : [], [live?.tasks, live?.sessions, receipts, local, link?.url]);
  const byKey = new Map(rows.map(row => [row.key, row]));
  function seen(key: string | null | undefined) {
    const row = key && byKey.get(key);
    if (!link || !row) return;
    if (row.local.length) setLocal(prev => prev.filter(item => !row.local.includes(item)));
    if (row.receipts.length) void Promise.allSettled(row.receipts.map(r =>
      call(link, "POST /api/bots/:id/work/:followId/action", { id: r.botId, followId: r.id }, { action: "seen" }))).then(() => reload());
  }
  function open(row: ReminderRow) {
    if (!link) return;
    void window.amo?.openInWorkbench?.({ ...(row.taskId ? { taskId: row.taskId } : {}), ...(row.sessionId ? { sessionId: row.sessionId } : {}) });
    seen(row.key);
  }
  return { rows, open, seen, byKey };
}
