import { expect, it } from "vitest";
import type { BotWorkCard } from "@amo-studio/protocol";
import { currentWork, directoryStatus, progressOf, runningTime, uniqueWork, workAlerts, workGroup } from "./workDisplay.js";

const running: BotWorkCard = {
  taskId: "task", workspaceId: "p", title: "联调", project: "客户端", roles: ["execute"], column: "doing", formalReview: true,
  activity: "running", status: "执行中", updatedAt: "2026-12-18T01:01:00Z",
};
it("keeps one entry for the owner and watchers and never counts a watcher as executing", () => {
  const watcher: BotWorkCard = { ...running, roles: ["follow"], follow: { state: "watching", when: "accepted", id: "f", taskId: "task", workspaceId: "p", createdAt: running.updatedAt } };
  expect(uniqueWork({ a: [running], b: [watcher] })).toEqual([running]);
  expect(uniqueWork({ b: [watcher], a: [running] })).toEqual([running]);
  expect(workGroup(watcher)).toBe("正在跟进");
  expect(directoryStatus("idle", watcher)).toBe("waiting");
  expect(workGroup(running)).toBe("执行中");
  expect(workAlerts({ a: [running], b: [watcher] })).toEqual([]);
  const update = { ...watcher, unread: true };
  expect(workAlerts({ a: [update], b: [update] })).toMatchObject([{ ids: ["a", "b"], label: "跟进有新汇报" }]);
  expect(workAlerts({ a: [{ ...update, unread: false }] })).toEqual([]);
});
it("prioritises the person's decisions over ongoing work and distinguishes waiting on a lead", () => {
  const review: BotWorkCard = { ...running, taskId: "r", activity: "review", status: "等你验收" };
  const child: BotWorkCard = { ...review, taskId: "c", status: "等主控验收" };
  expect(currentWork([child, running, review])).toBe(review);
  expect(currentWork([child, running])).toBe(running);
  expect(directoryStatus("working", review)).toBe("review");
  expect(directoryStatus("idle", { ...running, unread: true })).toBe("unread");
  expect(workGroup(child)).toBe("等待中");
  expect(workGroup(review)).toBe("需要你");
  expect(workGroup({ ...running, activity: "error", status: "已中断" })).toBe("待继续");
  expect(workAlerts({ a: [{ ...running, status: "等你处理" }] })).toMatchObject([{ label: "等你处理" }]);
  expect(workAlerts({ a: [{ ...running, activity: "returned", status: "已退回" }] })).toMatchObject([{ label: "已退回" }]);
});
it("explains progress only from actual checks, delivery counts or live turns", () => {
  const now = Date.parse(running.updatedAt) + 62000;
  expect(runningTime(running, now)).toBe("");
  expect(progressOf(running)).toBeUndefined();
  expect(runningTime({ ...running, runningSince: running.updatedAt }, now)).toBe("运行 1 分钟");
  expect(runningTime({ ...running, activity: "done", runningSince: running.updatedAt }, now)).toBe("");
  expect(progressOf({ ...running, checklist: { total: 3, completed: 1 } })).toEqual({ label: "已核对", done: 1, total: 3 });
  expect(progressOf({ ...running, progress: { total: 5, accepted: 2 } })).toEqual({ label: "已验收", done: 2, total: 5 });
});
