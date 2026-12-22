import { expect, it, vi } from "vitest";
import type { Session, SessionItem, SessionRuntime, Task, TurnState } from "@amo-studio/protocol";
import { call } from "../host/client.js";
import { activityIndex, changedTurn, latestReply, newAttention, readLatestReply, relation, sessionReference, storedWatches, trailPoints } from "./watchActivity.js";

vi.mock("../host/client.js", () => ({ call: vi.fn() }));

const card = (id: string, fields: Partial<Task> = {}): Task => ({ id, title: id, workspaceId: "project", topicId: "topic", column: "todo", createdAt: "1", updatedAt: "1", archivedAt: null, ...fields });
const session = (id: string, fields: Partial<Session> = {}) => ({ id, taskId: "one", runtime: "codex", status: "idle", updatedAt: "1", ...fields }) as Session;

it("stores unique watch references only and tolerates invalid settings", () => {
  const keep = { kind: "topic", id: "t", botId: "b" };
  expect(storedWatches([null, { ...keep, id: "" }, { ...keep, kind: "fake" }, keep, { ...keep, text: "private" }])).toEqual([keep]);
  expect(storedWatches("garbage")).toEqual([]);
});

it("reports local additions and newly waiting cards once and never indexes a remote, archived or bot task as a topic card", () => {
  const tasks = [card("one"), card("two"), card("remote", { remote: {} as Task["remote"] }), card("archived", { archivedAt: "1" }), card("bot", { botId: "other" })];
  const before = activityIndex(tasks, [session("s")]).topics.get("topic")!;
  expect(before.map(row => row.task.id)).toEqual(["one", "two"]);
  const index = activityIndex([...tasks, card("new")], [session("s", { status: "awaiting-answer", updatedAt: "3" }), session("gone", { archivedAt: "1" }), session("remote", { taskId: "remote" })]);
  const now = index.topics.get("topic")!;
  expect(now[0]).toMatchObject({ label: "等你回答", updatedAt: "3", waiting: true });
  expect([...index.byId.keys()]).toEqual(["s"]);
  expect(newAttention(before, now).map(row => row.reason)).toEqual(["等你回答", "新增任务"]);
  expect(newAttention(now, now)).toEqual([]);
  expect(newAttention(now, before)).toEqual([]);
});

it("distinguishes roster, actual participation in this project and the card holder", () => {
  const t = card("one", { capabilityBots: [{ id: "b", name: "B" }], botParticipation: [{ id: "b", name: "B", workspaceId: "previous", sessionId: "s" }] });
  expect(relation(t, "c")).toBe("");
  expect(relation(t, "b")).toBe("协作");
  t.botParticipation![0]!.workspaceId = t.workspaceId;
  expect(relation(t, "b")).toBe("协作");
  t.capabilityBots = [];
  expect(relation(t, "b")).toBe("曾协作");
  t.holderBot = { id: "b", name: "B", profileId: "c" };
  expect(relation(t, "b")).toBe("负责");
});

it("recognizes a new turn ending even if status stays idle and ignores title or running changes", () => {
  const chat = session("s");
  expect(changedTurn(chat, { ...chat, title: "new", updatedAt: "2" })).toBe(false);
  expect(changedTurn(chat, { ...chat, status: "running" })).toBe(false);
  expect(changedTurn(chat, { ...chat, endedAt: "2" })).toBe(true);
  expect(changedTurn(chat, { ...chat, status: "awaiting-approval" })).toBe(true);
});

it("marks only the six most recently updated visible cards, oldest first", () => {
  const cards = Array.from({ length: 9 }, (_, i) => card(String(i)));
  const rows = activityIndex(cards, []).topics.get("topic")!;
  const layout = new Map(cards.slice(1).map((task, i) => [task.id, { x: i, y: 67, w: 240, h: 120 }]));
  const points = trailPoints(rows, layout);
  expect(points.map(point => point.id)).toEqual(["6", "5", "4", "3", "2", "1"]);
  expect(points.at(-1)).toMatchObject({ x: 20, y: 50 });
  expect(trailPoints(rows, new Map())).toEqual([]);
});

let seq = 0;
const base = (turnId?: string, runtime: SessionRuntime = "codex") => ({
  id: String(++seq), sessionId: "s", seq, createdAt: "1", ...(turnId ? { raw: { runtime, method: "text", turnId } } : {}),
});
const turn = (turnId: string, state: TurnState = "completed"): SessionItem => ({ ...base(), type: "turn", turnId, state, startedAt: "1" });
const agent = (turnId: string | undefined, markdown: string, runtime?: SessionRuntime): SessionItem => ({ ...base(turnId, runtime), type: "agent", markdown, streaming: false });

it("scopes session references to visible completed exchanges without signed links, internal steps or unsent messages", () => {
  const rows: SessionItem[] = [
    turn("1"), agent("1", "older"), turn("2"), agent("2", "second"), turn("3"), agent("3", "third"),
    turn("4"), { ...base(), type: "user", text: "visible https://example.org/a?secret=1" },
    { ...base("4"), type: "user", text: "draft", delivery: "unsent" },
    { ...base("4"), type: "reasoning", text: "private", streaming: false }, agent("4", "final\nmore"),
    turn("5", "running"), agent("5", "progress"),
  ];
  expect(sessionReference(rows, "仅会话信息")).toBe("");
  expect(sessionReference(rows, "最近一条回复")).toBe("最近一条回复\nfinal\nmore");
  const three = sessionReference(rows, "最近 3 轮对话");
  expect(three).toMatch(/second[\s\S]*third[\s\S]*visible https:\/\/example.org\/a[\s\S]*final/);
  expect(three).not.toMatch(/older|secret|draft|private|progress/);
  expect(sessionReference(rows, "会话摘要")).toContain("• older\n\n• second\n\n• third\n\n• final");
  expect(sessionReference(rows, "会话摘要")).not.toMatch(/more|visible/);
});

it.each(["codex", "claude", "dsh", "deepseek", "pi", "antigravity"] as const)("selects the last completed %s answer, ignoring notices and drafts", runtime => {
  expect(latestReply([
    turn("one"), agent("one", "older", runtime), turn("two"), agent("two", "progress", runtime),
    { ...base("two", runtime), type: "reasoning", text: "private", streaming: false }, agent("two", "answer", runtime),
    { ...base("two", runtime), type: "notice", message: "notice", level: "info" }, { ...base(), type: "user", text: "draft" },
  ])).toBe("answer");
});

it.each(["failed", "interrupted", "running"] as const)("ignores non-streaming output of a %s turn and can use a previous answer", state => {
  const partial = [turn("two", state), agent("two", "progress", "dsh")];
  expect(latestReply(partial)).toBeUndefined();
  expect(latestReply([turn("one"), agent("one", "done"), ...partial])).toBe("done");
});

it("requires matching turn metadata and never promotes progress, plans or tool input to an answer", () => {
  expect(latestReply([agent("missing", "partial")])).toBeUndefined();
  expect(latestReply([turn("one"), agent("other", "mismatch")])).toBeUndefined();
  expect(latestReply([turn("one"), agent(undefined, "unknown")])).toBeUndefined();
  const progress = [turn("one"), agent("one", "checking")];
  expect(latestReply([...progress, { ...base("one"), type: "agent", markdown: "partial", streaming: true }])).toBeUndefined();
  expect(latestReply([...progress, agent("one", "```amo-plan\n→ 检查记录\n```")])).toBeUndefined();
  expect(latestReply([...progress, { ...base("one"), type: "tool", name: "SubagentHandback", status: "completed", summary: "report", input: JSON.stringify({ message: "tool data" }) }])).toBeUndefined();
  expect(latestReply([...progress, { ...base(), type: "user", text: "steer" }, { ...base("one"), type: "tool", name: "shell", status: "completed", summary: "read" }])).toBeUndefined();
});

const link = { url: "http://localhost", token: "test" };
it("re-reads a longer turn as one snapshot when the tail omits its metadata", async () => {
  const read = vi.mocked(call).mockReset();
  const tail = Array.from({ length: 80 }, () => agent("long", "progress", "dsh"));
  read.mockResolvedValueOnce(tail).mockResolvedValueOnce([turn("long"), ...tail, agent("long", "final", "dsh")]);
  expect(await readLatestReply(link, "s")).toBe("final");
  expect(read.mock.calls.map(args => args[4])).toEqual([{ tail: "80" }, { tail: "1000" }]);
});

it("stops on a short history and never guesses from an unverified tail even at the read limit", async () => {
  const read = vi.mocked(call).mockReset();
  read.mockResolvedValueOnce([agent("missing", "unconfirmed")]);
  expect(await readLatestReply(link, "s")).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  const rows = Array.from({ length: 1000 }, () => agent("long", "progress"));
  read.mockReset().mockResolvedValueOnce(rows.slice(-80)).mockResolvedValueOnce(rows);
  expect(await readLatestReply(link, "s")).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});
