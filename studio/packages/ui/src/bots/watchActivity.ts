import type { Rect, Session, SessionItem, Task } from "@amo-studio/protocol";
import { buildTranscript } from "../chat/turns.js";
import { call, type HostLink } from "../host/client.js";
import { COLUMN_NAMES, needsPerson, SESSION_LOOK, taskStatus } from "../lib/status.js";

// Never persist session contents or project names. Every projection is scoped to this machine's live records.
export type Watch = { kind: "topic" | "session"; id: string; botId: string };
export const watchKey = (watch: Watch) => JSON.stringify([watch.kind, watch.id, watch.botId]);
export function storedWatches(raw: unknown): Watch[] {
  const valid = new Map<string, Watch>();
  if (Array.isArray(raw)) for (const row of raw) {
    if (row && (row.kind === "topic" || row.kind === "session") && typeof row.id === "string" && row.id && typeof row.botId === "string" && row.botId) {
      valid.set(watchKey(row), { kind: row.kind, id: row.id, botId: row.botId });
    }
  }
  return [...valid.values()];
}

export function relation(task: Task, botId: string) {
  if (task.holderBot?.id === botId || (task.botLead?.kind === "appointed" && task.botLead.term.botId === botId)) return "持卡";
  if (task.botParticipation?.some(row => row.id === botId && row.workspaceId === task.workspaceId)) return "已参与";
  if (task.capabilityBots?.some(row => row.id === botId)) return "已加入";
  return "";
}

export function activityIndex(tasks: readonly Task[], sessions: readonly Session[]) {
  const byTask = new Map<string, Session[]>();
  const byId = new Map<string, Session>();
  for (const session of sessions) {
    if (session.archivedAt || session.runtime === "remote") continue;
    if (session.taskId) {
      const list = byTask.get(session.taskId) ?? [];
      list.push(session);
      byTask.set(session.taskId, list);
    } else byId.set(session.id, session);
  }
  const topics = new Map<string, Activity[]>();
  for (const task of tasks) {
    if (task.archivedAt || task.remote) continue;
    const chats = byTask.get(task.id) ?? [];
    for (const chat of chats) byId.set(chat.id, chat);
    if (!task.topicId || task.botId) continue;
    const status = taskStatus(chats);
    const updatedAt = chats.reduce((at, s) => s.updatedAt > at ? s.updatedAt : at, task.updatedAt);
    const waiting = needsPerson(status) || task.column === "review";
    const label = status && !["idle", "completed"].includes(status) ? SESSION_LOOK[status].label : COLUMN_NAMES[task.column];
    const list = topics.get(task.topicId) ?? [];
    list.push({ task, label, waiting, updatedAt });
    topics.set(task.topicId, list);
  }
  return { byId, topics };
}
export type Activity = { task: Task; label: string; waiting: boolean; updatedAt: string };

/** The input is newest first. A folded, archived or unplaced card leaves no floating marker behind. */
export function trailPoints(rows: readonly Activity[], cards: ReadonlyMap<string, Rect>) {
  const points = [];
  for (const row of rows) {
    const card = cards.get(row.task.id);
    if (!card) continue;
    points.push({ id: row.task.id, waiting: row.waiting, x: card.x + 20, y: card.y - 17 });
    if (points.length === 6) break;
  }
  return points.reverse();
}

// Compare two snapshots, not their timestamps against the user's clock. A first view is never a new delivery.
export function newAttention(before: readonly Activity[], current: readonly Activity[]) {
  const seen = new Map(before.map(row => [row.task.id, row.waiting]));
  return current.filter(row => !seen.has(row.task.id) || (row.waiting && !seen.get(row.task.id)))
    .map(row => ({ task: row.task, reason: seen.has(row.task.id) ? row.label : "新增任务" }));
}
export function changedTurn(before: Session, now: Session) {
  return now.status !== "running" && (now.status !== before.status || now.endedAt !== before.endedAt);
}

export function latestReply(items: readonly SessionItem[]) {
  // DSH can write non-streaming chunks throughout a turn. Use the chat's final answer and require its own completed turn.
  const segments = buildTranscript(items, false);
  const seen = new Set<string>();
  for (let i = segments.length - 1; i >= 0; i--) {
    const { turn, answer } = segments[i]!;
    if (turn?.state !== "completed" || seen.has(turn.turnId)) continue;
    seen.add(turn.turnId);
    // Older transcripts can display a synthetic, possibly truncated reply from tool input. Never forward it.
    if (answer && !answer.streaming && answer.raw?.turnId === turn.turnId && answer.markdown.trim() && items.includes(answer)) return answer.markdown;
  }
  return undefined;
}

export async function readLatestReply(link: HostLink, sessionId: string) {
  // Turn state is updated in place near the start of a long turn. Re-read a bounded snapshot so a new
  // completion cannot be combined with stale partial text from an earlier request.
  for (const tail of [80, 1000]) {
    const items = await call(link, "GET /api/sessions/:id/items", { id: sessionId }, undefined, { tail: String(tail) });
    const reply = latestReply(items);
    if (reply || items.length < tail) return reply;
  }
  return undefined;
}
