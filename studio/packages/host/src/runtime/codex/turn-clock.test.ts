import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSessionState } from "./state.js";
import { clockFor, CodexTurnClock } from "./turn-clock.js";

describe("Codex turn timing", () => {
  let now = 0;
  let clock: CodexTurnClock;
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    clock = new CodexTurnClock("t");
  });
  afterEach(() => vi.restoreAllMocks());

  it("times only output deltas, excluding both the initial wait and delayed billing", () => {
    now = 1200; clock.output();
    now = 2600; clock.output();
    now = 4900; expect(clock.usage(56)).toEqual({ ms: 1400, tokens: 56, basis: "stream" });
    now = 5200; clock.output();
    now = 5800; clock.output();
    expect(clock.usage(24)).toEqual({ ms: 2000, tokens: 80, basis: "stream" });
    now = 6000;
    expect(clock.finish()).toEqual({ wallMs: 6000, firstOutputMs: 1200, decodeMs: 2000, toolMs: 0, waitMs: 0, otherMs: 4000 });
  });

  it.each([2000, 10000])("keeps a %d ms tool out of speed, even if usage arrives after it", duration => {
    clock.output();
    now = 500; clock.output();
    expect(clock.usage(10)?.ms).toBe(500);
    now = 600; clock.output();
    now = 1200; clock.output();
    clock.tool("cmd", true);
    now += duration; clock.tool("cmd", false);
    expect(clock.usage(80)).toBeUndefined();
    clock.output();
    now += 500; clock.output();
    expect(clock.usage(20)).toEqual({ ms: 1000, tokens: 30, basis: "stream" });
    expect(clock.finish()).toEqual({ wallMs: 1700 + duration, firstOutputMs: 0, decodeMs: 1000, toolMs: duration, waitMs: 0, otherMs: 700, incomplete: true });
  });

  it("counts concurrent tools once, with nested approvals and questions taking precedence", () => {
    now = 100; clock.tool("a", true);
    now = 200; clock.tool("b", true);
    now = 300; clock.wait("approval", true);
    now = 400; clock.tool("c", true);
    now = 500; clock.wait("input", true);
    now = 600; clock.tool("a", false);
    now = 700; clock.wait("approval", false);
    now = 800; clock.wait("input", false);
    now = 900; clock.tool("c", false);
    now = 1000; clock.tool("b", false);
    now = 1100;
    expect(clock.finish()).toEqual({ wallMs: 1100, decodeMs: 0, toolMs: 400, waitMs: 500, otherMs: 200 });
  });

  it("does not charge retries, tool-only steps or interrupted samples to the next reply", () => {
    expect(clock.usage(65)).toBeUndefined();
    now = 100; clock.output();
    now = 800; clock.wait("retry", true);
    now = 1800; clock.wait("retry", true);
    now = 2800; clock.output();
    now = 2900; clock.output();
    expect(clock.usage(250)).toBeUndefined();
    now = 3000; clock.output();
    now = 3100; clock.tool("unfinished", true);
    now = 3900;
    expect(clock.finish()).toEqual({ wallMs: 3900, firstOutputMs: 100, decodeMs: 0, toolMs: 800, waitMs: 2000, otherMs: 1100, incomplete: true });
  });

  it("skips single chunks, out-of-turn usage and output during a pending confirmation", () => {
    const st = newSessionState();
    st.activeTurnId = "t";
    st.clock = clock;
    expect(clockFor(st, undefined)).toBe(clock);
    clock.output();
    now = 400; expect(clock.usage(10)).toBeUndefined();
    clock.wait("approve", true);
    now = 800; clock.output();
    now = 1000; clock.wait("approve", false);
    now = 1200; clock.output();
    expect(clock.usage(99)).toBeUndefined();
    now = 1250; clock.output();
    now = 1400; expect(clockFor(st, "old")).toBeUndefined();
    now = 1850; clock.output();
    expect(clockFor(st, "t")?.usage(18)).toMatchObject({ ms: 600, tokens: 18 });
    expect(clock.finish()).toMatchObject({ decodeMs: 600, waitMs: 600, otherMs: 650, incomplete: true });
  });
});
