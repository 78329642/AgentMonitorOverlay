import { useEffect, useMemo, useRef, useState } from "react";
import { composeGitReviewMessage, type GitChangedFile, type GitReviewComment, type Workspace } from "@amo-studio/protocol";
import { call, copyText, HostApiError, type HostLink } from "../host/client.js";
import { buildTranscript, segmentMembers } from "../chat/turns.js";
import { groupRecordedChanges, recordedChanges, sessionReviewChanges } from "../files/changes.js";
import { fileName } from "../files/paths.js";
import { readStored, writeStored } from "../lib/stored.js";
import { showToast } from "../lib/toast.js";
import { TitleMark, WindowControls } from "../shell/WindowControls.js";
import { openViewer } from "../viewer/open.js";
import { DiffView } from "./DiffView.js";
import { FileList, FileListHead, Splitter, useFileFolders } from "./FileList.js";
import { fileOrder, type ListLayout } from "./filetree.js";
import { dropDraft, newDraftKey } from "./drafts.js";
import { DIFF_LAYOUTS, nextDiffLayout, type DiffLayout } from "./layouts.js";
import { step, type ReviewTarget } from "./logic.js";
import { diffText, typingIn, useSelectAll } from "./selectAll.js";
import { useRecordedTokens } from "./tokens.js";
import { recordedDiffRows, turnDiff } from "./turnDiff.js";
import { useReviewDrag } from "./useReviewDrag.js";

type TurnComment = GitReviewComment & { rowKey: string };
const LIST_LAYOUT_KEY = "amo.gitreview.recorded.layout";

/** Edits recorded by the runtime for a turn, session or Plane delivery. */
export function TurnReview({ link, workspace, sessionId, turnItemId, planeDelivery, file, nonce }: { link: HostLink; workspace: Workspace; file: string | null; nonce: string } & (
  { sessionId: string; turnItemId?: string; planeDelivery?: never } | { planeDelivery: NonNullable<ReviewTarget["planeDelivery"]>; sessionId?: never; turnItemId?: never }
)) {
  const [files, setFiles] = useState<ReturnType<typeof sessionReviewChanges> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(file);
  const [layout, setLayout] = useState<DiffLayout>("unified");
  const [listLayout, setListLayout] = useState<ListLayout>(() => readStored(LIST_LAYOUT_KEY) === "tree" ? "tree" : "flat");
  const { closed, toggleFolder } = useFileFolders(selected, listLayout);
  const [width, setWidth] = useState(300);
  const [comments, setComments] = useState<TurnComment[]>([]);
  const [draftAt, setDraftAt] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const planeTask = planeDelivery?.taskId, planeResult = planeDelivery?.resultId;
  const scope = planeResult ? `plane:${planeResult}` : turnItemId ? `turn:${sessionId}:${turnItemId}` : `session:${sessionId}`;
  const label = planeResult ? "专题文件 Review" : turnItemId ? "本轮改动" : "会话改动";
  const refresh = turnItemId ? "" : nonce;

  useEffect(() => {
    document.title = `${label} · Review · ${workspace.name}`;
  }, [label, workspace.name]);
  useEffect(() => {
    let live = true;
    setError(null);
    const load = planeTask && planeResult
      ? call(link, "GET /api/team-board/local/:id/bot/review-files/:resultId", { id: planeTask, resultId: planeResult }, undefined, { workspace: workspace.id }).then(groupRecordedChanges)
      : call(link, "GET /api/sessions/:id/items", { id: sessionId! }).then((items) => {
        if (!turnItemId) return sessionReviewChanges(items.filter(item => item.sessionId === sessionId));
        const members = turnItemId ? buildTranscript(items, false).map(segmentMembers).find((items) => items.some((item) => item.id === turnItemId)) : items;
        if (!members) throw new Error("找不到这一轮的记录。");
        return recordedChanges(members);
      });
    load.then((changes) => {
      if (!live) return;
      setFiles(changes.map(change => ({ scripts: [], ...change })));
      setSelected((current) => changes.some((f) => f.path === current) ? current : changes[0]?.path ?? null);
    }).catch((err: unknown) => {
      if (!live) return;
      if (planeResult) setFiles(null);
      setError(err instanceof HostApiError ? err.message : String(err));
    });
    return () => { live = false; };
  }, [link, sessionId, turnItemId, planeTask, planeResult, workspace.id, refresh]);
  useEffect(() => {
    if (file) setSelected(file);
    setDraftAt(null);
    setActive(null);
  }, [file, nonce]);
  useEffect(() => {
    setDraftAt(null);
    setActive(null);
    scroller.current?.scrollTo({ top: 0 });
  }, [selected]);

  const listed = useMemo<GitChangedFile[]>(() => (files ?? []).map((f) => ({ path: f.path, status: f.change === "add" ? "added" : f.change === "delete" ? "deleted" : "modified", additions: f.added, deletions: f.removed, binary: false })), [files]);
  const order = useMemo(() => fileOrder(listed, listLayout), [listed, listLayout]);
  const scriptOnly = useMemo(() => new Set(files?.filter(f => !f.edits).map(f => f.path)), [files]);
  const shown = files?.find((f) => f.path === selected) ?? null;
  const diffs = useMemo(() => shown?.patches.map(turnDiff) ?? [], [shown]);
  const diff = diffs[0];
  // Repeated edits can reuse a source line number. Keep each recorded occurrence independently addressable.
  const rows = useMemo(() => recordedDiffRows(diffs), [diffs]);
  useReviewDrag(files && !error ? {
    workspace, scope: label, files: listed.filter(f => !scriptOnly.has(f.path)), selected: shown?.path ?? null,
    diff(file) {
      const patches = files.find(f => f.path === file.path)?.patches;
      return patches?.length ? diffText(recordedDiffRows(patches)) : "没有保存差异内容。";
    },
  } : null);
  const tokens = useRecordedTokens(diffs);
  const placed = useMemo(() => {
    const map = new Map<string, TurnComment[]>();
    for (const c of comments) if (c.path === selected) map.set(c.rowKey, [...(map.get(c.rowKey) ?? []), c]);
    return map;
  }, [comments, selected]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of comments) map.set(c.path, (map.get(c.path) ?? 0) + 1);
    return map;
  }, [comments]);
  const draftKey = (row: string) => newDraftKey(scope, selected ?? "", row);
  useSelectAll(true, () => scroller.current?.querySelector<HTMLElement>(".gr-lines") ?? null, () => diffText(rows));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "e") {
        e.preventDefault();
        setLayout(nextDiffLayout);
      }
      if (key === "j" || key === "k" || key === "arrowdown" || key === "arrowup") {
        e.preventDefault();
        setSelected((current) => {
          const index = order.findIndex((f) => f.path === current);
          const next = step(order.map((_, i) => i), index, key === "j" || key === "arrowdown" ? 1 : -1);
          return next === null ? current : order[next]!.path;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order]);

  async function copy(close: boolean) {
    setBusy(true);
    try {
      await copyText(`【${label}批注】\n${composeGitReviewMessage(comments, workspace.name)}`);
      setComments([]);
      if (close) window.close();
    } catch (err) {
      showToast({ text: String(err), error: true });
    } finally { setBusy(false); }
  }

  return (
    <div className="gr-app" data-bot-surface="" data-testid={planeResult ? "plane-delivery-review" : turnItemId ? "turn-review" : "session-review"}>
      <header className="gr-head titlebar">
        <TitleMark />
        <span className="gr-title">Review</span>
        <span className="gr-project">{workspace.name}</span>
        <span className="gr-scope" data-testid="review-scope">{label}</span>
        <span className="spacer" />
        <div className="gr-seg" role="group" aria-label="显示方式">
          {DIFF_LAYOUTS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={layout === id} onClick={() => setLayout(id)}>{label}</button>
          ))}
        </div>
        <WindowControls />
      </header>
      <div className="gr-body">
        <nav className="gr-files" aria-label={planeResult ? "专题交付文件" : `${label}的文件`} style={{ width }}>
          <FileListHead summary={files ? `${files.length} 个文件` : error ? "读取失败" : "正在读取…"} layout={listLayout} treeLabel="工作树" onChange={(next) => {
            setListLayout(next);
            writeStored(LIST_LAYOUT_KEY, next);
          }} />
          {planeResult && <div className="gr-files-hint gr-dim">来源：执行会话的文件编辑记录</div>}
          <div className="gr-files-hint gr-dim">↑ / ↓ 或 J / K 切换文件，E 切换显示方式</div>
          {scriptOnly.size > 0 && <div className="gr-files-hint gr-dim">其中 {scriptOnly.size} 个文件只有脚本线索</div>}
          <FileList files={listed} scriptOnly={scriptOnly} layout={listLayout} selected={selected} perFile={counts} closed={closed} onToggle={toggleFolder} onSelect={setSelected} onMenu={(f) => setSelected(f.path)} />
        </nav>
        <Splitter width={width} onChange={setWidth} />
        <section className="gr-diff" aria-label={`${label}差异`} data-bot-surface={shown ? "" : undefined}>
          {shown && (
            <div className="gr-file-head" data-testid="review-file-head">
              <code title={shown.path}>{fileName(shown.path)}</code>
              <span className="gr-dim">{turnItemId ? label : !shown.edits ? `${shown.scripts.length} 条脚本线索` : shown.scripts.length ? `${shown.edits} 次补丁 · ${shown.scripts.length} 次相关脚本` : `记录了 ${shown.edits} 次改动`}</span>
              <span className="spacer" />
              {shown.edits > 0 && (shown.added > 0 || shown.removed > 0) && <><span className="add">+{shown.added}</span><span className="del">−{shown.removed}</span></>}
              {sessionId && <button type="button" className="btn-ghost small" onClick={() => openViewer({ path: shown.path, workspaceId: workspace.id, sessionId })} data-testid="review-open-viewer">
                查看当前文件
              </button>}
            </div>
          )}
          <div className="gr-scroll-wrap"><div className="gr-scroll" ref={scroller}>
            {error && <div className="gr-notice" role="alert">{error}</div>}
            {shown && !shown.edits && <div className="gr-notice" data-testid="script-evidence">
              <code style={{ overflowWrap: "anywhere" }}>{shown.path}</code>
              <p>当前会话的脚本包含对这个文件的写入操作。没有保存前后差异，无法确认实际改动。可展开命令核对。</p>
            </div>}
            {shown?.scripts.map(script => (
              <details key={script.id} style={{ padding: "8px 12px" }}>
                <summary style={{ cursor: "pointer" }}>{new Date(script.createdAt).toLocaleString("zh-CN")} 的写入命令{script.result === "conflict" ? "（多个操作同时写入，无法区分各自的改动）" : script.result === "changed" ? "（已比对命令前后的文件）" : "（未保存差异）"}</summary>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{script.command}</pre>
              </details>
            ))}
            {!files && !error && <div className="gr-notice">正在读取{label}…</div>}
            {files && !shown && <div className="gr-notice">{planeResult ? "这份专题交付没有已记录的文件改动。" : turnItemId ? "这一轮没有这个文件的改动记录。" : "当前会话没有已记录的文件改动。"}</div>}
            {shown && shown.edits > 0 && !rows.length && <div className="gr-notice">已记录文件改动，但没有保存差异内容。</div>}
            {diff && rows.length > 0 && <DiffView
              diff={diff}
              rows={rows}
              layout={layout}
              tokens={tokens}
              placed={placed}
              elsewhere={[]}
              showSent={false}
              draftAt={draftAt}
              active={active}
              busy={busy}
              draftKey={draftKey}
              onDraft={setDraftAt}
              onActivate={setActive}
              onAdd={(row, note) => {
                setComments((cs) => [...cs, { id: crypto.randomUUID(), workspaceId: workspace.id, range: "working", path: diff.path, side: row.side, line: row.number, lineText: row.line.text, note, state: "draft", sessionId: sessionId ?? null, createdAt: "", updatedAt: "", sentAt: null, rowKey: row.key }]);
                dropDraft(draftKey(row.key));
                setDraftAt(null);
              }}
              onEdit={(id, note) => setComments((cs) => cs.map((c) => c.id === id ? { ...c, note } : c))}
              onDelete={(id) => setComments((cs) => cs.filter((c) => c.id !== id))} onLocate={() => undefined} />}
          </div></div>
        </section>
      </div>
      <footer className="gr-bar">
        <span data-testid="review-draft-count">草稿批注 {comments.length} 条</span>
        <span className="spacer" />
        <button type="button" className="btn-ghost" disabled={busy || !comments.length} onClick={() => void copy(false)}>复制注释</button>
        <button type="button" className="btn-primary" disabled={busy || !comments.length} onClick={() => void copy(true)}>复制并关闭</button>
      </footer>
    </div>
  );
}
