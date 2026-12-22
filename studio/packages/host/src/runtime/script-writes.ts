import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isUtf8 } from "node:buffer";
import { structuredPatch } from "diff";
import { scriptTargets, type FileDiff, type SessionItem, type ToolFields } from "@amo-studio/protocol";
import type { Store } from "../store/store.js";
import { DIFF_LIMIT, unwrapShell } from "./items.js";

type Tool = Extract<SessionItem, { type: "tool" }>;
type Target = { path: string; key: string; before?: Buffer | null; conflict?: boolean };
type Capture = { sessionId: string; toolId?: string; turnId?: string; root: string; shell: boolean; targets: Target[]; paused?: boolean };
const live = new WeakMap<Store, Map<string, Capture>>();
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 32;
const pathKey = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;

// null is known missing. An unsafe path, read failure or oversized file is unknown,
// never an empty baseline. Don't follow links or persist credential files.
function snapshot(root: string, path: string, budget: { left: number }): Buffer | null | undefined {
  const parts = path.split("/");
  if (parts.some(p => !p || /[. ]$|:|^\.|credentials?|private[-_]?key|api[-_]?key|passwords?|secrets?|(?:^|[._-])tokens?(?:[._-]|$)|auth\.json|keystore|id_rsa|id_ed25519|\.(?:key|pfx|p12|pem|kdbx)$/i.test(p))) return;
  try {
    let absolute = root;
    for (const part of parts) {
      absolute = join(absolute, part);
      const info = lstatSync(absolute, { throwIfNoEntry: false });
      if (!info) return null;
      if (info.isSymbolicLink()) return;
    }
    const info = lstatSync(absolute);
    if (!info.isFile() || info.nlink !== 1 || info.size > budget.left || pathKey(realpathSync.native(absolute)) !== pathKey(absolute)) return;
    const fd = openSync(absolute, "r");
    try {
      const stat = fstatSync(fd);
      if (stat.ino !== info.ino || stat.dev !== info.dev || stat.size !== info.size) return;
      const bytes = Buffer.alloc(stat.size);
      budget.left -= bytes.length;
      if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return;
      const end = fstatSync(fd);
      if (stat.size !== end.size || stat.mtimeMs !== end.mtimeMs) return;
      return bytes;
    } finally { closeSync(fd); }
  } catch { return; }
}

function difference(path: string, before: Buffer | null, after: Buffer | null, deadline: number): FileDiff {
  const file: FileDiff = { path, change: !before ? "add" : !after ? "delete" : "update", added: 0, removed: 0 };
  if ([before, after].some(b => b && (b.includes(0) || !isUtf8(b))) || Date.now() >= deadline) return file;
  const text = (b: Buffer | null) => b?.toString("utf8").replace(/\r\n/g, "\n") ?? "";
  const patch = structuredPatch(path, path, text(before), text(after), undefined, undefined, { context: 3, timeout: Math.max(1, deadline - Date.now()), maxEditLength: 4000 });
  if (!patch?.hunks.length) return file;
  const diff = patch.hunks.map(h => {
    for (const line of h.lines) {
      if (line.startsWith("+")) file.added++;
      if (line.startsWith("-")) file.removed++;
    }
    return "@@ -" + h.oldStart + "," + h.oldLines + " +" + h.newStart + "," + h.newLines + " @@\n" + h.lines.join("\n");
  }).join("\n");
  if (diff.length <= DIFF_LIMIT && !/-----BEGIN [\w ]*PRIVATE KEY-----|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?[^\s"']{6,}|Bearer\s+[\w.-]{12,}/i.test(diff)) file.diff = diff;
  return file;
}

// One registry per Host store across all runtime adapters. Native edits keep
// their own patches but invalidate overlapping shell observations on that path.
export function observeWrites(store: Store, item: SessionItem): SessionItem {
  if (item.type === "turn" && item.state !== "running") {
    const registry = live.get(store);
    if (registry) for (const [id, capture] of registry) {
      if (capture.sessionId === item.sessionId && (!capture.turnId || capture.turnId === item.turnId)) registry.delete(id);
    }
    return item;
  }
  // Time spent awaiting a decision is not part of a command's writes.
  if (item.type === "approval" && item.kind === "command" && item.raw?.itemId) {
    const registry = live.get(store);
    if (registry) for (const capture of registry.values()) {
      if (!capture.shell || capture.sessionId !== item.sessionId || capture.toolId !== item.raw.itemId) continue;
      if (item.state === "pending") {
        capture.paused = true;
        for (const t of capture.targets) delete t.before;
      } else if (item.state === "accepted" && capture.paused) {
        capture.paused = false;
        begin(registry, capture);
      }
    }
    return item;
  }
  if (item.type !== "tool") return item;
  try { return observeTool(store, item); }
  catch { live.get(store)?.delete(item.id); return item; } // Review must never interrupt execution.
}

function observeTool(store: Store, item: Tool): Tool {
  const shell = item.name === "shell";
  if (!shell && item.kind !== "edit") return item;
  let registry = live.get(store);
  if (!registry) live.set(store, registry = new Map());
  const current = registry.get(item.id);
  if (current && item.status === "running") return item;
  if (current) {
    registry.delete(item.id);
    if (current.shell && (item.status === "completed" || item.status === "failed")) return finish(item, current);
  }
  if (shell && item.status !== "running") return item;
  const paths = shell ? scriptTargets(unwrapShell(item.input || item.summary), item.cwd) : item.files?.map(f => f.path);
  if (!paths?.length) return item;
  const session = store.getSession(item.sessionId);
  const base = session && (session.cwd || store.getWorkspace(session.workspaceId)?.path);
  if (!base || !isAbsolute(base)) return item;
  const root = realpathSync.native(base);
  const cwd = item.cwd ? resolve(base, item.cwd) : base;
  const targets = new Map<string, Target>();
  for (const name of paths) {
    const rel = relative(base, resolve(cwd, name));
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) continue;
    const path = rel.split(sep).join("/");
    const key = pathKey(join(root, path));
    targets.set(key, { path, key });
  }
  if (!targets.size) return item;
  const capture = { sessionId: item.sessionId, toolId: item.raw?.itemId, turnId: item.raw?.turnId, root, shell, targets: [...targets.values()] };
  begin(registry, capture);
  if (item.status === "running") registry.set(item.id, capture);
  return item;
}

function begin(registry: Map<string, Capture>, capture: Capture) {
  const targets = new Map(capture.targets.map(t => [t.key, t]));
  for (const other of registry.values()) {
    if (other === capture || other.paused) continue;
    for (const prior of other.targets) {
      const target = targets.get(prior.key);
      if (target) target.conflict = prior.conflict = true;
    }
  }
  const budget = { left: MAX_BYTES };
  if (capture.shell) for (const t of capture.targets.slice(0, MAX_FILES)) {
    if (!t.conflict) t.before = snapshot(capture.root, t.path, budget);
  }
}

function finish(item: Tool, capture: Capture): Tool {
  const files: FileDiff[] = [];
  const scriptWrites: NonNullable<ToolFields["scriptWrites"]> = [];
  const budget = { left: MAX_BYTES };
  const deadline = Date.now() + 35;
  for (const { path, before, conflict } of capture.targets) {
    const after = !conflict && before !== undefined ? snapshot(capture.root, path, budget) : undefined;
    if (conflict || before === undefined || after === undefined) {
      scriptWrites.push({ path, result: conflict ? "conflict" : "unavailable" });
    } else if (before === after || (before && after && before.equals(after))) {
      scriptWrites.push({ path, result: "unchanged" });
    } else {
      files.push(difference(path, before, after, deadline));
      scriptWrites.push({ path, result: "changed" });
    }
  }
  return { ...item, scriptWrites, ...(files.length ? { files } : {}) };
}
