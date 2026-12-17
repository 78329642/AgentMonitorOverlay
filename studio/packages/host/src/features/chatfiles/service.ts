import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { CHANGE_PURPOSE_INSTRUCTIONS, FILE_PURPOSE_INSTRUCTIONS, MAX_EXISTS_PATHS, REVIEW_CHANGE_PURPOSE_INSTRUCTIONS, supportsFilePurpose, type ChangePurpose, type FileDiff, type ExistingPath, type FilePurpose, type FilePurposeModel, type FsExistsRequest, type FsExistsResult, type Id, type Session } from "@amo-studio/protocol";
import { HostError } from "../../core/shared.js";
import { Feature } from "../../core/feature.js";
import { readFilePurposeModel } from "../../core/model-prefs.js";
import { git } from "../gitreview/git.js";
import { changeInput, changeReplyProblem, isProjectFile, purposeInput, purposeReplyProblem, readPurposeText } from "./purpose.js";

type PathApi = Pick<typeof path, "isAbsolute" | "join" | "normalize">;

/** 这次改动做了什么 kept in memory, and the longest diff taken (the model sees its start and end). */
const MAX_CHANGE_PURPOSES = 200;
const MAX_CHANGE_REQUEST_CHARS = 2_000_000;
const trimEnd = (text: string) => text.replace(/\r?\n$/, "");
/** One file under the spellings a turn's edit records give it, as the quick look joins them (ui/files/changes.ts keyOf). */
const pathKey = (written: string) => written.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();

/** How long a project's file list is reused for finding a path by its end (S18). */
const FILE_LIST_TTL_MS = 30_000;

/** Where a file's explanation is cached: its name in the project (any case on Windows) and its text's digest. */
function purposeEntry(name: string, text: string): { indexPath: string; digest: string } {
  const indexPath = process.platform === "win32" ? name.toLowerCase() : name;
  // v2 (2026-11-30): the prompt now asks for a short summary for people; v1's long, detailed ones are not reused.
  // v3 (same day): the first sentence gives the file's place in the architecture; v2's without it are made again.
  const digest = createHash("sha256").update("file-purpose-v3\0").update(text).digest("hex");
  return { indexPath, digest };
}

/** A project's files (relative, `/`-separated) and the same in lower case, or null when it is not a git project. */
/** The project's files, lower-cased, and by lower-cased name (a match ends with the name written, 2026-10-20). */
type FileList = { files: string[]; lower: string[]; byName?: Map<string, number[]> } | null;

/** A file list with its name index. */
export function indexFiles(files: string[]): NonNullable<FileList> {
  const lower = files.map((f) => f.toLowerCase());
  const byName = new Map<string, number[]>();
  lower.forEach((f, i) => {
    const name = f.slice(f.lastIndexOf("/") + 1);
    const at = byName.get(name);
    if (at) at.push(i);
    else byName.set(name, [i]);
  });
  return { files, lower, byName };
}

/**
 * Finds local conversation paths and explains a changed file only when the person asks. The ordinary path checks
 * only look up names and never read file contents.
 */
export class ChatFilesFeature extends Feature {
  private readonly lists = new Map<string, { at: number; list: Promise<FileList> }>();
  private readonly pendingPurposes = new Map<string, Promise<string>>();
  /**
   * 这次改动做了什么, oldest first (2026-11-30, the person's choice): kept until the Host stops — Studio's 完全退出 stops
   * it — and never written to disk; a turn's change is looked at around that turn, unlike a file's purpose.
   */
  private readonly changePurposes = new Map<string, string>();

  async filePurpose(sessionId: Id, body: { itemId?: unknown; path?: unknown }): Promise<FilePurpose> {
    const { session, workspace, name, source, text } = await this.purposeTarget(sessionId, body);
    return this.explainPurpose(workspace.id, name, source, text, () => this.purposeModel(session));
  }

  /** Forgets the cached explanation of this version of the file (the person's 删除, 2026-11-30); the next ? makes a new one. */
  async deleteFilePurpose(sessionId: Id, body: { itemId?: unknown; path?: unknown }): Promise<{ ok: true }> {
    const { workspace, name, source, text } = await this.purposeTarget(sessionId, body);
    const { indexPath, digest } = purposeEntry(name, text);
    this.store.filePurposes.delete(workspace.id, indexPath, source, digest);
    return { ok: true };
  }

  /**
   * 文件简介 of a project's file as it is now, by its place in the project (Git Review's file head, 2026-11-30): the
   * same cache as the conversation's ?, so either finds what the other made. `refresh` forgets it first (重新生成).
   * The model: 文件简介's setting, else the session that opened Review, else the person is asked to choose one.
   */
  async projectFilePurpose(workspaceId: Id, written: unknown, ask: { sessionId?: unknown; refresh?: unknown }, directory?: string): Promise<FilePurpose> {
    const workspace = this.requireWorkspace(workspaceId);
    const { name, real } = await this.projectFile(directory ?? workspace.path, written);
    const text = await readPurposeText(real);
    if (ask.refresh === true) {
      const { indexPath, digest } = purposeEntry(name, text);
      this.store.filePurposes.delete(workspace.id, indexPath, "file", digest);
    }
    return this.explainPurpose(workspace.id, name, "file", text, () => this.purposeModel(this.askingSession(ask.sessionId)));
  }

  /**
   * 改动说明 of a git diff of a project's file (Git Review, 2026-11-30): `diff` is its unified text, `after` the file
   * after it (null for a deleted file). Kept in memory like 这次改动做了什么, by the diff's text.
   */
  async projectChangePurpose(workspaceId: Id, written: unknown, change: { diff: string; after: string | null; kind: FileDiff["change"] }, ask: { sessionId?: unknown; refresh?: unknown }): Promise<ChangePurpose> {
    const workspace = this.requireWorkspace(workspaceId);
    if (typeof written !== "string" || !supportsFilePurpose(written)) throw new HostError("bad_request", "只有文本代码文件可以生成改动说明");
    const target = resolveMentioned(written, workspace.path);
    if (!target || !isProjectFile(path.relative(workspace.path, target))) throw new HostError("bad_request", "只能生成当前项目内的代码文件说明");
    if (!change.diff.trim()) throw new HostError("bad_request", "这个文件没有可说明的改动");
    const name = path.relative(workspace.path, target).split(path.sep).join("/");
    const { input, partial } = changeInput(name, change.diff, change.kind === "update" ? change.after : null, change.kind, "git");
    return this.explainChange(["review", workspace.id, name], change.diff, input, partial, REVIEW_CHANGE_PURPOSE_INSTRUCTIONS, () => this.purposeModel(this.askingSession(ask.sessionId)), ask.refresh === true);
  }

  /** The cached explanation of this version of the file, or a new one from the model (then cached when it is short). */
  private async explainPurpose(workspaceId: Id, name: string, source: FilePurpose["source"], text: string, chooseModel: () => FilePurposeModel): Promise<FilePurpose> {
    const { indexPath, digest } = purposeEntry(name, text);
    const { input, partial } = purposeInput(name, text, source === "deletion");
    const saved = this.store.filePurposes.get(workspaceId, indexPath, source, digest);
    if (saved) return { text: saved, source, partial, cached: true };

    const model = chooseModel();
    const key = JSON.stringify([workspaceId, indexPath, source, digest, model.profileId, model.model]);
    const reply = await this.explainOnce(key, model, input, FILE_PURPOSE_INSTRUCTIONS, (got) => {
      // A review or an essay is not cached (2026-11-30): it would be shown for this version of the file until it changes.
      const problem = purposeReplyProblem(got);
      if (problem) throw new HostError("conflict", problem);
      if (this.store.getWorkspace(workspaceId)) this.store.filePurposes.put(workspaceId, indexPath, source, digest, got);
    });
    return { text: reply, source, partial, cached: false };
  }

  /**
   * What a turn's change to a file does (the quick look's ?, 2026-11-30). The diff is the one the quick look shows: the
   * turn's edits of the file joined (ui/files/changes.ts), so it ends with the latest edit record's own diff.
   */
  async changePurpose(sessionId: Id, body: { itemId?: unknown; path?: unknown; diff?: unknown; refresh?: unknown }): Promise<ChangePurpose> {
    const { diff, refresh } = body;
    if (typeof diff !== "string" || !diff.trim()) throw new HostError("bad_request", "这个文件没有可说明的改动");
    if (diff.length > MAX_CHANGE_REQUEST_CHARS) throw new HostError("bad_request", "这次改动太大，无法生成说明");
    const { session, workspace, file, name, real } = await this.editedFile(sessionId, body);
    if (file.diff && !trimEnd(diff).endsWith(trimEnd(file.diff))) throw new HostError("bad_request", "改动内容和会话记录对不上，请重新打开这个文件的改动");
    const kind = file.change === "update" && this.madeInTurn(sessionId, file.path, diff) ? "add" : file.change;
    const fileText = real && kind === "update" ? await readPurposeText(real).catch(() => null) : null;
    const { input, partial } = changeInput(name, diff, fileText, kind);
    return this.explainChange([sessionId, workspace.id, name], diff, input, partial, CHANGE_PURPOSE_INSTRUCTIONS, () => this.purposeModel(session), refresh === true);
  }

  /** A change's explanation from memory (unless `refresh`), else from the model, kept in memory (the latest 200). */
  private async explainChange(scope: unknown[], diff: string, input: string, partial: boolean, instructions: string, chooseModel: () => FilePurposeModel, refresh: boolean): Promise<ChangePurpose> {
    const model = chooseModel();
    const digest = createHash("sha256").update(diff).digest("hex");
    const key = JSON.stringify(["change", ...scope, digest, model.profileId, model.model]);
    const saved = refresh ? undefined : this.changePurposes.get(key);
    if (saved !== undefined) return { text: saved, partial, cached: true };
    const text = await this.explainOnce(key, model, input, instructions, (reply) => {
      const problem = changeReplyProblem(reply);
      if (problem) throw new HostError("conflict", problem);
      this.changePurposes.delete(key);
      this.changePurposes.set(key, reply);
      for (const old of this.changePurposes.keys()) {
        if (this.changePurposes.size <= MAX_CHANGE_PURPOSES) break;
        this.changePurposes.delete(old);
      }
    });
    return { text, partial, cached: false };
  }

  /**
   * Whether the turn made the file and edited it again: the latest edit record says update, but the turn's diff starts
   * with the record that made it (the quick look joins them in order, ui/files/changes.ts).
   */
  private madeInTurn(sessionId: Id, written: string, diff: string): boolean {
    const key = pathKey(written);
    return this.store.findItems(sessionId, "tool", { status: "completed" }).some((item) =>
      item.type === "tool" && !!item.files?.some((f) => f.change === "add" && !!f.diff?.trim() && pathKey(f.path) === key && diff.startsWith(trimEnd(f.diff))));
  }

  /** The model for explanations: 设置 → 模型与渠道 → 文件简介, else the session's own (Git Review: the session that opened it, if any). */
  private purposeModel(session: Session | null): FilePurposeModel {
    const setting = readFilePurposeModel(this.store);
    if (!setting && !session) throw new HostError("bad_request", "先在 设置 → 模型与渠道 → 文件简介 选一个模型");
    const model = setting ?? { profileId: session!.profileId, model: session!.options.model ?? null };
    const profile = this.profiles.find((p) => p.id === model.profileId);
    if (!profile) throw new HostError("bad_request", setting ? "文件简介的模型渠道已移除，请到设置 → 模型与渠道 → 文件简介重新选择" : "这个会话的模型渠道已移除，请到设置 → 模型与渠道 → 文件简介另选模型");
    if (setting && profile.unavailable) throw new HostError("bad_request", `文件简介的渠道「${profile.label}」暂不可用：${profile.unavailable}`);
    return model;
  }

  /** One model call per key at a time (two clicks share it), at most 4 at once; `keep` checks and stores the reply. */
  private explainOnce(key: string, model: FilePurposeModel, input: string, instructions: string, keep: (reply: string) => void): Promise<string> {
    let result = this.pendingPurposes.get(key);
    if (!result) {
      if (this.pendingPurposes.size >= 4) throw new HostError("conflict", "正在生成其他文件的说明，请稍后重试");
      const explain = this.runtime.explainFile;
      if (!explain) throw new HostError("bad_request", "所选模型渠道暂不支持生成文件说明");
      result = this.wrap(() => explain.call(this.runtime, model, input, instructions)).then((reply) => {
        const text = reply.trim();
        keep(text);
        return text;
      }).finally(() => this.pendingPurposes.delete(key));
      this.pendingPurposes.set(key, result);
    }
    return result;
  }

  /** The checked file of a session's edit item and the text explained: the file now, or the code its deletion removed. */
  private async purposeTarget(sessionId: Id, body: { itemId?: unknown; path?: unknown }) {
    const { session, workspace, file, name, real } = await this.editedFile(sessionId, body);
    const source: FilePurpose["source"] = file.change === "delete" ? "deletion" : "file";
    let text: string;
    if (!real) {
      const previous = file.diff?.split(/\r?\n/).filter((line) => line.startsWith("-") && !line.startsWith("--- ")).map((line) => line.slice(1)).join("\n");
      if (!previous?.trim()) throw new HostError("not_found", "这个文件已删除，改动记录里没有保留可用的代码");
      text = previous;
    } else {
      text = await readPurposeText(real);
    }
    this.requireWorkspace(workspace.id);
    return { session, workspace, name, source, text };
  }

  /** The session that opened Git Review, for its model; none when it is gone or runs on another computer. */
  private askingSession(sessionId: unknown): Session | null {
    const session = typeof sessionId === "string" && sessionId ? this.store.getSession(sessionId) : undefined;
    return session && session.runtime !== "remote" ? session : null;
  }

  /** A code file of the project by its place there (Git Review's paths): its name (`/`-separated) and real path. */
  private async projectFile(root: string, written: unknown): Promise<{ name: string; real: string }> {
    if (typeof written !== "string" || !supportsFilePurpose(written)) throw new HostError("bad_request", "只有文本代码文件可以生成说明");
    const target = resolveMentioned(written, root);
    if (!target || !isProjectFile(path.relative(root, target))) throw new HostError("bad_request", "只能生成当前项目内的代码文件说明");
    const realRoot = await realpath(root).catch(() => null);
    const real = await realpath(target).catch(() => null);
    if (!realRoot || !real) throw new HostError("not_found", "当前项目里找不到这个文件");
    const name = path.relative(realRoot, real);
    if (!isProjectFile(name) || !supportsFilePurpose(name)) throw new HostError("bad_request", "只能生成当前项目内的代码文件说明");
    return { name: name.split(path.sep).join("/"), real };
  }

  /**
   * The file an edit item of the session changed, inside its project: its name there (`/`-separated) and, unless the
   * edit deleted it, the real path to read it from.
   */
  private async editedFile(sessionId: Id, { itemId, path: written }: { itemId?: unknown; path?: unknown }) {
    const session = this.requireSession(sessionId);
    if (session.runtime === "remote") throw new HostError("read_only", "请在文件所在的电脑上生成说明");
    if (typeof itemId !== "string" || typeof written !== "string" || !supportsFilePurpose(written)) throw new HostError("bad_request", "只有改动列表里的文本代码文件可以生成说明");
    const edit = this.store.getItem(itemId);
    const file = edit?.sessionId === sessionId && edit.type === "tool" && edit.status === "completed" && (edit.kind === "edit" || (!edit.kind && ["edit", "write"].includes(edit.name)))
      ? edit.files?.find((f) => f.path === written) : undefined;
    if (!file) throw new HostError("not_found", "这条会话记录里没有该文件的改动");

    const project = this.requireWorkspace(session.workspaceId);
    const workspace = session.cwd ? { ...project, path: session.cwd } : project;
    const target = resolveMentioned(written, workspace.path);
    if (!target || !isProjectFile(path.relative(workspace.path, target))) throw new HostError("bad_request", "只能生成当前项目内的代码文件说明");
    let name = path.relative(workspace.path, target);
    let real: string | null = null;
    if (file.change !== "delete") {
      const root = await realpath(workspace.path).catch(() => null);
      real = await realpath(target).catch(() => null);
      if (!real) {
        const match = await this.findByEnd(workspace.path, written);
        if (match) real = await realpath(match).catch(() => null);
      }
      if (!root || !real) throw new HostError("not_found", "当前项目里找不到这个文件");
      name = path.relative(root, real);
      if (!isProjectFile(name) || !supportsFilePurpose(name)) throw new HostError("bad_request", "只能生成当前项目内的代码文件说明");
    }
    return { session, workspace, file, name: name.split(path.sep).join("/"), real };
  }

  async exists(input: Partial<FsExistsRequest>): Promise<FsExistsResult> {
    if (!Array.isArray(input.paths) || !input.paths.every((p) => typeof p === "string")) throw new HostError("bad_request", "paths must be a list of strings");
    if (input.paths.length > MAX_EXISTS_PATHS) throw new HostError("bad_request", `at most ${MAX_EXISTS_PATHS} paths at once`);
    let base: string | null = null;
    const project = typeof input.workspaceId === "string" && input.workspaceId ? this.requireWorkspace(input.workspaceId).path : null;
    if (typeof input.cwd === "string" && input.cwd.trim() && path.isAbsolute(input.cwd.trim())) base = input.cwd.trim();
    else base = project;
    const found: Record<string, ExistingPath | null> = {};
    await Promise.all(
      [...new Set(input.paths)].map(async (p) => {
        const abs = resolveMentioned(p, base);
        const info = abs ? await stat(abs).catch(() => null) : null;
        found[p] = abs && info ? { path: abs, dir: info.isDirectory() } : null;
      }),
    );
    // S18: a relative path that is not there from the project's folder may be written from somewhere inside it
    // ("路径相对 UnityProject/…/Simulation/" and then `System/…/X.cs:8`, or a bare `X.cs`): the one file of the
    // project whose path ends with it. Git projects only (their file list is quick to get); several matches link none.
    const root = project ?? base;
    const missing = Object.keys(found).filter((p) => !found[p] && relativeMention(p));
    if (root && missing.length) {
      const list = await this.fileList(root);
      if (list)
        await Promise.all(
          missing.map(async (p) => {
            const rel = findByEnd(p, list);
            if (!rel) return;
            const abs = path.normalize(path.join(root, rel));
            const info = await stat(abs).catch(() => null);
            if (info?.isFile()) found[p] = { path: abs, dir: false };
          }),
        );
    }
    return { found };
  }

  /**
   * The one file under `root` whose path ends with the relative `written`, as the links of a conversation find it (S18);
   * null when none or several. 远程 (2026-10-30): A finds what B's link asks for the same way.
   */
  async findByEnd(root: string, written: string): Promise<string | null> {
    if (!relativeMention(written)) return null;
    const list = await this.fileList(root);
    const rel = list ? findByEnd(written, list) : null;
    return rel ? path.normalize(path.join(root, rel)) : null;
  }

  /** The project's files from git (tracked, and untracked ones not ignored), kept for a short while. */
  private fileList(root: string): Promise<FileList> {
    const now = Date.now();
    const hit = this.lists.get(root);
    if (hit && now - hit.at < FILE_LIST_TTL_MS) return hit.list;
    const list = git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], 64 * 1024 * 1024)
      .then((out): FileList => {
        const files = out.split("\0").filter(Boolean);
        return indexFiles(files);
      })
      .catch((): FileList => null);
    for (const [k, v] of this.lists) if (now - v.at >= FILE_LIST_TTL_MS) this.lists.delete(k);
    this.lists.set(root, { at: now, list });
    return list;
  }
}

/** A relative path as a reply writes it (`a/b.cs`, `.\a\b.cs`, `b.cs`): not absolute, a URL, `~` or `../`. */
function relativeMention(written: string): boolean {
  const s = written.trim();
  return !!s && !/^[a-z][a-z\d+.-]*:/i.test(s) && !/^[\\/]{2}/.test(s) && !s.startsWith("~") && !/^\.\.[\\/]/.test(s);
}

/**
 * The one file of `list` whose path is `written` or ends with `/written` (any case, either slash), or null when none
 * or several do.
 */
export function findByEnd(written: string, list: NonNullable<FileList>): string | null {
  const w = written.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, "").replace(/^\//, "").toLowerCase();
  if (!w || w.endsWith("/")) return null;
  const tail = `/${w}`;
  let hit: string | null = null;
  // Only files of that name can end with it: a few, not every file of the project for every name looked up.
  const candidates = list.byName ? (list.byName.get(w.slice(w.lastIndexOf("/") + 1)) ?? []) : list.lower.keys();
  for (const i of candidates) {
    const f = list.lower[i]!;
    if (f !== w && !f.endsWith(tail)) continue;
    if (hit !== null) return null;
    hit = list.files[i]!;
  }
  return hit;
}

/**
 * Where a path written in a conversation points: absolute (also `file://…`) as is, relative ones from `base`; a path
 * starting with one slash and no drive (`/src/a.ts`) is taken as relative to `base` on Windows. Null for what cannot be
 * a local file: network paths, `~`, other URL schemes, relative paths without a base.
 */
export function resolveMentioned(written: string, base: string | null, p: PathApi = path, windows = process.platform === "win32"): string | null {
  let s = written.trim();
  if (!s || s.length > 1024 || /[\u0000-\u001f]/.test(s)) return null;
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\//i, ""));
    } catch {
      return null;
    }
    // file:///G:/a → G:/a; file:///home/a → /home/a
    if (/^\/[a-z]:[\\/]/i.test(s)) s = s.slice(1);
  }
  if (/^[\\/]{2}/.test(s) || s.startsWith("~") || (/^[a-z][a-z\d+.-]*:/i.test(s) && !/^[a-z]:[\\/]/i.test(s))) return null;
  if (windows && /^[\\/]/.test(s)) return base ? p.normalize(p.join(base, s.slice(1))) : null;
  if (p.isAbsolute(s)) return p.normalize(s);
  return base ? p.normalize(p.join(base, s)) : null;
}
