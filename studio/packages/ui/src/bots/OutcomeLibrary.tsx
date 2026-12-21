import { useState, type FormEvent } from "react";
import { FolderOpen } from "lucide-react";
import { OUTCOME_LIBRARY_KINDS, type OutcomeDraftTarget, type OutcomeLibraryEntry, type OutcomeLibraryKind,
  type OutcomeLibraryPreview, type OutcomeLibrarySelection, type Task, type Workspace } from "@amo-studio/protocol";
import { FileTypeIcon } from "../files/FileTypeIcon.js";
import { viewFile } from "../files/FileLinks.js";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import { attachmentUrl } from "../lib/attachments.js";
import { Modal } from "../lib/Modal.js";
import { showToast } from "../lib/toast.js";
import { appendOutcomeDraft } from "./outcomeDraft.js";
import "./outcomes.css";
import "./outcomeLibrary.css";

type Props = {
  link: HostLink;
  workspaceId: string;
  workspaces: readonly Workspace[];
  onOpenTask?(taskId: string, sessionId?: string): void;
};
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const scopeChanged = (type: string) => /^(?:task|topic|workspace|session)\.|^(?:bots|bot-lead)\.changed$/u.test(type);
const timestamp = (iso: string) => new Date(iso).toLocaleString();
const targetKey = (target: OutcomeDraftTarget) => target.sessionId ?? target.taskId;
const iconPath = (entry: OutcomeLibraryEntry) => entry.path || ({ 图片: "image.png", 原型: "prototype.html", 文档: "document.md", 代码记录: "code.ts", 链接: "url", 结论: "note", 交付: "delivery" }[entry.kind]);

export function ProjectOutcomes(props: Props) {
  const [open, setOpen] = useState(false);
  const projects = props.workspaces.filter(w => !w.archivedAt && w.builtin !== "common");
  if (!projects.some(w => w.id === props.workspaceId)) return null;
  return <>
    <button type="button" className="btn-ghost small project-outcomes-open" onClick={() => setOpen(true)}><FolderOpen size={15}/>项目成果库</button>
    {open && <ProjectDialog {...props} workspaces={projects} close={() => setOpen(false)}/>}
  </>;
}

function ProjectDialog({ link, workspaceId, workspaces, onOpenTask, close }: Props & { close(): void }) {
  const [chosen, choose] = useState(workspaceId);
  const current = workspaces.some(w => w.id === chosen) ? chosen : workspaceId;
  return <Modal portal label="项目成果库" className="outcomes-modal outcome-library-modal" backdropClassName="outcomes-layer" onClose={close}>
    <header><strong>项目成果库</strong><button type="button" className="btn-ghost small" onClick={close}>关闭</button></header>
    <label className="outcome-library-project">项目 <select className="field" value={current} onChange={e => choose(e.target.value)}>
      {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
    </select></label>
    <Library key={current} link={link} workspaceId={current} onOpenTask={onOpenTask && ((taskId, sessionId) => { close(); onOpenTask(taskId, sessionId); })}/>
  </Modal>;
}

export function TaskOutcomes({ task, ...props }: Props & { task: Task }) {
  const [save, setSave] = useState(false);
  return <section aria-label="任务成果" className="task-outcomes">
    <div className="outcome-library-actions">
      <ProjectOutcomes {...props}/>
      <button type="button" className="btn-ghost small" onClick={() => setSave(!save)} aria-expanded={save}>保存结论</button>
    </div>
    {save && <SaveConclusion link={props.link} taskId={task.id} workspaceId={task.workspaceId} close={() => setSave(false)}/>}
    <Library link={props.link} workspaceId={task.workspaceId} taskId={task.id} onOpenTask={props.onOpenTask}
      allowReference={props.workspaces.some(w => w.id === task.workspaceId && w.builtin !== "common")}/>
  </section>;
}

function SaveConclusion({ link, taskId, workspaceId, close }: Pick<Props, "link" | "workspaceId"> & { taskId: string; close(): void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await call(link, "POST /api/outcomes/library/conclusion", {}, { workspaceId, taskId, title, text });
      showToast({ text: "已保存到任务成果" });
      close();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <form className="outcome-form" onSubmit={e => void save(e)}>
    <label>标题<input autoFocus className="field" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} required/></label>
    <label>结论<textarea className="field" rows={4} value={text} maxLength={6000} onChange={e => setText(e.target.value)} required/></label>
    {error && <small role="alert">{error}</small>}
    <div className="outcome-library-actions">
      <button type="button" className="btn-ghost small" onClick={close} disabled={busy}>取消</button>
      <button type="submit" className="btn-primary small" disabled={busy || !title.trim() || !text.trim()}>保存到成果</button>
    </div>
  </form>;
}

function Library({ link, workspaceId, taskId, onOpenTask, allowReference = true }: Pick<Props, "link" | "workspaceId" | "onOpenTask"> &
    { taskId?: string; allowReference?: boolean }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<OutcomeLibraryKind | "">("");
  const [offset, setOffset] = useState(0);
  const [entry, setEntry] = useState<OutcomeLibraryEntry>();
  const query = { workspaceId, taskId, text, kind: kind || undefined, offset };
  const [loaded] = useLiveResource<{ entries: OutcomeLibraryEntry[]; total: number } | { error: string } | null>({
    initial: null, reset: true,
    load: async () => {
      try { return await call(link, "POST /api/outcomes/library", {}, query); }
      catch (e) { return { error: errorText(e) }; }
    },
    reloadOn: event => scopeChanged(event.type) || (event.type === "item.appended" || event.type === "item.updated") && (
      event.item.type === "agent" && !event.item.streaming || event.item.type === "tool" && event.item.status !== "running" && !!event.item.files?.length),
    reloadDelay: 350,
  }, [link.url, link.token, workspaceId, taskId, text, kind, offset]);
  const page = loaded && "entries" in loaded ? loaded : null;
  const error = loaded && "error" in loaded ? loaded.error : "";
  return <>
    <div className="outcome-library-filters">
      <input type="search" aria-label="搜索成果" className="field" placeholder="搜索成果或来源任务" maxLength={200} value={text}
        onChange={e => { setText(e.target.value); setOffset(0); }}/>
      <select aria-label="成果类型" className="field" value={kind} onChange={e => { setKind(e.target.value as OutcomeLibraryKind | ""); setOffset(0); }}>
        <option value="">全部类型</option>
        {OUTCOME_LIBRARY_KINDS.map(k => <option key={k}>{k}</option>)}
      </select>
    </div>
    <div className="outcome-library-list" aria-label={taskId ? "本任务成果列表" : "项目成果列表"}>
      {error ? <p role="alert">{error}</p> : !page ? <p role="status">正在加载成果…</p> :
        page.entries.length ? page.entries.map(item => <article key={item.taskId + "/" + item.id}>
          <button type="button" className="outcome-library-row" onClick={() => setEntry(item)}>
            <FileTypeIcon path={iconPath(item)}/>
            <span><b>{item.title}</b><small>{[item.kind, !taskId && item.taskTitle, item.version].filter(Boolean).join(" · ")}</small>
              {item.path && item.path !== item.title && <small title={item.path}>{item.path}</small>}</span>
            <time dateTime={item.at}>{timestamp(item.at)}</time>
          </button>
        </article>) : <p>{text || kind ? "未找到匹配的成果。" : "还没有可查看的成果。"}</p>}
    </div>
    {page && (offset > 0 || page.total > page.entries.length) && <nav className="outcome-library-actions" aria-label="成果分页">
      <button type="button" className="btn-ghost small" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 40))}>上一页</button>
      <small>{page.total} 项</small>
      <button type="button" className="btn-ghost small" disabled={offset + page.entries.length >= page.total} onClick={() => setOffset(offset + 40)}>下一页</button>
    </nav>}
    {entry && <Preview link={link} selection={{ workspaceId, taskId: entry.taskId, entryId: entry.id }} close={() => setEntry(undefined)}
      onOpenTask={onOpenTask} allowReference={allowReference}/>}
  </>;
}

function Preview({ link, selection, close, onOpenTask, allowReference }: Pick<Props, "link" | "onOpenTask"> &
    { selection: OutcomeLibrarySelection; close(): void; allowReference: boolean }) {
  const [error, setError] = useState("");
  const [targets, setTargets] = useState<OutcomeDraftTarget[]>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ taskId: string; sessionId?: string }>();
  const [loaded] = useLiveResource<OutcomeLibraryPreview | { error: string } | null>({
    initial: null,
    load: async () => {
      try { return await call(link, "POST /api/outcomes/library/preview", {}, selection); }
      catch (e) { return { error: errorText(e) }; }
    },
    reloadOn: event => scopeChanged(event.type),
    reloadDelay: 120,
  }, [link.url, link.token, selection.workspaceId, selection.taskId, selection.entryId]);
  const preview = loaded && "entry" in loaded ? loaded : null;
  const loadError = loaded && "error" in loaded ? loaded.error : "";
  const entry = preview?.entry;
  async function chooseTarget() {
    setBusy(true); setError("");
    try { setTargets(await call(link, "POST /api/outcomes/library/targets", {}, selection)); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  async function reference() {
    const target = targets?.find(t => targetKey(t) === selected);
    if (!preview || !target || busy) return;
    setBusy(true); setError("");
    try {
      const receipt = await call(link, "POST /api/outcomes/library/reference", {}, { ...selection, targetTaskId: target.taskId,
        targetSessionId: target.sessionId, revision: preview.revision });
      appendOutcomeDraft(receipt);
      setDraft(receipt);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  return <Modal portal label="成果预览" className="outcomes-modal outcome-library-modal" backdropClassName="outcomes-layer" onClose={close} busy={busy}>
    <header><strong>{entry?.title ?? "成果预览"}</strong><button type="button" className="btn-ghost small" onClick={close} disabled={busy}>返回列表</button></header>
    {(loadError || error) && <p role="alert">{loadError || error}</p>}
    {!preview && !loadError && <p role="status">正在打开成果…</p>}
    {preview && entry && <>
      <div className="outcome-meta"><b>{entry.taskTitle}</b><small>{entry.kind} · {entry.version} · {timestamp(entry.at)}</small>{entry.path && <small>{entry.path}</small>}</div>
      <div className="outcome-body">
        {preview.image && <img className="outcome-picture" alt={entry.title} src={attachmentUrl(link, preview.image)}/>}
        {preview.html && <iframe title={entry.title} sandbox="" referrerPolicy="no-referrer"
          srcDoc={"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'\">" + preview.html}/>}
        {preview.text && <pre>{preview.text}</pre>}
        {preview.file && <button type="button" className="btn-ghost" onClick={() => viewFile({ file: { path: preview.file!, workspaceId: selection.workspaceId } }, selection.workspaceId, entry.sessionId)}>
          用查看器打开当前文件
        </button>}
        {preview.url && <button type="button" className="link-btn" onClick={() => void window.amo?.openExternal?.(preview.url!)}>{preview.url}</button>}
      </div>
      {targets && !draft && <div className="outcome-form">
        {targets.length ? <label>目标任务<select className="field" value={selected} onChange={e => setSelected(e.target.value)} disabled={busy}>
          <option value="">选择同项目任务</option>
          {targets.map(t => <option key={targetKey(t)} value={targetKey(t)}>{t.taskTitle} · {t.sessionTitle || "待开始"} · {t.taskId.slice(-8)}</option>)}
        </select></label> : <p>本项目暂无其他可以引用成果的任务。</p>}
      </div>}
      {draft && <p role="status">已放入任务草稿，等待你发送。</p>}
      <footer>
        {onOpenTask && <button type="button" className="btn-ghost small" disabled={busy} onClick={() => { close(); onOpenTask(entry.taskId, entry.sessionId); }}>回到来源任务</button>}
        {draft ? onOpenTask && <button type="button" className="btn-primary" onClick={() => { close(); onOpenTask(draft.taskId, draft.sessionId); }}>打开草稿</button>
          : targets ? <button type="button" className="btn-primary" disabled={busy || !selected} onClick={() => void reference()}>放入草稿</button>
            : allowReference && <button type="button" className="btn-primary" disabled={busy} onClick={() => void chooseTarget()}>引用到任务草稿</button>}
      </footer>
    </>}
  </Modal>;
}
