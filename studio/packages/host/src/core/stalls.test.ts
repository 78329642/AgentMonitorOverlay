import { expect, it, vi } from "vitest";
import { monitorStalls, StallWindow, timeSync } from "./stalls.js";

it("bounds the list, discards previous ticks and keeps the longest synchronous work", () => {
  const window = new StallWindow(0);
  window.record("GC", 80);
  expect(window.tick(100)).toBeUndefined();
  for (let i = 1; i <= 7; i++) window.record("broadcast", i * 10);
  window.record("SQLite history", 530);
  const line = window.tick(700);
  expect(line).toContain("Host stalled 500ms");
  expect(line).toContain("sync=[SQLite history 530ms, broadcast 70ms, broadcast 60ms, broadcast 50ms, broadcast 40ms]");
  expect(window.tick(1300)).toContain("sync=[unknown]");
});

it("preserves exceptions and promise identity without logging their contents", () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const stop = monitorStalls();
  try {
    const pending = Promise.resolve("private response");
    expect(timeSync("MCP task_list", () => pending)).toBe(pending);
    expect(() => timeSync("HTTP GET /api/tasks/:id", () => {
      vi.advanceTimersByTime(10);
      throw new Error("private input");
    })).toThrow("private input");
    vi.advanceTimersByTime(100);
    expect(log).not.toHaveBeenCalled();
  } finally {
    stop();
    log.mockRestore();
    vi.useRealTimers();
  }
});
