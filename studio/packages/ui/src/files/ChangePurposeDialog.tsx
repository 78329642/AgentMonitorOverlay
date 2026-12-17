import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChangePurpose } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { FloatBox } from "../review/FloatBox.js";
import { Markdown, MarkdownFileLinks } from "../lib/markdown.js";
import { fileName } from "./paths.js";

// 这次改动做了什么 (2026-11-30): the quick look's ? beside 本轮改动 opens this — what this turn's change to the file
// does, a sentence and a few points written for the person. The Host keeps the answer in memory until it stops
// (Studio's 完全退出), never on disk; 重新生成 asks the model again.
// A floating box, not a modal (the user, same day): read beside the changed code, so no backdrop and a press outside
// does not close it; moved by its head, sized by its corner (FloatBox), closed by its × (or Esc inside it). It opens
// left of the quick look, so the diff stays in sight.
// Git Review's 文件简介 and 改动说明 (same day) open the same box (ExplainFloat), at the window's right.

/** The change the quick look shows, for asking about it: the session, the turn's latest edit record of the file, its diff. */
export interface ChangeRef {
  sessionId: string;
  itemId: string;
  path: string;
  diff: string;
}

/** What the box shows once the Host answered: the text, and a line on where it came from. */
export interface Explained {
  text: string;
  note: string;
}

export const EXPLAIN_WIDTH = 420;

/** Where the box opens: left of the quick look when there is room, else at the window's left. */
function openingPlace(): { left: number; top: number } {
  const preview = document.querySelector(".file-preview")?.getBoundingClientRect();
  const left = preview ? preview.left - EXPLAIN_WIDTH - 16 : window.innerWidth - EXPLAIN_WIDTH - 24;
  return { left: Math.max(16, left), top: Math.max(16, (preview?.top ?? 80) + 48) };
}

/** The note under a change's explanation. */
export function changeNote(result: ChangePurpose): string {
  return `${result.cached ? "本次运行中生成过，直接复用" : "AI 总结"}${result.partial ? " · 改动或文件较长，只看了一部分" : ""} · 关闭 AMO 后不保留`;
}

export function ChangePurposeDialog({ link, change, onClose }: { link: HostLink; change: ChangeRef; onClose(): void }) {
  return (
    <ExplainFloat
      title="这次改动做了什么"
      path={change.path}
      testId="change-purpose"
      place={openingPlace}
      loadingText="正在生成改动说明…"
      onClose={onClose}
      load={async (refresh) => {
        const got = await call(link, "POST /api/sessions/:id/change-purpose", { id: change.sessionId }, { itemId: change.itemId, path: change.path, diff: change.diff, ...(refresh ? { refresh: true } : {}) });
        return { text: got.text, note: changeNote(got) };
      }}
    />
  );
}

/**
 * The floating box an explanation is read in: asks once when opened, 重新生成 (or 重试) asks again with `refresh`.
 * `load` is read when asked, so a box keeps its own question while it is open.
 */
export function ExplainFloat({
  title,
  path,
  testId,
  place: placeAt,
  loadingText,
  load: ask,
  onClose,
}: {
  title: string;
  path: string;
  testId: string;
  place(): { left: number; top: number };
  loadingText: string;
  load(refresh: boolean): Promise<Explained>;
  onClose(): void;
}) {
  const [result, setResult] = useState<Explained | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [place] = useState(placeAt);
  const asked = useRef(0);

  async function load(refresh: boolean) {
    const n = ++asked.current;
    setError("");
    setLoading(true);
    if (refresh) setResult(null);
    try {
      const got = await ask(refresh);
      if (n === asked.current) setResult(got);
    } catch (err) {
      if (n === asked.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (n === asked.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load(false);
    return () => {
      asked.current++;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const head = (
    <>
      <span className="change-purpose-title">{title}</span>
      <span className="change-purpose-file" title={path}>
        {fileName(path)}
      </span>
      <span className="spacer" />
      {/* Its own press: the head's would start a drag. */}
      <button type="button" className="icon-btn change-purpose-close" aria-label={`关闭${title}`} title="关闭" onPointerDown={(e) => e.stopPropagation()} onClick={onClose} data-testid={`${testId}-close`}>
        ×
      </button>
    </>
  );

  return createPortal(
    <FloatBox
      className="change-purpose"
      style={{ left: place.left, top: place.top }}
      width={EXPLAIN_WIDTH}
      title={head}
      label={title}
      testId={testId}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {/* Focusable, so a press on the text takes the focus here and Esc closes the box. */}
      <div className="change-purpose-body" tabIndex={-1}>
        {loading && <span className="change-purpose-note" role="status">{loadingText}</span>}
        {result && (
          <div className="change-purpose-text" data-testid={`${testId}-text`}>
            <MarkdownFileLinks.Provider value={null}>
              <Markdown source={result.text} />
            </MarkdownFileLinks.Provider>
          </div>
        )}
        {error && (
          <span className="form-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="change-purpose-foot">
        {result && <span className="change-purpose-note">{result.note}</span>}
        <span className="spacer" />
        <button type="button" className="btn-ghost small" disabled={loading} title="不用缓存，让模型重新写一份" onClick={() => void load(true)} data-testid={`${testId}-refresh`}>
          {error ? "重试" : "重新生成"}
        </button>
      </div>
    </FloatBox>,
    document.body,
  );
}
