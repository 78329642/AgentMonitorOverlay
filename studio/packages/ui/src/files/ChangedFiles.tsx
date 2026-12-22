import { useId, useMemo, useState } from "react";
import { supportsFilePurpose, type FilePurpose, type SessionItem } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { IconFile } from "../attach/icons.js";
import { openReview, useIsGitRepo } from "../gitreview/open.js";
import { turnChanges, turnMoreTouched, type TurnFile as ChangedFile } from "./changes.js";
import { RecentCommits } from "../gitreview/RecentCommits.js";
import { useExistingPath } from "./exists.js";
import { useFileLinks, type PreviewTarget } from "./FileLinks.js";
import { fileName, folderOf } from "./paths.js";
import { changeSetMaterial, changeSurface } from "../chat/materials.js";
import { botSurface } from "../bots/botSurface.js";

// Under a finished turn's reply (stage 12, S12-C, after DSH's changed-files card): the files the turn changed with
// their line counts. A click shows the file's change in this turn in the quick look; 在 Review 里看 opens Git Review.
// 2026-12-14: files commands changed (marked 命令, no line counts: what they held before is not known) open in Git
// Review at that file, whose diff is git's.

export function TurnChanges({ items }: { items: readonly SessionItem[] }) {
  const ctx = useFileLinks();
  const files = useMemo(() => turnChanges(items), [items]);
  const more = useMemo(() => turnMoreTouched(items), [items]);
  if (!ctx || (!files.length && !more)) return null;
  return <ChangesCard link={ctx.link} workspaceId={ctx.workspaceId} sessionId={ctx.remote ? null : ctx.sessionId} turnItemId={items[0]!.id} files={files} more={more} />;
}

function ChangesCard({ link, workspaceId, sessionId, turnItemId, files, more }: { link: HostLink; workspaceId: string | null; sessionId: string | null; turnItemId: string; files: ChangedFile[]; more: number }) {
  const ctx = useFileLinks()!;
  const repository = useIsGitRepo(ctx.link, sessionId ? workspaceId : null);
  const [history, setHistory] = useState(false);
  const review = (repository || ctx.cwd) && workspaceId && sessionId ? (file?: string) => openReview({ workspaceId, sessionId, ...(ctx.cwd ? { worktreeSessionId: sessionId } : {}), ...(file ? { file } : {}) }) : null;
  const showGit = more > 0 || files.some(f => f.byCommand);
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const group = useMemo(() => {
    if (ctx.remote) return {};
    const material = changeSetMaterial(files, "本轮改动", `turn:${sessionId}:${turnItemId}`, ctx.cwd);
    return botSurface(() => material);
  }, [files, sessionId, turnItemId, ctx.remote, ctx.cwd]);
  return (
    <div className="turn-changes" data-testid="turn-changes" {...group}>
      <div className="tc-head">
        <span className="tc-title">改动了 {files.length + more} 个文件</span>
        {(added > 0 || removed > 0) && (
          <span className="tc-stat">
            <span className="add">+{added}</span> <span className="del">−{removed}</span>
          </span>
        )}
        <span className="spacer" />
        {repository && workspaceId && sessionId && <button type="button" className="tc-review" aria-expanded={history} onClick={() => setHistory(!history)} title="展开当前分支的最近提交，可拖入机器人审查">最近提交</button>}
        {workspaceId && sessionId && (!showGit || review) && (
          <button type="button" className="tc-review" {...group} onClick={() => showGit && review ? review() : openReview({ workspaceId, sessionId, turnItemId, file: files[0]!.path })} data-testid="turn-changes-review">
            在 Review 里看
          </button>
        )}
      </div>
      {repository && history && workspaceId && sessionId && <RecentCommits key={sessionId} link={ctx.link} workspaceId={workspaceId} sessionId={sessionId} cwd={ctx.cwd} />}
      {files.map((f) => (
        <ChangeRow key={f.path} file={f} turnItemId={turnItemId} review={review} />
      ))}
      {more > 0 && (
        <div className="tc-more" data-testid="turn-changes-more">
          命令还改了 {more} 个文件{review ? "，在 Review 里看全部" : ""}
        </div>
      )}
    </div>
  );
}

function ChangeRow({ file, review, turnItemId }: { file: ChangedFile; turnItemId: string; review: ((file?: string) => void) | null }) {
  const ctx = useFileLinks()!;
  // The absolute path once known (a deleted file keeps its name relative to the project).
  const found = useExistingPath(ctx.link, { workspaceId: ctx.cwd ? null : ctx.workspaceId, cwd: ctx.cwd }, file.path);
  // The explanation reads an edit record's diff: a file only commands changed has none.
  const explainable = !ctx.remote && !!ctx.sessionId && file.edits > 0 && supportsFilePurpose(file.path);
  // A command's change is git's to show (the turn's edit diffs, if any, are not all of it).
  const inReview = file.byCommand && review ? () => review(found?.path ?? file.path) : null;
  const target: PreviewTarget = {
    file: found ? { path: found.path } : { path: file.path, ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}) },
    diff: file,
    turnItemId,
    ...(explainable && ctx.sessionId ? { change: { sessionId: ctx.sessionId, ...file.record } } : {}),
  };
  return (
    <div className="tc-file-line">
      <button
        type="button"
        className="tc-row"
        data-testid="turn-change"
        {...(!ctx.remote && changeSurface(file, target.file.path))}
        title={`${found?.path ?? file.path}\n${file.byCommand ? "命令改的文件，" : ""}${inReview ? "点击在 Review 里看改动" : "点击查看这一轮的改动"} · 右键更多`}
        onClick={(e) => (e.ctrlKey || e.metaKey ? ctx.editor({ file: target.file }) : inReview ? inReview() : ctx.preview(file.edits > 0 ? target : { file: target.file }))}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          ctx.menu(e, file.edits > 0 ? target : { file: target.file });
        }}
      >
        <IconFile />
        <span className="tc-name">{fileName(file.path)}</span>
        {folderOf(file.path) && <span className="tc-dir">{folderOf(file.path)}</span>}
        {file.change !== "update" && <span className="tc-tag">{file.change === "add" ? "新文件" : "已删除"}</span>}
        {file.byCommand && (
          <span className="tc-tag tc-tag-command" title="运行命令时改的，没有行数" data-testid="turn-change-command">
            命令
          </span>
        )}
        <span className="tc-row-stat">
          {file.added > 0 && <span className="add">+{file.added}</span>} {file.removed > 0 && <span className="del">−{file.removed}</span>}
        </span>
      </button>
      {explainable && ctx.sessionId && (
        <FilePurposeButton key={file.record.itemId} link={ctx.link} sessionId={ctx.sessionId} file={file} />
      )}
    </div>
  );
}

function FilePurposeButton({ link, sessionId, file }: { link: HostLink; sessionId: string; file: ChangedFile }) {
  const detailsId = useId();
  const name = fileName(file.path);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<FilePurpose | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function load() {
    setResult(null);
    setError("");
    setRemoved(false);
    setLoading(true);
    try {
      setResult(await call(link, "POST /api/sessions/:id/file-purpose", { id: sessionId }, file.record));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  // 删除 (2026-11-30): a wrong explanation stays cached for this version of the file until it changes; this forgets it.
  async function remove() {
    setError("");
    setRemoving(true);
    try {
      await call(link, "POST /api/sessions/:id/file-purpose/delete", { id: sessionId }, file.record);
      setResult(null);
      setRemoved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <>
      <button type="button" className="tc-purpose-btn" aria-label={`查看 ${name} 的用途`} aria-expanded={open} aria-controls={open ? detailsId : undefined} title="查看文件用途。没有缓存时生成简介，使用设置里的文件简介模型。" onClick={() => {
        setOpen(!open);
        if (!open && !loading && !removing) void load();
      }} data-testid="turn-change-purpose">?</button>
      {open && (
        <div id={detailsId} className="tc-purpose" data-testid="turn-change-purpose-details">
          <div className="tc-purpose-head">
            <strong>文件用途</strong>
            {result && <span>{result.cached ? "本地缓存" : "AI 总结"} · {result.source === "deletion" ? "删除记录中的代码片段" : result.partial ? "当前文件的开头和结尾" : "当前文件"}</span>}
            {result && (
              <button type="button" className="tc-purpose-delete" disabled={removing} title="删除这条说明。再点问号会重新生成。" onClick={() => void remove()} data-testid="turn-change-purpose-delete">
                {removing ? "正在删除…" : "删除"}
              </button>
            )}
          </div>
          {loading && <span role="status">正在查找或生成文件说明…</span>}
          {result && <div className="tc-purpose-text">{result.text}</div>}
          {removed && (
            <div className="tc-purpose-removed">
              <span role="status">已删除这条说明。</span>
              <button type="button" className="tc-review" onClick={() => void load()}>重新生成</button>
            </div>
          )}
          {error && <div className="tc-purpose-error"><span role="alert">{error}</span><button type="button" className="tc-review" onClick={() => void load()}>重试</button></div>}
        </div>
      )}
    </>
  );
}
