import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { ModelProfile, SessionStatus } from "@amo-studio/protocol";
import { removeTempDir } from "@amo-studio/testkit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { amoToolsFor } from "../../mcp/tools.js";
import { CodexRuntime } from "../../runtime/codex/codex-runtime.js";
import { FakeServers } from "../../runtime/codex/fake-servers.test-support.js";
import { queueMessagePurpose, startTurnPurpose } from "../../runtime/message-purpose.js";
import { HostService } from "../../service.js";
import { Store } from "../../store/store.js";
import { setTaskExecutionPermission } from "../../store/task-execution-permission.js";
import { canUseUnityEditorSlot } from "./unity-editor-slot.js";

// Only marker probes are simulated. The temporary directories contain no Unity project or running Editor.
const projects = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, existsSync: (path: string) => projects.has(String(path).toLowerCase()) || fs.existsSync(path) };
});

const profiles: ModelProfile[] = [{ id: "test", label: "测试", runtime: "codex", provider: null, model: "test" }];
let root: string, workspaceId: string, store: Store, host: HostService, servers: FakeServers;
function project(path: string) {
  mkdirSync(path, { recursive: true });
  for (const file of ["ProjectSettings/ProjectVersion.txt", "Packages/manifest.json"]) projects.add(join(path, file).toLowerCase());
  return store.addWorkspace({ name: basename(path), path }).id;
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "amo-studio-test-editor-slot-"));
  store = new Store(join(root, "studio.db"));
  servers = new FakeServers(profiles);
  host = new HostService(store, new CodexRuntime({ store, servers, profiles }), profiles, { commonDir: join(root, "common") });
  workspaceId = project(join(root, "game"));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await servers.close();
  store.close();
  projects.clear();
  removeTempDir(root);
});
function worker(workspace = workspaceId, managerTaskId?: string) {
  const task = store.createTask({ workspaceId: workspace, title: "核对动效", column: "doing", managerTaskId });
  if (managerTaskId) setTaskExecutionPermission(store, task.id, "workspace-write");
  return store.createSession({ workspaceId: workspace, title: "执行", taskId: task.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "test", status: "running", writer: "workbench", runtimeRef: null, options: { permission: "workspace-write" } });
}
const status = (id: string, value: SessionStatus) => host.publish({ type: "session.upserted", session: store.updateSession(id, { status: value }) });
const spy = () => vi.spyOn(host.sessions.inbox, "put").mockResolvedValue({ delivered: true, waiting: 0 });

it("queues in project order, never grants by notification, and cancels only the caller's request", async () => {
  const slots = host.teamTasks.editorSlots, notify = spy();
  const a = worker(), b = worker(), c = worker(), d = worker(project(join(root, "other")));
  const tool = amoToolsFor(host, { sessionId: a.id }).find(t => t.name === "unity_editor_slot")!;
  expect(tool.autoApprove).toBe(true);
  expect((await tool.run({ action: "acquire", sessionId: b.id })).isError).toBe(true);
  expect(JSON.parse((await tool.run({ action: "acquire" })).content[0]!.text).state).toBe("acquired");
  expect(slots.request(a.id, "acquire").state).toBe("acquired");
  expect(slots.request(b.id, "acquire")).toMatchObject({ state: "queued", position: 2 });
  expect(slots.request(b.id, "acquire").position).toBe(2);
  expect(slots.request(c.id, "acquire").position).toBe(3);
  expect(slots.request(d.id, "acquire").state).toBe("acquired");
  slots.request(c.id, "cancel");
  expect(slots.request(a.id, "status").state).toBe("acquired");
  status(b.id, "idle");
  slots.request(a.id, "release");
  slots.request(a.id, "release");
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(b.id, expect.stringContaining("acquire"), undefined, expect.stringContaining("i-unity-editor-slot-"), { purpose: "work" });
  status(b.id, "running");
  expect(slots.request(b.id, "status").state).toBe("queued");
  expect(slots.request(c.id, "acquire").position).toBe(2);
  expect(slots.request(b.id, "acquire").state).toBe("acquired");
  expect(notify).toHaveBeenCalledTimes(1);
});

it("reclaims stopped owners and expires unclaimed offers without a polling client", async () => {
  vi.useFakeTimers();
  const slots = host.teamTasks.editorSlots, notify = spy();
  const a = worker(), b = worker(), c = worker();
  for (const s of [a, b, c]) slots.request(s.id, "acquire");
  status(b.id, "idle");
  status(c.id, "idle");
  status(a.id, "interrupted");
  await Promise.resolve();
  expect(notify.mock.calls.map(c => c[0])).toEqual([b.id]);
  await vi.advanceTimersByTimeAsync(121_000);
  expect(notify.mock.calls.map(c => c[0])).toEqual([b.id, c.id]);
  status(c.id, "running");
  expect(slots.request(c.id, "acquire").state).toBe("acquired");
  status(c.id, "idle");
  await Promise.resolve();
  expect(slots.request(worker().id, "acquire").state).toBe("acquired");
});

it("drops transfers, archives and stale work notifications before delivery", async () => {
  const slots = host.teamTasks.editorSlots, notify = spy();
  const manager = store.createTask({ workspaceId, title: "主控", lead: true });
  const a = worker(), b = worker(workspaceId, manager.id), c = worker(), d = worker();
  for (const s of [a, b, c, d]) slots.request(s.id, "acquire");
  store.updateTask(b.taskId!, { managerTaskId: null });
  store.updateTask(c.taskId!, { archivedAt: new Date().toISOString() });
  status(d.id, "idle");
  slots.request(a.id, "release");
  expect(notify.mock.calls.map(c => c[0])).toEqual([d.id]);
  const id = notify.mock.calls[0]![3]!;
  const item = { id, seq: 1, type: "user" as const, sessionId: d.id, createdAt: new Date().toISOString(), text: "slot", raw: { runtime: "codex" as const, method: "user/inbox" } };
  expect(() => host.sessions.inbox.checkSource(item)).not.toThrow();
  store.updateTask(d.taskId!, { column: "done" });
  expect(() => host.sessions.inbox.checkSource(item)).toThrow(/排队/);
});

it("guards the original project and rechecks permissions, peers, and work purpose on invocation", async () => {
  const manager = store.createTask({ workspaceId, title: "主控", lead: true });
  const a = worker(workspaceId, manager.id), b = worker(workspaceId, manager.id), c = worker();
  const slots = host.teamTasks.editorSlots;
  const cached = amoToolsFor(host, { sessionId: a.id }).find(t => t.name === "unity_editor_slot")!;
  expect(() => slots.request(a.id, "acquire", "..")).toThrow(/工程目录/);
  store.setSessionStartedBy(a.id, b.id);
  expect(canUseUnityEditorSlot(store, a.id)).toBe(false);
  expect((await cached.run({ action: "acquire" })).isError).toBe(true);
  setTaskExecutionPermission(store, b.taskId!, "read-only");
  expect(canUseUnityEditorSlot(store, b.id)).toBe(false);
  store.updateSession(c.id, { cwd: join(root, "elsewhere") });
  expect(canUseUnityEditorSlot(store, c.id)).toBe(false);
  const d = worker();
  queueMessagePurpose(store, d.id, "notification", false);
  startTurnPurpose(store, d.id, "notice");
  expect(() => slots.request(d.id, "acquire")).toThrow(/工作回合/);
});

it("coordinates the nested project and its parent, wakes through the inbox and lets busy waiters keep working", async () => {
  const slots = host.teamTasks.editorSlots;
  const outer = join(root, "registered"), nested = join(outer, "registered");
  const innerId = project(nested), outerId = store.addWorkspace({ name: "包含工程", path: outer }).id;
  const a = worker(innerId), b = worker(outerId), c = worker(innerId);
  const dispatch = vi.spyOn(host.runtime, "resend").mockResolvedValue({ mode: "start" });
  expect(slots.request(a.id, "acquire").state).toBe("acquired");
  expect(slots.request(b.id, "acquire").state).toBe("queued");
  expect(slots.request(c.id, "acquire").state).toBe("queued");
  status(c.id, "idle");
  slots.request(a.id, "release");
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
  const [sessionId, itemId] = dispatch.mock.calls[0]!;
  expect(sessionId).toBe(c.id);
  expect(store.getItem(itemId)).toMatchObject({ type: "user", messagePurpose: "work" });
  expect(slots.request(b.id, "acquire").state).toBe("queued");
  status(c.id, "running");
  expect(slots.request(c.id, "acquire").state).toBe("acquired");
  slots.request(c.id, "release");
  expect(slots.request(b.id, "acquire").state).toBe("acquired");
});
