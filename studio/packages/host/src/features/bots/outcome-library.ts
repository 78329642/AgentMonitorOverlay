import { createHash, randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { OUTCOME_LIBRARY_KINDS, activeWorkSession, botCanSeeProject, recordedFileEdits, type OutcomeDraftTarget,
  type OutcomeLibraryEntry, type OutcomeLibraryKind, type OutcomeLibraryPreview, type Session, type Task, type Workspace } from "@amo-studio/protocol";
import type { FeatureHost } from "../../core/feature.js";
import { isLocalLeadSession } from "../../core/bot-lead-access.js";
import { boundedText, HostError } from "../../core/shared.js";

type Input = Record<string, unknown>;
type Content = Omit<OutcomeLibraryPreview, "entry" | "revision">;
type Candidate = { entry: OutcomeLibraryEntry; search?: string; open(): Content };
const PAGE = 40;
const CONCLUSIONS = "outcome-conclusions:";
const unavailable = () => new HostError("conflict", "成果、任务或项目已变化，请重新打开。");
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const kinds: Record<string, OutcomeLibraryKind> = {
  png: "图片", jpg: "图片", jpeg: "图片", webp: "图片", gif: "图片", bmp: "图片",
  html: "原型", htm: "原型", md: "文档", markdown: "文档", txt: "文档", pdf: "文档",
  docx: "文档", xlsx: "文档", csv: "文档", pptx: "文档",
};
const kindOf = (path: string): OutcomeLibraryKind => kinds[extname(path).slice(1).toLowerCase()] ?? "代码记录";
const shortId = (value: string) => value.slice(-8);
const escapeLabel = (s: string) => s.replace(/[\x00-\x1f\x7f@]/gu, " ").trim();

// Resolve both the written path and its real target. The project library never follows a link outside its project.
function inside(root: string, full: string) {
  const path = relative(root, full);
  return path && path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path) && !path.includes(":") ? path : undefined;
}
function privatePath(path: string) {
  return path.split(/[\\/]/u).some(part => part.startsWith(".") || /^(?:credentials?|secrets?|id_(?:rsa|ed25519)|appsettings\.local)(?:\.|$)/iu.test(part) ||
    /\.(?:pem|key|pfx|p12|jks|keystore)$/iu.test(part));
}
function projectPath(project: Workspace, cwd: string, raw: string) {
  if (!raw || raw.length > 2000 || /[\x00-\x1f\x7f]/u.test(raw) || /^[\\/]{2}/u.test(raw) || /^(?![a-z]:[\\/])[a-z][a-z\d+.-]*:/iu.test(raw)) return;
  const full = resolve(cwd, raw);
  const path = inside(project.path, full);
  if (path && !privatePath(path)) return path.replaceAll("\\", "/");
}
function liveFile(project: Workspace, path: string) {
  try {
    const full = resolve(project.path, path);
    const real = inside(realpathSync(project.path), realpathSync(full));
    if (real && !privatePath(real) && statSync(full).isFile()) return path;
  } catch { /* Historical paths can disappear. */ }
}

function links(markdown: string) {
  const found: Array<{ name: string; raw: string; inline: boolean }> = [];
  for (const match of markdown.matchAll(/(!)?\[([^\]\r\n]*)\]\((<[^>\r\n]+>|[^)\r\n]+)\)|\x60([^\x60\r\n]+)\x60/gu)) {
    if (match[1]) continue; // Inline images may be message attachments or remote tracking pixels.
    const raw = match[3] ?? match[4]!;
    found.push({ name: match[2]?.trim() ?? "", raw: raw.trim().replace(/^<|>$/gu, ""), inline: !match[3] });
    if (found.length === 50) break;
  }
  return found;
}

export class OutcomeLibrary {
  constructor(private host: FeatureHost<"bots" | "orchestration">) {}
  private get store() { return this.host.store; }
  private project(raw: Input) {
    const project = this.store.getWorkspace(boundedText(raw.workspaceId, "项目", 200));
    if (!project || project.archivedAt || project.builtin === "common") throw unavailable();
    return project;
  }
  private botAllowed(project: Workspace, botId: string) {
    const bot = this.host.bots.list().find(b => b.id === botId);
    return !!bot && botCanSeeProject(bot, project);
  }
  private visible(project: Workspace, task: Task | undefined): task is Task {
    if (!task || task.workspaceId !== project.id || task.archivedAt || task.remote || task.botId ||
        task.topicId && this.store.getTopic(task.topicId)?.archivedAt) return false;
    return [task.holderBot?.id, ...(task.capabilityBots ?? []).map(b => b.id)].every(id => !id || this.botAllowed(project, id));
  }
  private conclusions(taskId: string): Array<{ workspaceId: string; id: string; title: string; text: string; at: string }> {
    return JSON.parse(this.store.getKv(CONCLUSIONS + taskId)?.value ?? "[]");
  }
  private candidates(project: Workspace, task: Task): Candidate[] {
    const sessions = new Map(this.store.listSessions({ taskId: task.id })
      .filter(s => s.workspaceId === project.id && s.runtime !== "remote").map(s => [s.id, s]));
    const rows: Candidate[] = [];
    const files = new Map<string, Candidate>();
    const make = (id: string, title: string, kind: OutcomeLibraryKind, at: string, version: string, sessionId?: string): OutcomeLibraryEntry =>
      ({ id, title, kind, at, version, taskId: task.id, taskTitle: task.title, sessionId });

    function gatherLinks(text: string, origin: { id: string; at: string; session: Session; version: string }, savedPaths?: Set<string>) {
      for (const { name, raw, inline } of links(text)) {
        if (/^https?:\/\//iu.test(raw)) {
          if (inline) continue;
          try {
            const url = new URL(raw);
            if (url.username || url.password || url.search || /(?:^|\/)(?:attachments?|private|download)(?:\/|$)/iu.test(url.pathname) ||
                /^(?:localhost|127\.|0\.0\.0\.0$|\[)/iu.test(url.hostname)) continue;
            const href = url.href;
            const entry = make("link/" + hash(href), name || url.hostname, "链接", origin.at, origin.version, origin.session.id);
            if ((files.get(entry.id)?.entry.at ?? "") <= origin.at) files.set(entry.id, { entry, search: href, open: () => ({ url: href }) });
          } catch { /* Invalid URLs do not become links. */ }
          continue;
        }
        let written: string;
        try { written = decodeURIComponent(raw.split(/[?#]/u)[0]!).replace(/^file:\/\/\/(?=[a-z]:)/iu, "").replace(/^\/(?=[a-z]:[\\/])/iu, "").replace(/:\d+(?::\d+)?$/u, ""); }
        catch { continue; }
        const path = projectPath(project, origin.session.cwd ?? project.path, written);
        if (!path || !extname(path) || savedPaths?.has(path.toLowerCase())) continue;
        const file = liveFile(project, path);
        if (!file) continue;
        const key = "file/" + hash(path.toLowerCase());
        const entry = { ...make(key, name || basename(path), kindOf(path), origin.at, "当前文件", origin.session.id), path };
        const previous = files.get(key);
        if (!previous || previous.entry.at <= origin.at) files.set(key, { entry, open: () => {
          if (!liveFile(project, path)) throw unavailable();
          return { file };
        } });
      }
    }

    const saved = this.host.outcomes.searchable(task.id, project.id, id => this.botAllowed(project, id));
    const pathsByResult = new Map<string, Set<string>>();
    for (const { path, sessionId, version } of saved) {
      if (privatePath(path) || sessionId && !sessions.has(sessionId)) continue;
      const canonical = path.replaceAll("\\", "/");
      if (version.resultId && !version.decision) {
        if (!pathsByResult.has(version.resultId)) pathsByResult.set(version.resultId, new Set());
        pathsByResult.get(version.resultId)!.add(canonical.toLowerCase());
      }
      const label = version.selected ? "已选用" : version.decision === "reject" ? "已否决" : version.decision ? "曾选用" : "交付快照";
      const entry = { ...make("snapshot/" + version.id, basename(path), kindOf(path), version.at, label + " · " + shortId(version.id), sessionId), path: canonical };
      rows.push({ entry, search: [version.reason, version.keep, version.view?.tab].filter(Boolean).join(" "), open: () => {
        const snap = this.host.outcomes.preview({ taskId: task.id, versionId: version.id });
        return { image: snap.image, ...(snap.version.kind === "html" ? { html: snap.text } : { text: snap.text }) };
      } });
    }
    for (const [i, result] of this.host.orchestration.results(task.id).entries()) {
      const session = sessions.get(result.sessionId);
      if (result.taskId !== task.id || !session || result.submittedByBotId && !this.botAllowed(project, result.submittedByBotId)) continue;
      const at = result.createdAt || result.updatedAt;
      const version = "交付第 " + (i + 1) + " 版 · " + shortId(result.id);
      const text = [result.summary, result.verification].filter(Boolean).join("\n\n");
      const entry = make("delivery/" + result.id, "交付第 " + (i + 1) + " 版", "交付", at, version, session.id);
      rows.push({ entry, search: text, open: () => ({ text }) });
      gatherLinks(text, { id: result.id, at, session, version }, pathsByResult.get(result.id));
    }

    // Query only recorded output and edits of sessions started in this project. No input attachments, tool reads or filesystem discovery.
    const output = this.store.db.prepare("SELECT id FROM items WHERE session_id = ? AND " +
      "((type = 'agent' AND (instr(body, '](') OR instr(body, char(96)))) OR (type = 'tool' AND instr(body, '\"files\"')))");
    for (const session of sessions.values()) {
      for (const { id } of output.iterate(session.id) as Iterable<{ id: string }>) {
        const item = this.store.getItem(id);
        if (!item || item.sessionId !== session.id) continue;
        const version = "会话记录 #" + item.seq;
        if (item.type === "agent" && !item.streaming) gatherLinks(item.markdown, { id, at: item.createdAt, session, version });
        for (const [i, edit] of recordedFileEdits(item).entries()) {
          const path = projectPath(project, session.cwd ?? project.path, edit.path);
          if (!path) continue;
          const entry = { ...make("edit/" + hash([id, i]), basename(path), "代码记录", item.createdAt, version, session.id), path };
          const text = edit.diff || (edit.change === "add" ? "新增" : edit.change === "delete" ? "删除" : "修改") + " " + path + " (+" + edit.added + " / −" + edit.removed + ")";
          rows.push({ entry, open: () => ({ text }) });
        }
      }
    }
    for (const note of this.conclusions(task.id)) if (note.workspaceId === project.id) {
      rows.push({ entry: make("conclusion/" + note.id, note.title, "结论", note.at, "已保存 · " + shortId(note.id)),
        search: note.text, open: () => ({ text: note.text }) });
    }
    return [...rows, ...files.values()];
  }

  list(raw: Input) {
    const project = this.project(raw);
    const taskId = raw.taskId === undefined ? undefined : boundedText(raw.taskId, "任务", 200);
    const tasks = taskId ? [this.store.getTask(taskId)] : this.store.listTasks();
    const text = typeof raw.text === "string" ? raw.text.trim().slice(0, 200).toLowerCase() : "";
    if (raw.kind !== undefined && !OUTCOME_LIBRARY_KINDS.includes(raw.kind as OutcomeLibraryKind)) throw new HostError("bad_request", "成果类型无效。");
    const entries = tasks.filter(t => this.visible(project, t)).flatMap(t => this.candidates(project, t))
      .filter(({ entry, search }) => (!raw.kind || raw.kind === entry.kind) &&
        (!text || [entry.title, entry.taskTitle, entry.path, entry.version, search].some(value => value?.toLowerCase().includes(text))))
      .map(({ entry }) => entry)
      .sort((a, b) => b.at.localeCompare(a.at) || a.taskId.localeCompare(b.taskId) || a.id.localeCompare(b.id));
    const offset = typeof raw.offset === "number" && Number.isSafeInteger(raw.offset) ? Math.max(0, raw.offset) : 0;
    return { entries: entries.slice(offset, offset + PAGE), total: entries.length };
  }
  private selection(raw: Input) {
    const project = this.project(raw);
    const task = this.store.getTask(boundedText(raw.taskId, "任务", 200));
    if (!this.visible(project, task)) throw unavailable();
    const entryId = boundedText(raw.entryId, "成果", 200);
    const row = this.candidates(project, task).find(c => c.entry.id === entryId);
    if (!row) throw unavailable();
    return { project, row };
  }
  private open(project: Workspace, row: Candidate): OutcomeLibraryPreview {
    const content = row.open();
    // A current-file pointer is identified as such. Recheck its identity on reference, without treating it as a snapshot.
    const full = content.file && statSync(resolve(project.path, content.file));
    const revision = hash([project.id, project.path, row.entry, content, full && [full.mtimeMs, full.ctimeMs, full.size]]);
    return { entry: row.entry, revision, ...content };
  }
  preview(raw: Input) {
    const { project, row } = this.selection(raw);
    return this.open(project, row);
  }
  private validTarget(project: Workspace, task: Task | undefined, session: Session | undefined): session is Session {
    if (!session || !task || !this.visible(project, task) || task.holderSwitch || session.taskId !== task.id ||
        session.workspaceId !== project.id || session.kind !== "main" || session.parentId || !activeWorkSession(session) ||
        session.writer !== "workbench") return false;
    if (!task.lead) return true;
    if (task.leadMode === "local") return isLocalLeadSession(this.store, session);
    const term = task.botLead?.kind === "appointed" ? task.botLead.term : undefined;
    return term?.sessionId === session.id && term.state === "active" && (term.runState === "idle" || term.runState === "running");
  }
  targets(raw: Input): OutcomeDraftTarget[] {
    const { project, row } = this.selection(raw);
    const targets: OutcomeDraftTarget[] = [];
    for (const task of this.store.listTasks()) if (task.id !== row.entry.taskId && this.visible(project, task)) {
      for (const session of this.store.listSessions({ taskId: task.id })) if (this.validTarget(project, task, session)) {
        targets.push({ taskId: task.id, taskTitle: task.title, sessionId: session.id, sessionTitle: session.title });
      }
    }
    return targets.sort((a, b) => a.taskTitle.localeCompare(b.taskTitle) || a.sessionTitle.localeCompare(b.sessionTitle));
  }
  reference(raw: Input) {
    const { project, row } = this.selection(raw);
    const session = this.store.getSession(boundedText(raw.targetSessionId, "目标会话", 200));
    const task = session?.taskId ? this.store.getTask(session.taskId) : undefined;
    if (!this.validTarget(project, task, session) || task!.id === row.entry.taskId) throw unavailable();
    const preview = this.open(project, row);
    if (preview.revision !== raw.revision) throw new HostError("conflict", "成果已变化，请重新预览后再引用。");
    const { entry } = preview;
    const title = [entry.title, entry.taskTitle, entry.version].map(escapeLabel).join(" · ");
    const text = ["【引用成果】" + title, "来源任务 " + entry.taskId + " / " + entry.id,
      entry.path && !preview.file && "来源文件 " + entry.path,
      preview.text && ["结论", "文档", "代码记录"].includes(entry.kind) && "版本摘录\n" +
        preview.text.slice(0, 2000).replace(/@|\[\[amo:|【(?:图片|资源) \d+：/gu, m => m.replaceAll("@", "＠").replaceAll("[", "［").replaceAll("【", "〔"))].filter(Boolean).join("\n");
    const file = preview.file ? resolve(project.path, preview.file) : undefined;
    return { sessionId: session.id, taskId: task!.id, text, image: preview.image, file, url: preview.url };
  }
  saveConclusion(raw: Input) {
    const project = this.project(raw);
    const task = this.store.getTask(boundedText(raw.taskId, "任务", 200));
    if (!this.visible(project, task)) throw unavailable();
    const title = boundedText(raw.title, "标题", 100), text = boundedText(raw.text, "结论", 6000);
    const record = { id: randomUUID(), workspaceId: project.id, title, text, at: new Date().toISOString() };
    this.store.setKv(CONCLUSIONS + task.id, JSON.stringify([record, ...this.conclusions(task.id)]));
    this.host.publish({ type: "bots.changed" });
    return { id: "conclusion/" + record.id, taskId: task.id, taskTitle: task.title, title, kind: "结论", at: record.at,
      version: "已保存 · " + shortId(record.id) } satisfies OutcomeLibraryEntry;
  }
}
