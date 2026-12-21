import { describe, expect, it } from "vitest";
import { deliveryGaps, gapSummary } from "./DeliveryGaps.js";
import type { SharedContextView, Task, TaskResult, TaskWorkflow } from "@amo-studio/protocol";
import { deriveRootDelivery, describeContextMismatch, rootResultStatusBadge } from "./RootDeliveryReview.js";

const now = "2026-12-08T12:00:00.000Z";
const makeTask = (overrides: Partial<Task>): Task => ({
  id: "task-1",
  title: "先来10关策划与波次数值",
  workspaceId: "ws-1",
  topicId: "topic-1",
  column: "review",
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});

const makeResult = (overrides: Partial<TaskResult>): TaskResult => ({
  id: "res-1",
  taskId: "root",
  sessionId: "sess-1",
  managerTaskId: null,
  summary: "已完成前 10 关配置",
  verification: "校验通过",
  state: "submitted",
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe("deriveRootDelivery", () => {
  it("shows only current checks across levels and keeps missing or stale evidence visible", () => {
    const root = makeTask({ id: "root", lead: true });
    const mid = makeTask({ id: "mid", lead: true, managerTaskId: "root" });
    const leaf = makeTask({ id: "leaf", managerTaskId: "mid" });
    const workflow: TaskWorkflow = { rootTaskId:"root", decisions:[], deliveryIssues:[], results:[
      makeResult({ acceptanceChecks: [{ status: "needs-human", criterion: "真机", detail: "打开首页" }] }),
      makeResult({ taskId: "mid", managerTaskId:"root", id:"m" }),
      makeResult({ taskId: "leaf", managerTaskId:"mid", id:"old", acceptanceChecks:[{status:"failed",criterion:"旧",detail:"旧版"}] }),
      makeResult({ taskId: "leaf", managerTaskId:"mid", id:"new", acceptanceChecks:[{status:"unverified",criterion:"窄屏",detail:"待测"}] }),
    ] };
    const gaps = () => deliveryGaps({ ...deriveRootDelivery(root, [root,mid,leaf], workflow), workflow });
    expect(gapSummary(gaps())).toBe("1 项需人工复核 · 1 项未记录 · 1 项未验证");
    expect(gaps().at(-1)).toMatchObject({taskId:"leaf",detail:"窄屏 · 待测"});
    workflow.staleResultIds = ["new"];
    expect(gaps().at(-1)?.label).toBe("需重新核对");
  });
  it("drops pending prompts immediately when a standalone task opts out, even with stale workflow data", () => {
    const task = makeTask({ id: "root", commissionedWork: true });
    const workflow = { rootTaskId: null, results: [makeResult({})], decisions: [], deliveryIssues: [] };
    expect(deriveRootDelivery(task, [task], workflow).pendingReview?.id).toBe("res-1");
    const disabled = { ...task, commissionedReviewDisabled: true as const };
    expect(deriveRootDelivery(disabled, [disabled], workflow)).toMatchObject({ root: null, pendingReview: null });
    expect(rootResultStatusBadge(makeResult({ state: "returned", withdrawn: true }))).toEqual({ tone: "idle", text: "已撤回" });
  });

  it("ignores legacy pending deliveries on ordinary tasks with bot participation", () => {
    const task = makeTask({ id: "root", botParticipation: [{ id: "bot", name: "协作", workspaceId: "ws-1", sessionId: "s" }] });
    const workflow = { rootTaskId: task.id, results: [makeResult({})], decisions: [], deliveryIssues: [] };
    expect(deriveRootDelivery(task, [task], workflow)).toMatchObject({ root: null, pendingReview: null });
  });

  it("identifies pending root delivery, version count, and child latest results on root lead", () => {
    const root = makeTask({ id: "root", lead: true, leadMode: "local" });
    const worker = makeTask({ id: "worker", title: "第7-10关波次数值", managerTaskId: "root", column: "done" });
    const wf: TaskWorkflow = {
      rootTaskId: "root",
      results: [
        makeResult({ id: "r-worker", taskId: "worker", managerTaskId: "root", state: "accepted", reviewedBy: "manager" }),
        makeResult({ id: "r-v1", taskId: "root", managerTaskId: null, state: "returned", reviewedBy: "user", review: "第7关偏密" }),
        makeResult({ id: "r-v2", taskId: "root", managerTaskId: null, state: "submitted", summary: "第7关已降速 20%" }),
      ],
      decisions: [],
      deliveryIssues: [],
    };
    const summary = deriveRootDelivery(root, [root, worker], wf);
    expect(summary.isRoot).toBe(true);
    expect(summary.version).toBe(2);
    expect(summary.pendingReview?.id).toBe("r-v2");
    expect(summary.childLatest).toEqual([{ task: worker, result: wf.results[0] }]);
  });

  it("exposes root pending delivery on subordinate worker task so it can link back", () => {
    const root = makeTask({ id: "root", lead: true, leadMode: "local" });
    const worker = makeTask({ id: "worker", title: "第7-10关波次数值", managerTaskId: "root", column: "done" });
    const wf: TaskWorkflow = {
      rootTaskId: "root",
      results: [makeResult({ id: "r-v1", taskId: "root", managerTaskId: null, state: "submitted" })],
      decisions: [],
      deliveryIssues: [],
    };
    const summary = deriveRootDelivery(worker, [root, worker], wf);
    expect(summary.isRoot).toBe(false);
    expect(summary.root?.id).toBe("root");
    expect(summary.version).toBe(1);
    expect(summary.pendingReview?.id).toBe("r-v1");
    expect(summary.childLatest).toEqual([]);
  });

  it("labels manual and refiled reports separately from a user return", () => {
    const accepted = { state: "accepted" as const, review: "通过", reviewedAt: "2026-12-15T03:35:09Z" };
    const previous = makeResult({ state: "returned", review: "交付后任务重新开始，须重新提交验证和验收。", userReview: accepted, managerTaskId: null });
    expect(rootResultStatusBadge(previous).text).toBe("重开前的交付");
    expect(rootResultStatusBadge({ ...previous, state: "manual" }).text).toBe("用户手动完成");
  });

  it("clears pendingReview once accepted or returned", () => {
    const root = makeTask({ id: "root", lead: true, leadMode: "local" });
    const accepted = deriveRootDelivery(root, [root], {
      rootTaskId: "root",
      results: [makeResult({ state: "accepted", reviewedBy: "user" })],
      decisions: [],
      deliveryIssues: [],
    });
    expect(accepted.pendingReview).toBeNull();
    expect(rootResultStatusBadge(accepted.latestRootResult)).toEqual({ tone: "accepted", text: "用户已验收" });

    const returned = deriveRootDelivery(root, [root], {
      rootTaskId: "root",
      results: [makeResult({ state: "returned", reviewedBy: "user" })],
      decisions: [],
      deliveryIssues: [],
    });
    expect(returned.pendingReview).toBeNull();
    expect(rootResultStatusBadge(returned.latestRootResult)).toEqual({ tone: "returned", text: "已退回修改" });
  });

  it("reports shared context mismatch consistently with TaskWorkflow", () => {
    const result = makeResult({ contextBasis: { contextId: "ctx-1", version: 1 } });
    const matchingView = { binding: { contextId: "ctx-1", version: 1 }, validBinding: true } as unknown as SharedContextView;
    const outdatedView = { binding: { contextId: "ctx-1", version: 2 }, validBinding: true } as unknown as SharedContextView;
    expect(describeContextMismatch(result, matchingView)).toBe("");
    expect(describeContextMismatch(result, outdatedView)).toContain("不同");
  });
});
