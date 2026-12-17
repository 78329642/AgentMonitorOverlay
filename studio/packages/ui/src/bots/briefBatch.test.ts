import { describe, expect, it } from "vitest";
import type { Session, StudioBot, Task, TaskWorkflowSummaryPage } from "@amo-studio/protocol";
import { briefRecipients, joinCards, joinPairs, reviewBranches, submittedMembers } from "./briefContent.js";

const mint = { id: "mint", name: "薄荷", enabled: true } as StudioBot;
const plum = { id: "plum", name: "小紫", enabled: true } as StudioBot;
const member = { id: mint.id, name: mint.name, workspaceId: "p", sessionId: "s" };
const lead = { id: "lead", lead: true, workspaceId: "p", topicId: "topic" } as Task;
const mid = { ...lead, id: "mid", managerTaskId: lead.id };
const worker = { ...mid, id: "worker", lead: false, managerTaskId: mid.id };
const material = (task: Task) => ({ kind: "task" as const, taskId: task.id, text: "", title: task.id, hint: "" });
const preview = (tasks: Task[], selected: Task[], skipped: string[] = []) =>
  joinPairs(joinCards(selected.map(material), tasks), [mint.id, plum.id], [mint, plum], [], [], skipped);

describe("16 management chain preflight", () => {
  it("marks both sides regardless of order, permits siblings and resolves choices per member", () => {
    const sibling = { ...worker, id: "sibling" };
    const all = [lead, mid, worker, sibling];
    for (const ordered of [[lead, worker, sibling], [sibling, worker, lead]]) {
      expect(preview(all, ordered).every(row => row.conflict)).toBe(true);
      const chosen = preview(all, ordered, ["lead/mint", "worker/plum", "sibling/plum"]);
      expect(chosen.some(row => row.conflict)).toBe(false);
      expect(chosen.filter(row => row.selected).map(row => row.key).sort()).toEqual(["lead/plum", "sibling/mint", "worker/mint"]);
    }
  });

  it("checks existing holders, rosters and actual contributions through intermediate leads and across projects", () => {
    for (const patch of [{ holderBot: member }, { capabilityBots: [member] }, { botParticipation: [member] }]) {
      const child = preview([{ ...lead, ...patch } as Task, mid, { ...worker, workspaceId: "other" }], [worker]);
      expect(child.map(row => row.reason)).toEqual(["已参与上级任务", ""]);
      const parent = preview([{ ...lead, workspaceId: "other" }, mid, { ...worker, ...patch } as Task], [lead]);
      expect(parent.map(row => row.reason)).toEqual(["已参与下级任务", ""]);
    }
    const appointed = { ...lead, botLead: { kind: "appointed", term: { botId: mint.id } } } as Task;
    expect(preview([appointed, mid, worker], [worker])[0]?.reason).toBe("已参与上级任务");
    const moved = { ...worker, botParticipation: [{ ...member, workspaceId: "previous" }] };
    expect(preview([lead, mid, moved], [lead])[0]?.selected).toBe(true);
    expect(preview([lead, mid, { ...worker, archivedAt: "then", capabilityBots: [member] }], [lead])[0]?.selected).toBe(true);
  });

  it("uses the latest submitted roster, paging each relevant branch once and leaving older credits alone", async () => {
    const filed = { ...worker, botParticipation: [{ ...member, resultId: "older" }] };
    const cards = joinCards([material(lead), material(mid)], [lead, mid, filed]);
    const branches = reviewBranches(cards);
    expect([...branches]).toEqual([[mid.id, lead.id]]);
    const calls: unknown[] = [];
    const submitted = await submittedMembers(branches, async (root, parent, cursor) => {
      calls.push([root, parent, cursor]);
      return { tasks: [{ taskId: cursor ? worker.id : "another", latestResult: { state: cursor ? "submitted" : "accepted", participatingBots: [cursor ? plum : mint] } }],
        nextCursor: cursor ? null : "next" } as unknown as TaskWorkflowSummaryPage;
    });
    expect(calls).toEqual([[lead.id, mid.id, undefined], [lead.id, mid.id, "next"]]);
    expect([...submitted.keys()]).toEqual([worker.id]);
    const rows = joinPairs(cards, [mint.id, plum.id], [mint, plum], [], [], [], submitted);
    expect(rows.map(row => row.reason)).toEqual(["", "已参与下级任务", "", "已参与下级任务"]);
  });
});

describe("21 partial delivery", () => {
  const ids = [mint.id, plum.id];
  const delivered = { [mint.id]: { id: "received" } as Session };
  it("retries only the failed bot after a delivered member pauses, closes reception or disappears", () => {
    for (const bots of [[{ ...mint, enabled: false }, plum], [{ ...mint, preferences: { receiveMessages: false } } as StudioBot, plum], [plum]]) {
      expect(briefRecipients(ids, bots, delivered)).toMatchObject({ ready: [plum], remaining: 1, blocked: false });
    }
  });
  it("never treats a missing or unavailable unsent member as a receipt", () => {
    expect(briefRecipients(ids, [mint], {})).toMatchObject({ remaining: 2, blocked: true });
    expect(briefRecipients(ids, [], delivered)).toMatchObject({ remaining: 1, blocked: true });
    expect(briefRecipients(ids, [{ ...plum, enabled: false }], delivered)).toMatchObject({ remaining: 1, blocked: true });
  });
});
