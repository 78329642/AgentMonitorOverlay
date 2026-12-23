import { spawn } from "node:child_process";
import { statSync, watch, type FSWatcher } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { TouchedFile } from "@amo-studio/protocol";

// 命令改的文件 (2026-12-14, the user: Review 和对话里的改动卡片都要看得到变更文件): edit calls say which files they
// changed, commands (sed, rm, a script, npm) do not. While a command runs, the project folder is watched (fs.watch,
// recursive: the system's change notifications, no scan), and when it ends the names seen are sorted out with git:
// ignored ones dropped (`check-ignore`), the rest's change read from `git status` limited to those paths. Not a
// `git status` of the whole checkout before and after: in a 52k-file Unity repo that scan stalled the desktop
// (claude-env.ts, CLAUDE_CODE_BASH_EDIT_DIFF).
//
// A burst of writes (a build, a script writing hundreds of files) overflows the system's notification buffer: Windows
// then drops names and reports one change without a name (2000 files written by another process: 1038 names seen).
// Such a command is marked lost, and when it ends the whole project's `git status` is read once (only then), keeping
// the files changed since the command started (by modification time); deletions in the lost part are not known.

/** Folders never looked at, in a repository or not. */
const SKIP = new Set([".git", "node_modules"]);
/** Names kept per command (a build writing thousands of files); more are not looked at. */
const MAX_SEEN = 5000;
/** Paths given to one `git status`, and how many of them are looked at in all. */
const STATUS_CHUNK = 100;
const STATUS_MAX = 500;
/** Files listed per command; the rest are counted (touchedMore). */
export const MAX_TOUCHED = 200;
/** Notifications may come a little after the command's end. */
const SETTLE_MS = 150;
const GIT_TIMEOUT_MS = 15_000;

export interface Touched {
  files: TouchedFile[];
  more: number;
}

const NONE: Touched = { files: [], more: 0 };
const folderKey = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

interface Seen {
  sessionId: string;
  excluded: Set<string>;
  shared: boolean;
  names: Set<string>;
  /** Names were dropped (the buffer overflowed, or more than MAX_SEEN). */
  lost: boolean;
  since: number;
}

interface Root {
  watcher: FSWatcher;
  /** What each command saw, names relative to the root with `/`. */
  users: Map<string, Seen>;
}

/** Watches project folders while commands run in them: one watcher per folder, shared by its commands. */
export class TouchWatcher {
  private readonly roots = new Map<string, Root>();
  private readonly users = new Map<string, { root: string; key: string }>();

  constructor(private readonly settleMs = SETTLE_MS) {}

  /** Starts noting what changes under `root` for the command `id`. A folder that cannot be watched is left alone. */
  start(id: string, root: string, sessionId: string): void {
    if (this.users.has(id)) return;
    const key = folderKey(root);
    let r = this.roots.get(key);
    if (!r) {
      let watcher: FSWatcher;
      try {
        watcher = watch(root, { recursive: true, persistent: false }, (_event, name) => this.saw(key, name == null ? null : String(name)));
      } catch {
        return;
      }
      watcher.on("error", () => this.drop(key));
      r = { watcher, users: new Map() };
      this.roots.set(key, r);
    }
    const seen: Seen = { sessionId, excluded: new Set(), shared: false, names: new Set(), lost: false, since: Date.now() };
    for (const other of r.users.values()) {
      if (other.sessionId !== sessionId) other.shared = seen.shared = true;
    }
    r.users.set(id, seen);
    this.users.set(id, { root, key });
  }

  excludeOtherEdits(root: string, sessionId: string, paths: readonly string[]): void {
    const active = this.roots.get(folderKey(root));
    if (!active) return;
    for (const seen of active.users.values()) {
      if (seen.sessionId === sessionId) continue;
      for (const path of paths) seen.excluded.add(folderKey(relative(root, resolve(root, path))));
    }
  }

  /** What the command changed, once it ended; its watching stops (the folder's watcher with the last one). */
  async finish(id: string): Promise<Touched> {
    const u = this.users.get(id);
    if (!u) return NONE;
    this.users.delete(id);
    await new Promise((done) => setTimeout(done, this.settleMs));
    const r = this.roots.get(u.key);
    const seen = r?.users.get(id);
    r?.users.delete(id);
    if (r && !r.users.size) this.drop(u.key);
    if (!seen || (!seen.names.size && !seen.lost)) return NONE;
    const names = [...seen.names].filter(name => !seen.excluded.has(folderKey(name)));
    const recover = seen.lost && !seen.shared && !seen.excluded.size;
    if (!names.length && !recover) return NONE;
    return sortOut(u.root, names, recover ? seen.since : undefined).catch(() => NONE);
  }

  /** Commands being watched (tests). */
  get watching(): number {
    return this.users.size;
  }

  private saw(key: string, name: string | null): void {
    const users = this.roots.get(key)?.users;
    if (!users?.size) return;
    if (users.size > 1) {
      const owner = users.values().next().value!.sessionId;
      for (const seen of users.values()) if (seen.sessionId !== owner) return;
    }
    if (name == null) {
      for (const seen of users.values()) seen.lost = true;
      return;
    }
    const path = name.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!path || path.split("/").some((part) => SKIP.has(part))) return;
    for (const seen of users.values()) {
      if (seen.names.size < MAX_SEEN) seen.names.add(path);
      else seen.lost = true;
    }
  }

  private drop(key: string): void {
    const r = this.roots.get(key);
    if (!r) return;
    this.roots.delete(key);
    try {
      r.watcher.close();
    } catch {
      // already closed
    }
  }
}

/** The Host's one watcher set: the runtimes share it, so a folder is watched once. */
export const sharedTouches = new TouchWatcher();

/**
 * The names seen, as files changed: in a repository the ones git shows as changed, elsewhere the files still there.
 * `lostSince`: names were dropped; in a repository the project's changed files modified since then are added.
 */
export async function sortOut(root: string, names: readonly string[], lostSince?: number): Promise<Touched> {
  // A folder's name comes with its files' (a file made in it changes the folder): `git status -- folder` would list
  // its other, older changes, so only files and names no longer there are looked at.
  const kinds = new Map(names.map((n) => [n, kindOf(join(root, n))] as const));
  const missing = names.filter((n) => kinds.get(n) === "none");
  const prefix = await run(root, ["rev-parse", "--show-prefix"]);
  if (prefix.code !== 0) return capped(names.filter((n) => kinds.get(n) === "file").map((path) => ({ path, change: "update" as const })), gone(missing));
  const ignored = new Set(nulList((await run(root, ["check-ignore", "-z", "--stdin"], names.join("\0"), false)).stdout));
  const asked = names.filter((n) => !ignored.has(n) && kinds.get(n) !== "folder").slice(0, STATUS_MAX);
  const files = new Map<string, TouchedFile>();
  const from = prefix.stdout.trim();
  for (let i = 0; i < asked.length; i += STATUS_CHUNK) {
    const out = await run(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...asked.slice(i, i + STATUS_CHUNK)]);
    if (out.code !== 0) continue;
    for (const f of parseStatus(out.stdout, from)) files.set(f.path.toLowerCase(), f);
  }
  if (lostSince !== undefined) {
    const out = await run(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."]);
    if (out.code === 0)
      for (const f of parseStatus(out.stdout, from)) {
        const key = f.path.toLowerCase();
        if (!files.has(key) && f.change !== "delete" && changedSince(join(root, f.path), lostSince)) files.set(key, f);
      }
  }
  // Deleted, git showing nothing for it: it was untracked or ignored (or made and deleted by the command itself).
  return capped([...files.values()], gone(missing.filter((n) => !ignored.has(n) && !files.has(n.toLowerCase()))));
}

const gone = (paths: readonly string[]): TouchedFile[] => paths.map((path) => ({ path, change: "delete", gone: true }));

/** `git status --porcelain=v1 -z` as files relative to the folder `prefix` names (repository paths are printed). */
export function parseStatus(out: string, prefix: string): TouchedFile[] {
  const parts = out.split("\0");
  const files: TouchedFile[] = [];
  const lower = prefix.toLowerCase();
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    // A rename or copy is followed by the name it had.
    if (xy[0] === "R" || xy[0] === "C") i++;
    const full = entry.slice(3);
    if (lower && !full.toLowerCase().startsWith(lower)) continue;
    const path = full.slice(prefix.length);
    const change: TouchedFile["change"] = xy === "??" || xy[0] === "A" ? "add" : xy.includes("D") ? "delete" : "update";
    files.push({ path, change });
  }
  return files;
}

const byPath = (a: TouchedFile, b: TouchedFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** At most MAX_TOUCHED files and the count of the rest; the gone ones after them (as many again, not counted). */
function capped(files: TouchedFile[], goneFiles: TouchedFile[] = []): Touched {
  const sorted = [...files].sort(byPath);
  return { files: [...sorted.slice(0, MAX_TOUCHED), ...goneFiles.sort(byPath).slice(0, MAX_TOUCHED)], more: Math.max(0, sorted.length - MAX_TOUCHED) };
}

/** Modified since `since` (a little before: the clock and the file system round differently). */
function changedSince(path: string, since: number): boolean {
  try {
    return statSync(path).mtimeMs >= since - 50;
  } catch {
    return false;
  }
}

function kindOf(path: string): "file" | "folder" | "none" {
  try {
    return statSync(path).isDirectory() ? "folder" : "file";
  } catch {
    return "none";
  }
}

const nulList = (out: string) => out.split("\0").filter(Boolean);

/**
 * git in `cwd` (no shell), stdin given; never blocks on or takes the repository's optional locks. `literal`: paths are
 * not patterns (`check-ignore` refuses it, "pathspec magic not supported", and takes stdin's names as they are).
 */
function run(cwd: string, args: readonly string[], input?: string, literal = true): Promise<{ code: number; stdout: string }> {
  return new Promise((done) => {
    const child = spawn("git", [...(literal ? ["--literal-pathspecs"] : []), "-c", "core.quotepath=off", ...args], {
      cwd,
      windowsHide: true,
      timeout: GIT_TIMEOUT_MS,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.resume();
    child.on("error", () => done({ code: -1, stdout: "" }));
    child.on("close", (code) => done({ code: code ?? -1, stdout }));
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}
