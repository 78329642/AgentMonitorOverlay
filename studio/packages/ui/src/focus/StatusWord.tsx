import type { SessionStatus } from "@amo-studio/protocol";

// Focus status visuals (2026-12-22 redesign):
// - StatusAnchor: compact 20px leading geometric mark (replaces the old left accent bar + wide pill so titles get room).
// - StatusWord: compact right-aligned semantic tag with mark + word (never relies on colour alone).

export type Tone = "att" | "run" | "wait" | "done" | "bad" | "reply";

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

export function StatusMark({ tone, ring }: { tone: Tone; ring?: boolean }) {
  if (tone === "run" && ring) {
    return (
      <svg className="focus-st-svg" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <circle cx="6" cy="6" r="3.8" strokeDasharray="14 6" />
      </svg>
    );
  }
  if (tone === "run") return <span className="focus-st-dot" aria-hidden="true" />;
  if (tone === "wait") return <span className="focus-st-ring" aria-hidden="true" />;
  if (tone === "done") {
    return (
      <svg className="focus-st-svg" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 6.3 5 8.8 9.5 3.4" />
      </svg>
    );
  }
  if (tone === "bad") {
    return (
      <svg className="focus-st-svg" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 2.1 10.6 9.9H1.4L6 2.1Z" />
        <path d="M6 5.2v2" />
        <circle cx="6" cy="8.5" r="0.55" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (tone === "reply") {
    return (
      <svg className="focus-st-svg" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 2.8h8v5.2H4.8L2 9.8V2.8Z" />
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

/** Compact 20px leading geometric anchor on the left of a Focus card. */
export function StatusAnchor({ tone, ring, size = "md" }: { tone: Tone; ring?: boolean; size?: "sm" | "md" }) {
  return (
    <span className={`focus-anchor ${tone}${size === "sm" ? " sm" : ""}${ring ? " wait-sub" : ""}`} aria-hidden="true">
      <StatusMark tone={tone} ring={ring} />
    </span>
  );
}

/** Compact semantic status tag (used inline on the right or inside lead meta). */
export function StatusWord({ tone, word, showMark = false }: { tone: Tone; word?: string; showMark?: boolean }) {
  return (
    <span className={word ? `focus-st ${tone}` : `focus-st ${tone} icon-only`} data-testid="focus-status-word">
      {(!word || showMark) && <StatusMark tone={tone} />}
      {word}
    </span>
  );
}
