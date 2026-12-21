import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { Session, Task, TaskResult } from "@amo-studio/protocol";
import { removeTempDir } from "@amo-studio/testkit";
import { FakeServers } from "../../runtime/codex/fake-servers.test-support.js";
import { CodexRuntime } from "../../runtime/codex/codex-runtime.js";
import { HostService } from "../../service.js";
import { Store } from "../../store/store.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "amo-outcome-library-"));
  const store = new Store(join(root, "studio.db"));
  const servers = new FakeServers([]);
  const host = new HostService(store, new CodexRuntime({ store, servers, profiles: [] }), [], { commonDir: join(root, "common") });
  cleanup.push(async () => { host.duty.stop(); await servers.close(); store.close(); await removeTempDir(root); });
  const project = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    return host.projects.addWorkspace({ path, name });
  };
  const first = project("project-a");
  const second = project("project-b");
  const topic = store.createTopic({ title: "跨项目专题" });
  const task = (workspaceId: string, title: string) => store.createTask({ workspaceId, title, topicId: topic.id, column: "doing" });
  const source = task(first.id, "界面设计");
  const target = task(first.id, "实现");
  const other = task(second.id, "另一个项目");
  const attach = (task: Task, extra: Partial<Session> = {}) => store.createSession({
    taskId: task.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "test", workspaceId: task.workspaceId,
    title: task.title, status: "idle", writer: "workbench", runtimeRef: null, ...extra,
  });
  const sourceSession = attach(source);
  const targetSession = attach(target);
  const otherSession = attach(other);
  const query = { workspaceId: first.id, taskId: source.id };
  return { host, api: host.outcomeLibrary, store, first, second, source, target, other, sourceSession, targetSession, otherSession, query };
}

it("reads actual project output, historical delivery and recorded edits while excluding outside files and attachments", () => {
  const { host, api, store, first, second, source, other, sourceSession, otherSession, query } = fixture();
  const at = source.createdAt;
  writeFileSync(join(first.path, "mock.html"), "<h1>定稿</h1>");
  writeFileSync(join(first.path, "usage.md"), "使用说明");
  writeFileSync(join(first.path, "unreported.md"), "没有链接的文件");
  writeFileSync(join(second.path, "private.md"), "不要跨项目");
  store.appendItem({ id: "source-reply", type: "agent", sessionId: sourceSession.id, createdAt: at, streaming: false,
    markdown: "[使用说明](usage.md) [外部私密文件](<" + join(second.path, "private.md") + ">) ![外部附件](https://files.example/private.png) " +
      "[私密下载](https://files.example/download?token=secret) [参考链接](https://example.com/guide)" });
  store.appendItem({ id: "other-reply", type: "agent", sessionId: otherSession.id, createdAt: at, streaming: false,
    markdown: "[另一个项目的记录](private.md)" });
  store.appendItem({ id: "edit", type: "tool", sessionId: sourceSession.id, createdAt: at, name: "edit", kind: "edit",
    status: "completed", files: [{ path: "src/page.ts", change: "update", added: 1, removed: 0, diff: "+const page = true;" }] });
  const result: TaskResult = { id: "delivery-first", taskId: source.id, sessionId: sourceSession.id, managerTaskId: null,
    summary: "[定稿](mock.html)", verification: "本地验证", state: "returned", createdAt: at, updatedAt: at };
  store.setKv("task-results:" + source.id, JSON.stringify([result]));
  host.outcomes.captureDelivery(source, result);
  writeFileSync(join(first.path, "mock.html"), "<h1>新版</h1>");
  const page = api.list(query);
  expect(page.entries.map(e => e.kind).sort()).toEqual(["交付", "代码记录", "原型", "文档", "链接"]);
  expect(api.list({ workspaceId: first.id, text: "另一个项目" }).total).toBe(0);
  expect(api.list({ ...query, text: "界面设计", kind: "文档" }).entries.map(e => e.path)).toEqual(["usage.md"]);
  expect(api.list({ workspaceId: first.id, taskId: other.id }).total).toBe(0);
  const html = page.entries.find(e => e.kind === "原型")!;
  expect(api.preview({ ...query, entryId: html.id }).html).toContain("定稿");
  expect(api.preview({ ...query, entryId: html.id }).html).not.toContain("新版");
  expect(api.preview({ ...query, entryId: page.entries.find(e => e.kind === "代码记录")!.id }).text).toContain("+const page");
  store.updateTask(source.id, { workspaceId: second.id });
  expect(() => api.preview({ ...query, entryId: html.id })).toThrow("已变化");
  expect(api.list({ workspaceId: second.id, taskId: source.id }).total).toBe(0);
});

it("confirms a specific same-project draft target without writing tasks, dependencies or messages", () => {
  const { api, store, first, second, source, sourceSession, targetSession, otherSession, query } = fixture();
  const entry = api.saveConclusion({ ...query, title: "实现结论", text: "统一使用现有头像组件" });
  const selection = { ...query, entryId: entry.id };
  const preview = api.preview(selection);
  expect(preview.text).toBe("统一使用现有头像组件");
  expect(api.targets(selection).map(t => t.sessionId)).toEqual([targetSession.id]);
  const target = { ...selection, targetSessionId: targetSession.id, revision: preview.revision };
  const count = store.listTasks().length;
  expect(api.reference(target)).toMatchObject({ sessionId: targetSession.id, text: expect.stringContaining("实现结论") });
  expect(store.listTasks().length).toBe(count);
  expect(store.findItems(targetSession.id, "user")).toEqual([]);
  expect(() => api.reference({ ...target, targetSessionId: otherSession.id })).toThrow("已变化");
  expect(() => api.reference({ ...target, targetSessionId: sourceSession.id })).toThrow("已变化");
  expect(() => api.reference({ ...target, revision: "old" })).toThrow("重新预览");
  expect(() => api.reference({ ...target, workspaceId: second.id })).toThrow("已变化");
  expect(() => api.saveConclusion({ ...query, workspaceId: second.id, title: "隔离", text: "隔离" })).toThrow("已变化");
  expect(api.list({ workspaceId: first.id, taskId: source.id, kind: "结论" }).total).toBe(1);
});
