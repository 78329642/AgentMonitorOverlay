import { expect, it } from "vitest";
import type { Session, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { deskSessions, parallelWork, sharedEdits } from "./deskActivity.js";

it("only groups simultaneous work in the same actual directory with a related session", () => {
  const workspaces = [{ id: "w", path: "D:\\Repo" }] as Workspace[];
  const running = (id: string, cwd?: string) => ({ id, status: "running", workspaceId: "w", cwd }) as Session;
  const main = running("main"), peer = running("peer", "d:/repo/"), tree = running("tree", "d:/repo-other");
  const valid = [main, peer, tree, running("other", tree.cwd), { ...main, id: "old", status: "completed" as const }];
  expect(parallelWork(valid, [main], workspaces)).toEqual([{ directory: workspaces[0]!.path, sessions: [main, peer] }]);
  expect(parallelWork(valid.filter(s => s !== peer), [main], workspaces)).toEqual([]);
  expect(parallelWork(valid, [], workspaces)).toEqual([]);
});

it("counts shared files once, ignoring repeats in one session and unrelated peers", () => {
  const edits = [
    { id: "a", paths: ["./src/App.ts", "one.ts", "ONE.ts"] },
    { id: "b", paths: ["D:\\Repo\\src\\app.ts", "else.ts"] },
    { id: "c", paths: ["src/app.ts", "else.ts"] },
  ];
  expect(sharedEdits("d:/repo", edits, new Set(["a"]))).toEqual([{ path: "./src/App.ts", ids: new Set(["a", "b", "c"]) }]);
});

it("selects related local conversations without leaking archived or remote work", () => {
  const bot = { id: "b", homeSessionId: "home" } as StudioBot;
  const tasks = [{ id: "t", capabilityBots: [{ id: "b" }] }, { id: "r", botId: "b", remote: true }, { id: "x", botId: "b", archivedAt: "1" }] as Task[];
  const sessions = ["t", "r", "x", "other"].map(taskId => ({ id: taskId, taskId, updatedAt: "1" })) as Session[];
  sessions.push({ id: "home", updatedAt: "2" } as Session, { id: "cloud", taskId: "t", runtime: "remote" } as Session);
  expect(deskSessions(bot, tasks, sessions).related.map(s => s.id)).toEqual(["home", "t"]);
});

it("puts requests, errors and throttled sessions first, newest first within each group", () => {
  const bot = { id: "b", taskId: "t" } as StudioBot;
  const sessions = ["error", "awaiting-answer", "idle", "running"].map((status, i) => ({
    id: String(i), taskId: "t", status, updatedAt: String(i), wake: i === 2 ? { limit: { message: "限流" } } : undefined,
  })) as Session[];
  expect(deskSessions(bot, [{ id: "t" } as Task], sessions).related.map(s => s.id)).toEqual(["2", "1", "0", "3"]);
});
