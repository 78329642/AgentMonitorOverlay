import { expect, it, vi } from "vitest";
import type { Bookmark, Session, SessionItem, Task } from "@amo-studio/protocol";
import { taskInfoSurface, taskSurface } from "../board/botMaterials.js";
import { openBotAction, readSurface, type BotMaterial } from "../bots/botSurface.js";
import { bookmarkList, reviewList, sessionChangesSurface } from "./botTargets.js";

const task = { id: "task-a", title: "image.png", column: "done", description: "任务说明", workspaceId: "ws", topicId: null } as Task;
function pick(props: ReturnType<typeof taskInfoSurface>) {
  const element = {} as Element;
  const remove = "ref" in props && typeof props.ref === "function" && props.ref(element);
  const item = readSurface(element, element);
  if (remove) remove();
  return item;
}

it("task controls quote their own state and never offer a direct write or join", () => {
  const button = pick(taskInfoSurface(task, "归档前检查", "尚未归档"));
  expect(button?.text).toContain("尚未归档");
  expect(button?.text).not.toContain("任务说明");
  expect(button?.taskId).toBeUndefined();
  expect(button?.onDrop).toBeUndefined();
  expect(pick(taskSurface(task))?.taskId).toBe(task.id);
  for (const change of [{ botId: "b" }, { archivedAt: "today" }, { remote: true }]) {
    expect(pick(taskInfoSurface({ ...task, ...change } as Task, "归档前检查", ""))).toBeUndefined();
  }
});

it("uses recorded changes from the selected session only", () => {
  const edit = (sessionId: string): SessionItem => ({
    sessionId, type: "tool", id: sessionId, seq: 1, createdAt: "2026-12-17T00:00:00Z",
    name: "edit", kind: "edit", status: "completed", summary: "",
    files: [{ path: sessionId + ".txt", change: "add", diff: "+内容", added: 1, removed: 0 }],
  });
  const session = { id: "active" } as Session;
  const changes = pick(sessionChangesSurface(task, session, [edit("stale"), edit("active")]));
  expect(changes?.text).toContain("active.txt");
  expect(changes?.text).not.toContain("stale");
  expect(pick(sessionChangesSurface(task, session, [edit("stale")]))?.kind).toBe("session");
});

it("scopes bookmark locations, never includes private quotes or notes, and distinguishes untracked files", () => {
  const base = { topicId: null, workspaceId: "ws", exists: true, order: 0, note: "private", createdAt: "2026-12-17", updatedAt: "2026-12-17" };
  const file = { ...base, kind: "file" as const, folder: false, startLine: null, endLine: null };
  const chat = { ...base, kind: "chat" as const, itemId: "reply", quote: "private", start: 0, end: 7, prefix: "", suffix: "", sessionTitle: "test" };
  const bookmarks: Bookmark[] = [
    { ...file, id: "1", path: "one.ts", startLine: 8, endLine: 8 },
    { ...file, id: "2", path: "other.ts", workspaceId: "another" },
    { ...chat, id: "3", taskId: task.id, sessionId: "session" },
    { ...chat, id: "4", taskId: "another", sessionId: "other" },
    { ...file, id: "5", topicId: "topic", path: "topic.md" },
  ];
  const current = bookmarkList(task, bookmarks);
  expect(current).toContain("one.ts:8");
  expect(current).toContain("reply");
  expect(current).not.toMatch(/private|other|topic\.md/);
  expect(bookmarkList({ ...task, topicId: "topic" }, bookmarks)).toContain("topic.md");
  expect(reviewList({
    status: { repo: true, branch: "dev", head: null, upstream: null, base: null, mergeBase: null }, range: "working", truncated: false,
    files: [{ path: "one.ts", status: "added", untracked: true, additions: 1, deletions: 0, binary: false }],
  })).toContain("未跟踪 · one.ts · +1 −0");
});

it("loads details on drop only and discards a late result after a newer preview", async () => {
  const dispatch = vi.fn();
  vi.stubGlobal("window", { dispatchEvent: dispatch });
  try {
    let finish!: (text: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const load = vi.fn(() => pending);
    const item = pick(taskInfoSurface(task, "书签", "范围", "位置", load))!;
    expect(load).not.toHaveBeenCalled();
    const open = (value: BotMaterial) => openBotAction({ ids: ["bot"], number: "05", items: [value] });
    open(item);
    expect(load).toHaveBeenCalledOnce();
    open({ ...item, loadText: undefined, text: "较新的内容" });
    finish("过期结果");
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch.mock.calls[0]![0].detail.items[0].text).toBe("较新的内容");
    open(item);
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
    expect(dispatch.mock.calls[1]![0].detail.items[0].text).toContain("过期结果");
  } finally { vi.unstubAllGlobals(); }
});
