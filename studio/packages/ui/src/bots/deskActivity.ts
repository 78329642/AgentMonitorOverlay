import type { Session, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { needsPerson } from "../lib/status.js";
import { relation } from "./watchActivity.js";

export function needsAttention(s: Session) {
  return needsPerson(s.status) || s.status === "error" || !!s.wake?.limit;
}

export function deskSessions(bot: StudioBot, tasks: readonly Task[], sessions: readonly Session[]) {
  const local = new Map(tasks.filter(t => !t.archivedAt && !t.remote).map(t => [t.id, t]));
  const valid = sessions.filter(s => s.runtime !== "remote" && !s.archivedAt && (!s.taskId || local.has(s.taskId)));
  const matches = new Set([...local.values()].filter(t => t.botId === bot.id || bot.taskId === t.id || (!t.botId && relation(t, bot.id))).map(t => t.id));
  const related = valid.filter(s => s.id === bot.homeSessionId || (s.taskId && matches.has(s.taskId))).sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || b.updatedAt.localeCompare(a.updatedAt));
  return { local, related, valid };
}

function pathKey(path: string) {
  return path.replaceAll("\\", "/").replace(/^\.\/|\/+$/g, "").toLowerCase();
}

export function parallelWork(valid: readonly Session[], related: readonly Session[], workspaces: readonly Workspace[]) {
  const roots = new Map(workspaces.map(w => [w.id, w.path]));
  const own = new Set(related.map(s => s.id));
  const groups = new Map<string, { directory: string; sessions: Session[] }>();
  for (const s of valid) {
    if (s.status !== "running") continue;
    const directory = s.cwd || roots.get(s.workspaceId);
    if (!directory) continue;
    const key = pathKey(directory);
    const group = groups.get(key) ?? { directory, sessions: [] };
    group.sessions.push(s);
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => group.sessions.length > 1 && group.sessions.some(s => own.has(s.id)));
}

export function sharedEdits(directory: string, edits: { id: string; paths: string[] }[], related: Set<string>) {
  const root = pathKey(directory) + "/";
  const files = new Map<string, { path: string; ids: Set<string> }>();
  for (const { id, paths } of edits) {
    for (const path of paths) {
      const normalized = pathKey(path);
      const key = normalized.startsWith(root) ? normalized.slice(root.length) : normalized;
      if (!key) continue;
      const file = files.get(key) ?? { path, ids: new Set<string>() };
      file.ids.add(id);
      files.set(key, file);
    }
  }
  return [...files.values()].filter(file => file.ids.size > 1 && [...file.ids].some(id => related.has(id)));
}
