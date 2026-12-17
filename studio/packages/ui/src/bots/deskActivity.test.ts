import { expect, it } from "vitest";
import type { Session, SessionItem, StudioBot, Task } from "@amo-studio/protocol";
import { deskHistory, deskSessions, overlaps, sameDesk } from "./deskActivity.js";

it("66 selects related local conversations without leaking archived or remote work", () => {
  const bot = { id: "b", homeSessionId: "home" } as StudioBot;
  const tasks = [{ id: "t", capabilityBots: [{ id: "b" }] }, { id: "r", botId: "b", remote: true }, { id: "x", botId: "b", archivedAt: "1" }] as Task[];
  const sessions = ["t", "r", "x", "other"].map(taskId => ({ id: taskId, taskId, updatedAt: "1" })) as Session[];
  sessions.push({ id: "home", updatedAt: "2" } as Session, { id: "cloud", taskId: "t", runtime: "remote" } as Session);
  expect(deskSessions(bot, tasks, sessions).related.map(s => s.id)).toEqual(["home", "t"]);
});

it("75/84 compare same workspaces and isolate separate working directories", () => {
  const a = { id: "1", cwd: "C:\\Project", workspaceId: "w" } as Session;
  expect(sameDesk(a, a)).toBe(false);
  expect(sameDesk(a, { ...a, id: "2", cwd: "c:/project/" })).toBe(true);
  expect(sameDesk(a, { ...a, id: "2", cwd: "c:/project2" })).toBe(false);
  expect(sameDesk(a, { ...a, id: "2", workspaceId: "w2" })).toBe(false);
  expect(overlaps([".\\Game.cs", "test.cs"], ["game.cs"])).toEqual([".\\Game.cs"]);
});

it("78–82/86/89 keep currencies separate, count only completed changes, and reset failure streaks", () => {
  const items = [
    { type: "turn", state: "failed" },
    { type: "turn", state: "completed", charge: { unit: "USD", amount: 0.2 } },
    { type: "turn", state: "failed", charge: { unit: "CNY", amount: 0.3 } },
    { type: "turn", state: "failed" },
    { type: "turn", state: "running" },
    { type: "tool", kind: "read", status: "completed", summary: "README" },
    { type: "tool", kind: "read", status: "failed", summary: "not read" },
    { type: "tool", kind: "edit", status: "completed", files: [{ path: "a" }, { path: "a" }] },
    { type: "tool", kind: "edit", status: "running", files: [{ path: "b" }] },
    { type: "tool", kind: "review", status: "running" },
  ] as SessionItem[];
  const report = deskHistory(items);
  expect(report).toMatchObject({ failed: 2, charged: 2, turns: 4, costs: [["USD", 0.2], ["CNY", 0.3]], reads: ["README"], edits: ["a"], writing: true });
  expect(report.recent[0]?.kind).toBe("review");
  expect(report.checks).toHaveLength(1);
});
