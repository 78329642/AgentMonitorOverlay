import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resourceSpans } from "../attach/inlineResources.js";
import { draftRoutingPicks, noLocalOutcomeDraft, readComposerDraft, writeSessionDraft } from "../task/sessionDraft.js";
import { appendOutcomeDraft, clearPendingOutcomeDraft, listenOutcomeDraft, movePendingOutcomeDraft, pendingOutcomeDraft } from "./outcomeDraft.js";
import { beginOutcomeSend, connectOutcomeDrafts, hasOutcomePins } from "./outcomeDraftPins.js";

const link = { url: "http://local.test", token: "test" };
const snapshot = (id: string, sessionId?: string) => ({ workspaceId: "project", taskId: "task", sessionId,
  text: "【引用成果】界面\n来源任务 source / snapshot/version",
  pin: { id, sourceTaskId: "source", versionId: "version", targetTaskId: "task" } });
let disconnect: (() => void) | undefined;
function connect() {
  const requests: { id: string; sent: boolean }[] = [];
  vi.stubGlobal("fetch", async (_url: string, req: RequestInit) => {
    requests.push(JSON.parse(String(req.body)));
    return Response.json({ ok: true });
  });
  disconnect = connectOutcomeDrafts(link);
  return requests;
}

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => { disconnect?.(); disconnect = undefined; vi.unstubAllGlobals(); });

const source = { workspaceId: "project", taskId: "task", text: "【引用成果】项目说明", file: "E:/project/guide.md" };

it("appends to the selected session without removing existing text, routing or goal settings", () => {
  writeSessionDraft("session", "@原派工组 继续", Date.now(), true, "1000", new Map([["原派工组", { kind: "routing", id: "route" }]]));
  appendOutcomeDraft({ ...source, sessionId: "session" });
  appendOutcomeDraft({ ...source, sessionId: "session" });
  const draft = readComposerDraft("session");
  expect(draft).toMatchObject({ goal: true, goalBudget: "1000" });
  expect(draft.text).toContain("@原派工组 继续\n\n【引用成果】项目说明");
  expect(resourceSpans(draft.text).map(r => r.resource)).toEqual([{ kind: "file", ref: { path: source.file } }]);
  expect(draftRoutingPicks("session").get("原派工组")).toEqual({ kind: "routing", id: "route" });
});

it("keeps an unopened task draft by project and merges it when its session is created", () => {
  appendOutcomeDraft(source);
  expect(pendingOutcomeDraft("other-project", source.taskId)).toBe("");
  expect(pendingOutcomeDraft(source.workspaceId, source.taskId)).toContain(source.text);
  writeSessionDraft("session", "原待办草稿");
  movePendingOutcomeDraft(source.workspaceId, source.taskId, "session");
  expect(readComposerDraft("session").text).toContain("原待办草稿\n\n" + source.text);
  expect(pendingOutcomeDraft(source.workspaceId, source.taskId)).toBe("");
});

it("uses the mounted composer buffer when the user has keystrokes waiting to be saved", () => {
  let draft = "还没保存的输入";
  const off = listenOutcomeDraft("session", update => { draft = update(draft); });
  appendOutcomeDraft({ ...source, sessionId: "session" });
  off();
  expect(draft).toContain("还没保存的输入\n\n" + source.text);
  expect(readComposerDraft("session").text).toBe("");
});

it("releases an insertion erased before the active editor's first debounced save", async () => {
  const requests = connect();
  let value = "";
  const off = listenOutcomeDraft("one", append => { value = append(value); });
  appendOutcomeDraft(snapshot("fast", "one"));
  off();
  expect(value).toContain("snapshot/version");
  expect(readComposerDraft("one").text).toBe("");
  writeSessionDraft("one", "");
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(requests).toEqual([{ ...snapshot("fast").pin, sent: false }]);
});

it("only releases the removed reference, including after reconnect", async () => {
  appendOutcomeDraft(snapshot("first", "one"));
  appendOutcomeDraft(snapshot("second", "two"));
  writeSessionDraft("one", "剩下的文字");
  expect(noLocalOutcomeDraft("version")).toBe(false);
  const requests = connect();
  expect(requests).toEqual([{ ...snapshot("first").pin, sent: false }]);
  writeSessionDraft("two", "");
  expect(noLocalOutcomeDraft("version")).toBe(true);
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(requests).toHaveLength(2);
});

it("keeps image-only references and moves pending pins before deleting the previous draft", async () => {
  const requests = connect();
  appendOutcomeDraft({ ...snapshot("image"), image: "att-picture" });
  movePendingOutcomeDraft("project", "task", "opened");
  const image = resourceSpans(readComposerDraft("opened").text)[0]!.token;
  writeSessionDraft("opened", image);
  expect(noLocalOutcomeDraft("version", "att-picture")).toBe(false);
  expect(requests).toEqual([]);
  writeSessionDraft("opened", "只保留一段文字");
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(requests).toEqual([{ ...snapshot("image").pin, sent: false }]);
});

it("allows a pending task draft to be discarded without ever starting a session", async () => {
  const requests = connect();
  appendOutcomeDraft(snapshot("pending"));
  expect(clearPendingOutcomeDraft("project", "task")).toBe(true);
  expect(pendingOutcomeDraft("project", "task")).toBe("");
  expect(requests).toEqual([{ ...snapshot("pending").pin, sent: false }]);
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
});

it("does not release a pending reference when creating its session at the draft limit", async () => {
  const requests = connect();
  appendOutcomeDraft(snapshot("moving"));
  writeSessionDraft("outcome-task/project/task", snapshot("moving").text, 1);
  for (let i = 0; i < 49; i++) writeSessionDraft("other-" + i, "未发送", i + 2);
  movePendingOutcomeDraft("project", "task", "opened");
  expect(readComposerDraft("opened").text).toContain("snapshot/version");
  expect(requests).toEqual([]);
  writeSessionDraft("opened", "");
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(requests).toEqual([{ ...snapshot("moving").pin, sent: false }]);
});

it("distinguishes optimistic clearing from discard and protects the next draft while a send is pending", async () => {
  const requests = connect();
  const first = snapshot("send", "one");
  appendOutcomeDraft(first);
  const failed = beginOutcomeSend("one", first.text);
  writeSessionDraft("one", "");
  expect(requests).toEqual([]);
  failed(false);
  writeSessionDraft("one", first.text);
  const sent = beginOutcomeSend("one", first.text);
  writeSessionDraft("one", "");
  appendOutcomeDraft(snapshot("new", "one"));
  sent(true);
  expect(requests).toEqual([{ ...first.pin, sent: true }]);
  writeSessionDraft("one", "");
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(requests[1]).toEqual({ ...snapshot("new").pin, sent: false });
});

it("releases an evicted draft and retries an interrupted confirmation without sending the draft body", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("已断开"));
  vi.stubGlobal("fetch", send);
  disconnect = connectOutcomeDrafts(link);
  appendOutcomeDraft(snapshot("evict", "old"));
  for (let i = 0; i < 50; i++) writeSessionDraft("d" + i, "其他内容", Date.now() + i + 1);
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(hasOutcomePins()).toBe(true);
  disconnect();
  await new Promise(resolve => setTimeout(resolve, 0));
  const replay = connect();
  await vi.waitFor(() => expect(hasOutcomePins()).toBe(false));
  expect(replay).toEqual([{ ...snapshot("evict").pin, sent: false }]);
});
