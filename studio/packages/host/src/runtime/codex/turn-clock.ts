import type { TurnDecode, TurnTiming } from "@amo-studio/protocol";
import type { SessionState } from "./state.js";

/** An old turn's late usage, approval or tool completion must not consume a newer turn's sample. */
export function clockFor(st: SessionState, turnId: string | null | undefined): CodexTurnClock | undefined {
  return st.clock && st.clock.turnId === (turnId ?? st.activeTurnId) ? st.clock : undefined;
}

const monotonicMs = () => Math.round(performance.now());

/**
 * Codex reports totals per call but doesn't identify a call on every delta. Only pair consecutive output
 * deltas with a usage report when nothing invalidated that sample. Time to the report itself isn't output.
 * Keep constant history regardless of the number of tokens, with sets for concurrent blocking operations.
 */
export class CodexTurnClock {
  private readonly start = monotonicMs();
  private changed = this.start;
  private readonly tools = new Set<string>();
  private readonly waits = new Set<string>();
  private toolMs = 0;
  private waitMs = 0;
  private firstOutputMs?: number;
  private sample?: { first: number; last: number };
  private ambiguous = false;
  private incomplete = false;
  private decodeMs = 0;
  private tokens = 0;

  constructor(readonly turnId: string) {}

  /** Nested approvals take precedence. Overlapping tools only advance the clock once. */
  private advance(now: number): void {
    if (this.waits.size) this.waitMs += now - this.changed;
    else if (this.tools.size) this.toolMs += now - this.changed;
    this.changed = now;
  }

  private invalidate(): void {
    if (this.sample) {
      this.ambiguous = true;
      this.incomplete = true;
      delete this.sample;
    }
  }

  tool(id: string, started: boolean): void {
    this.resume();
    this.advance(monotonicMs());
    this.invalidate();
    if (started) this.tools.add(id);
    else if (!this.tools.delete(id)) this.incomplete = true;
  }

  wait(id: string, started: boolean): void {
    if (!started && !this.waits.has(id)) return;
    this.advance(monotonicMs());
    this.invalidate();
    if (started) this.waits.add(id);
    else this.waits.delete(id);
  }

  /** A retry's end is only observable when Codex resumes activity. */
  resume(): void {
    this.wait("retry", false);
  }

  output(): void {
    this.resume();
    const now = monotonicMs();
    this.firstOutputMs ??= now - this.start;
    if (this.tools.size || this.waits.size) this.ambiguous = true;
    if (this.ambiguous) return;
    if (this.sample) this.sample.last = now;
    else this.sample = { first: now, last: now };
  }

  /** A delayed report still belongs in usage, even if timing it would give misleading tok/s. */
  usage(tokens: number): TurnDecode | undefined {
    const sample = this.sample;
    delete this.sample;
    this.ambiguous = false;
    if (!sample || sample.last <= sample.first || tokens <= 0) {
      if (tokens > 0 || sample) this.incomplete = true;
      return;
    }
    this.decodeMs += sample.last - sample.first;
    this.tokens += tokens;
    return { ms: this.decodeMs, tokens: this.tokens, basis: "stream" };
  }

  finish(): TurnTiming {
    this.advance(monotonicMs());
    const wallMs = this.changed - this.start;
    const { toolMs, waitMs, decodeMs, firstOutputMs } = this;
    return {
      wallMs, toolMs, waitMs, decodeMs, otherMs: wallMs - toolMs - waitMs - decodeMs,
      ...(firstOutputMs !== undefined ? { firstOutputMs } : {}),
      ...(this.incomplete || this.sample || this.ambiguous || this.tools.size || this.waits.size ? { incomplete: true } : {}),
    };
  }
}
