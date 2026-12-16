import type { SessionStatus } from "@amo-studio/protocol";

// Focus in the main window's look (2026-10-29 evening, the user: version A of out/html/focus-design.html, every row
// starting with a status word as in C, the entries as B's cards). The status word says what a row is in a mark and a
// word — the mark so it never rests on colour alone — and its tone colours the word and the card's left bar.

export type Tone = "att" | "run" | "wait" | "done" | "bad";

/** A session's tone and word (完成待审核 is `done`, 等子 agent `run` with 等待). */
export function sessionWord(status: SessionStatus, opts: { toReview?: boolean; waitsSubs?: boolean } = {}): { tone: Tone; word: string } {
  if (opts.toReview) return { tone: "done", word: "完成" };
  if (opts.waitsSubs) return { tone: "run", word: "等待" };
  switch (status) {
    case "awaiting-approval":
      return { tone: "att", word: "批准" };
    case "awaiting-answer":
      return { tone: "att", word: "回答" };
    case "awaiting-review":
      return { tone: "att", word: "审阅" };
    case "running":
      return { tone: "run", word: "运行" };
    case "error":
      return { tone: "bad", word: "出错" };
    case "interrupted":
      return { tone: "bad", word: "中断" };
    case "completed":
      return { tone: "wait", word: "完成" };
    default:
      return { tone: "wait", word: "空闲" };
  }
}

function StatusMark({ tone }: { tone: Tone }) {
  if (tone === "run") return <span className="focus-st-dot" aria-hidden="true" />;
  if (tone === "wait") return <span className="focus-st-ring" aria-hidden="true" />;
  if (tone === "done") {
    return (
      <svg className="focus-st-svg" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 6.3 5 8.8 9.5 3.4" />
      </svg>
    );
  }
  return (
    <svg className="focus-st-svg" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M6 2.6v3.8" />
      <circle cx="6" cy="9.1" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function StatusWord({ tone, word }: { tone: Tone; word?: string }) {
  return (
    <span className={word ? `focus-st ${tone}` : `focus-st ${tone} icon-only`} data-testid="focus-status-word">
      <StatusMark tone={tone} />
      {word}
    </span>
  );
}
