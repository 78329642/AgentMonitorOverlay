import { recordedFileEdits, type Session, type SessionItem, type StudioBot, type Task } from "@amo-studio/protocol";
import { relation } from "./watchActivity.js";

export function deskSessions(bot: StudioBot, tasks: readonly Task[], sessions: readonly Session[]) {
  const local = new Map(tasks.filter(t => !t.archivedAt && !t.remote).map(t => [t.id, t]));
  const valid = sessions.filter(s => s.runtime !== "remote" && !s.archivedAt && (!s.taskId || local.has(s.taskId)));
  const matches = new Set([...local.values()].filter(t => t.botId === bot.id || bot.taskId === t.id || (!t.botId && relation(t, bot.id))).map(t => t.id));
  const related = valid.filter(s => s.id === bot.homeSessionId || (s.taskId && matches.has(s.taskId))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { local, valid, related };
}

type Tool = Extract<SessionItem, { type: "tool" }>;
export function deskHistory(items: readonly SessionItem[]) {
  const costs = new Map<string, number>();
  const edits = new Set<string>();
  const tools: Tool[] = [];
  let failed = 0, charged = 0, turns = 0;
  for (const item of items) {
    if (item.type === "turn") {
      if (item.state !== "running") {
        failed = item.state === "failed" ? failed + 1 : 0;
        turns++;
        if (item.charge) {
          charged++;
          const { amount, unit } = item.charge;
          costs.set(unit, (costs.get(unit) ?? 0) + amount);
        }
      }
    } else if (item.type === "tool") {
      tools.push(item);
      for (const file of recordedFileEdits(item)) edits.add(file.path);
    }
  }
  const recent = tools.reverse();
  const reads = [...new Set(recent.filter(t => t.kind === "read" && t.status === "completed").map(t => t.summary || t.name))];
  const checks = recent.filter(t => t.kind === "search" || t.kind === "review");
  const writing = recent.some(t => t.kind === "edit" && t.status === "running");
  return { failed, costs: [...costs], turns, charged, edits: [...edits], recent: recent.slice(0, 6), reads, checks, writing };
}

const normalize = (p: string) => p.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "").toLowerCase();
export function sameDesk(a: Session, b: Session) {
  return a.id !== b.id && a.workspaceId === b.workspaceId && normalize(a.cwd || "") === normalize(b.cwd || "");
}
export function overlaps(left: readonly string[], right: readonly string[]) {
  const paths = new Set(right.map(normalize));
  return left.filter(p => paths.has(normalize(p)));
}
