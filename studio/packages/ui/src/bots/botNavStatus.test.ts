import type { DecisionRequest, PlaneBotAttention, Session, Task } from "@amo-studio/protocol";
import { expect, it } from "vitest";
import { planeBotNeedsAttention, unityEnvironmentHint } from "../teamtasks/planeBotAttention.js";
import { planeBotStatus } from "../teamtasks/PlaneBot.js";
import { botNavStatusDetails, botNavStatuses, botNavTickets, botTicketSummary } from "./botNavStatus.js";

function job(id: string, state: PlaneBotAttention["state"], changes: Partial<PlaneBotAttention> = {}): PlaneBotAttention {
  return { id, state, item: { number: id, title: id }, botName: "公司Codex", botTaskId: "home", botSessionId: null, taskId: null, ...changes };
}

it("asks for help instead of reporting rework on a Unity environment failure", () => {
  const issue = job("#13", "executing", { unityEnvironment: { runId: "r", message: "系统可用内存不足，Unity 编译中断。" } });
  expect(planeBotNeedsAttention(issue)).toBe(true);
  expect(planeBotStatus(issue)).toContain("环境异常");
  expect(botNavTickets([issue]).get("home")![0]?.label).toBe("验收环境异常");
  expect(unityEnvironmentHint(issue.unityEnvironment!.message)).toContain("保存工作");
  expect(unityEnvironmentHint("另一个 Unity 占用工程")).not.toContain("内存不足");
});

it("keeps each Bot's active tickets and summarizes mixed execution and queue states", () => {
  const tickets = botNavTickets([job("1", "queued"), job("2", "executing"), job("3", "executing"),
    job("4", "sent", { requesterReview: "waiting" }), job("5", "archived"), job("6", "declined"), job("7", "sent"),
    job("8", "review", { botTaskId: "other-home" })]);
  const active = tickets.get("home")!;
  expect(active.map(({ job, label }) => [job.id, label])).toEqual([["2", "执行中"], ["3", "执行中"], ["1", "排队中"], ["4", "等发起人确认"]]);
  expect(botTicketSummary(active)).toBe("4 张工单 · 2 张执行中");
  expect(botTicketSummary(tickets.get("other-home")!)).toBe("1 张工单 · 1 张等你验收");
});

it("prioritizes the user's next action and distinguishes an external review from local acceptance", () => {
  const waiting = job("1", "sent", { requesterReview: "waiting" });
  const group = (...jobs: PlaneBotAttention[]) => botNavTickets(jobs).get("home")!;
  expect(botTicketSummary(group(waiting, job("2", "awaiting-user"), job("3", "review"), job("4", "executing")))).toBe("4 张工单 · 2 张等你处理");
  expect(group(waiting)[0]!.status).toBe("waiting");
  expect(group({ ...waiting, requesterReview: "confirmed" })[0]!.status).toBe("archivable");
  expect(botTicketSummary([])).toBe("");
});

it("alerts on a system pause but leaves a manual or legacy pause quiet", () => {
  const manual = job("1", "paused");
  const system = job("2", "paused", { systemPauseReason: "模型渠道不可用" });
  expect(planeBotNeedsAttention(manual)).toBe(false);
  expect(planeBotNeedsAttention(system)).toBe(true);
  expect(planeBotStatus(system)).toContain("模型渠道不可用");
  expect(botNavTickets([manual, system]).get("home")?.map((t) => t.status)).toEqual(["help", "paused"]);
  expect(planeBotNeedsAttention({ ...system, state: "executing" })).toBe(false);
});

it("treats a posted Plane requester question as waiting externally without raising local attention", () => {
  const posted = job("1", "awaiting-user", { rootTaskId: "t-root", manualIntake: true, awaitingRequester: true });
  const local = job("2", "awaiting-user", { rootTaskId: "t-local", manualIntake: true });
  expect(planeBotNeedsAttention(posted)).toBe(false);
  expect(planeBotNeedsAttention(local)).toBe(true);
  expect(planeBotStatus(posted)).toBe("已发猩球，等发起人回复");
  const tickets = botNavTickets([posted]);
  expect(tickets.get("home")![0]).toMatchObject({ status: "waiting", label: "等发起人回复" });

  const now = "2026-12-02T00:00:00.000Z";
  const tasks: Task[] = [
    { id: "home", title: "Bot", description: "", workspaceId: "ws", topicId: null, column: "todo", createdAt: now, updatedAt: now, archivedAt: null, botId: "b-1" },
    { id: "t-root", title: "工单", description: "", workspaceId: "ws", topicId: "tp-1", column: "doing", createdAt: now, updatedAt: now, archivedAt: null, lead: true },
  ];
  const sessions: Session[] = [
    { id: "s-1", taskId: "t-root", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "", status: "idle", writer: "workbench", runtimeRef: "r", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
  ];
  const postedDecision: DecisionRequest = { id: "d-1", taskId: "t-root", sessionId: "s-1", question: "确认尺寸", options: [], state: "open", answer: null, answeredAt: null, audience: "plane-requester", planeDelivery: { state: "posted" }, createdAt: now };
  const leadWork = { reviews: [], unfinished: new Set<string>() };
  expect(botNavStatuses(tasks, sessions, [], [postedDecision], leadWork, [posted], tickets).get("b-1")).toBe("waiting");
  const failedDecision: DecisionRequest = { ...postedDecision, planeDelivery: { state: "failed", error: "网络断开" } };
  expect(botNavStatuses(tasks, sessions, [], [failedDecision], leadWork, [job("1", "awaiting-user", { rootTaskId: "t-root" })], botNavTickets([job("1", "awaiting-user", { rootTaskId: "t-root" })])).get("b-1")).toBe("help");
});

it("aggregates multiple concurrent chat and ticket states per Bot and caps ring segments at 6", () => {
  const now = "2026-12-15T00:00:00.000Z";
  const tasks: Task[] = [
    { id: "home", title: "Bot", description: "", workspaceId: "ws", topicId: null, column: "todo", createdAt: now, updatedAt: now, archivedAt: null, botId: "b-1" },
  ];
  const sessions: Session[] = [
    { id: "s-1", taskId: "home", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "", status: "running", writer: "workbench", runtimeRef: "r1", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
    { id: "s-2", taskId: "home", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "", status: "awaiting-answer", writer: "workbench", runtimeRef: "r2", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
  ];
  const jobs = [job("1", "review"), job("2", "executing")];
  const leadWork = { reviews: [], unfinished: new Set<string>() };
  const details = botNavStatusDetails(tasks, sessions, [], [], leadWork, jobs, botNavTickets(jobs));
  const botDetail = details.get("b-1")!;
  expect(botDetail.primary).toBe("help");
  expect(botDetail.total).toBe(4);
  expect(botDetail.entries).toEqual([
    { status: "help", count: 1 },
    { status: "review", count: 1 },
    { status: "working", count: 2 },
  ]);
  expect(botDetail.segments).toEqual(["help", "review", "working", "working"]);

  const manyJobs = [job("1", "awaiting-user"), job("2", "review"), job("3", "executing"), job("4", "executing"), job("5", "executing"), job("6", "executing"), job("7", "queued")];
  const capped = botNavStatusDetails(tasks, [], [], [], leadWork, manyJobs, botNavTickets(manyJobs)).get("b-1")!;
  expect(capped.total).toBe(7);
  expect(capped.segments).toHaveLength(6);
  expect(new Set(capped.segments)).toEqual(new Set(["help", "review", "working", "queued"]));
});

it("marks unseen finished non-home Bot chats as review and failed ones as help", () => {
  const now = "2026-12-16T00:00:00.000Z";
  const tasks: Task[] = [
    { id: "home", title: "Bot", description: "", workspaceId: "ws", topicId: null, column: "doing", createdAt: now, updatedAt: now, archivedAt: null, botId: "b-1" },
  ];
  const sessions: Session[] = [
    { id: "s-home", taskId: "home", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "主聊天", status: "idle", writer: "workbench", runtimeRef: "r1", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
    { id: "s-extra", taskId: "home", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "额外聊天", status: "completed", writer: "workbench", runtimeRef: "r2", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
    { id: "s-err", taskId: "home", topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", workspaceId: "ws", title: "出错聊天", status: "error", writer: "workbench", runtimeRef: "r3", options: {}, createdAt: now, updatedAt: now, archivedAt: null },
  ];
  const leadWork = { reviews: [], unfinished: new Set<string>() };
  const reviewOnly = botNavStatusDetails(tasks, sessions, [], [], leadWork, [], new Map(), 6, new Set(["s-extra"])).get("b-1")!;
  expect(reviewOnly.primary).toBe("review");
  expect(reviewOnly.entries).toEqual([{ status: "review", count: 1 }]);
  expect(reviewOnly.segments).toEqual(["review"]);

  const mixed = botNavStatusDetails(tasks, sessions, [], [], leadWork, [], new Map(), 6, new Set(["s-extra", "s-err"])).get("b-1")!;
  expect(mixed.primary).toBe("help");
  expect(mixed.entries).toEqual([{ status: "help", count: 1 }, { status: "review", count: 1 }]);

  expect(botNavStatusDetails(tasks, sessions, [], [], leadWork, [], new Map(), 6, new Set()).get("b-1")).toBeUndefined();
});
