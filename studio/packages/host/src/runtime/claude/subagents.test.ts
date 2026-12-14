import { afterEach, expect, it, vi } from "vitest";
import type { ClaudeCore } from "./core.js";
import type { ClaudeTurns } from "./turns.js";
import type { Live } from "./live.js";
import { ClaudeSubagents } from "./subagents.js";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it("finishes a delayed transcript read while open and cancels outstanding reads before the database closes", () => {
  vi.useFakeTimers();
  const core = { setStatus: vi.fn(), store: { getSession: (id: string) => ({ id, parentId: "parent" }) } } as unknown as ClaudeCore;
  const agents = new ClaudeSubagents(core, {} as ClaudeTurns);
  const read = vi.spyOn(agents, "fillFromLog").mockReturnValue(false);
  const live = { subUsage: new Map() } as unknown as Live;
  agents.end(live, "a", "completed");
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2000);
  expect(read).toHaveBeenCalledTimes(2);
  agents.end(live, "b", "interrupted");
  agents.end(live, "c", "completed");
  agents.shutdown();
  agents.end(live, "d", "interrupted");
  expect(read).toHaveBeenCalledTimes(5);
  vi.advanceTimersByTime(3000);
  expect(read).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(0);
});
