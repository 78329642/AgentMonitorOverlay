import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDir } from "@amo-studio/testkit";
import { DEFAULT_BOT_PREFERENCES, type ModelProfile, type Task, type TaskResult } from "@amo-studio/protocol";
import { afterEach, expect, it } from "vitest";
import { CodexRuntime } from "../../runtime/codex/codex-runtime.js";
import { FakeServers } from "../../runtime/codex/fake-servers.test-support.js";
import { HostService } from "../../service.js";
import { Store } from "../../store/store.js";
import { BOT_COMMISSION_PREFIX } from "../../store/kv-keys.js";
import { setWorkspaceAllowedBots } from "../../store/workspace-bots.js";

const dispose: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of dispose.splice(0)) await close(); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "amo-bot-work-"));
  const store = new Store(join(root, "studio.db"));
  const profiles: ModelProfile[] = [{ id: "work-mock", label: "本机模拟", runtime: "codex", provider: null, model: null }];
  const servers = new FakeServers(profiles);
  const host = new HostService(store, new CodexRuntime({ store, servers, profiles }), profiles, { commonDir: join(root, "common") });
  dispose.push(async () => { host.duty.stop(); await servers.close(); store.close(); await removeTempDir(root); });
  const project = host.projects.addWorkspace({ path: root, name: "Jellybean" });
  const input = { name: "项目助理", purpose: "跟进验收", workspaceId: project.id, enabled: true, profileId: "work-mock", memory: "" };
  const bot = host.bots.save(input);
  const topic = store.createTopic({ title: "库存" });
  const task = store.createTask({ workspaceId: project.id, title: "背包 UI", topicId: topic.id, column: "doing" });
  const formal = () => store.setKv(BOT_COMMISSION_PREFIX + task.id, "1");
  const work = host.bots.work;
  const move = (column: Task["column"]) => host.publish({ type: "task.upserted", task: store.updateTask(task.id, { column }) });
  const submit = (state: TaskResult["state"]) => {
    const result = { id: "version-one", taskId: task.id, sessionId: "test", managerTaskId: null, summary: "旧存档通过", verification: "3/3", state, updatedAt: task.updatedAt };
    store.setKv("task-results:" + task.id, JSON.stringify([result]));
    move(state === "submitted" ? "review" : "done");
  };
  return { store, bot, host, project, task, topic, work, move, submit, formal };
}

it("finds by topic or title, excludes hidden work and never mistakes an idle card for a running session", async () => {
  const { host, store, bot, task, project, work } = fixture();
  expect(work.board(bot.id).cards).toHaveLength(0);
  expect(work.board(bot.id, { search: "背包ui" }).cards).toMatchObject([{ activity: "idle", title: "背包 UI" }]);
  expect(work.board(bot.id, { search: "Jellybean 背包" }).cards[0]?.taskId).toBe(task.id);
  expect(work.board(bot.id, { search: "库存" }).cards[0]?.taskId).toBe(task.id);
  expect(work.board(bot.id, { workspaceId: "other", taskId: task.id }).cards).toEqual([]);
  expect(() => work.follow(bot.id, { taskId: task.id, when: "accepted" })).toThrow("普通任务没有正式验收");
  const home = await host.bots.home(bot.id);
  expect(work.board(bot.id, { taskId: home.taskId! }).cards).toEqual([]);
  setWorkspaceAllowedBots(store, project.id, ["somebody"]);
  expect(work.board(bot.id, { search: "" })).toMatchObject({ projects: [], topics: [], cards: [] });
  expect(() => work.follow(bot.id, { taskId: task.id, when: "review" })).toThrow("没有可读取");
  setWorkspaceAllowedBots(store, project.id, []);
  host.bots.save({ ...bot, preferences: { ...DEFAULT_BOT_PREFERENCES, workProjectIds: [] } }, bot.id);
  expect(work.board(bot.id, { search: "" }).projects).toHaveLength(0);
});

it("replays once, reports from the original card and keeps its state independent from clearing the reminder", async () => {
  const { host, store, bot, work, task, move } = fixture();
  const args = { taskId: task.id, when: "review" };
  const a = work.follow(bot.id, args);
  expect(work.follow(bot.id, args)).toEqual(a);
  expect(() => work.follow(bot.id, { taskId: task.id, when: "change" })).toThrow("已在跟进");
  move("review"); move("review"); work.recover();
  await Promise.resolve();
  const follow = work.board(bot.id).cards[0]?.follow;
  expect(follow).toMatchObject({ id: a.id, state: "notified", report: "待审阅" });
  expect(host.bots.sidebar().workUpdates?.[bot.id]).toBe(1);
  work.action(bot.id, a.id, "seen");
  work.recover();
  await Promise.resolve();
  expect(work.updates(bot.id)).toBe(0);
  expect(work.board(bot.id).cards[0]?.follow?.reportedAt).toBe(follow?.reportedAt);
  const again = work.follow(bot.id, { taskId: task.id, when: "change" });
  work.action(bot.id, again.id, "stop");
  move("doing");
  await Promise.resolve();
  expect(work.board(bot.id).cards).toHaveLength(0);
  expect(store.getTask(task.id)?.column).toBe("doing");
});

it("cancellation of a linked item prevents a continuation and cannot cancel the task", async () => {
  const { host, bot, work, task, submit, store, formal } = fixture();
  formal();
  const item = host.bots.items.add(bot.id, null, { title: "等验收" });
  work.follow(bot.id, { taskId: task.id, itemId: item.id, when: "accepted", afterAcceptance: "生成说明" });
  host.bots.items.setStatus(bot.id, item.id, { status: "canceled" });
  host.bots.currentWorkAccepted = () => true;
  submit("accepted");
  await Promise.resolve();
  expect(work.board(bot.id).cards).toHaveLength(0);
  expect(store.getTask(task.id)?.column).toBe("done");
});

it("does not start on drag, stale acceptance, or while autonomous work is off, then resumes once", async () => {
  const { bot, host, store, work, task, move, submit, formal } = fixture();
  formal();
  const f = work.follow(bot.id, { taskId: task.id, when: "accepted", afterAcceptance: "补充升级说明" });
  move("done"); await Promise.resolve();
  expect(work.board(bot.id).cards[0]?.follow?.state).toBe("watching");
  host.bots.currentWorkAccepted = () => false;
  submit("accepted"); await Promise.resolve();
  expect(work.board(bot.id).cards[0]?.follow?.state).toBe("watching");
  const save = (autonomousWork: boolean) => host.bots.save({ ...bot, preferences: { ...DEFAULT_BOT_PREFERENCES, receiveMessages: false, autonomousWork } }, bot.id);
  save(false);
  host.bots.currentWorkAccepted = () => true;
  submit("accepted"); await Promise.resolve();
  expect(store.listTasks()).toHaveLength(1);
  save(true); work.recover(); work.schedule(); work.schedule();
  await expect.poll(() => store.listSessions().length).toBe(1);
  work.recover(); await Promise.resolve();
  const cards = work.board(bot.id).cards;
  expect(cards.find(c => c.follow?.id === f.id)?.follow).toMatchObject({ state: "notified", continuedTaskId: expect.any(String) });
  expect(cards.filter(c => c.origin === "autonomous")).toMatchObject([{ ownerId: bot.id, title: "补充升级说明" }]);
  expect(store.listTasks()).toHaveLength(2);
});

it("does not expose a moved or revoked task or run deferred work after an access change", async () => {
  const { bot, host, store, project, work, task, submit, formal } = fixture();
  formal();
  work.follow(bot.id, { taskId: task.id, when: "accepted", afterAcceptance: "生成验收记录" });
  setWorkspaceAllowedBots(store, project.id, ["other"]);
  host.bots.currentWorkAccepted = () => true;
  submit("accepted");
  await Promise.resolve();
  expect(work.board(bot.id).cards).toHaveLength(0);
  expect(work.updates(bot.id)).toBe(0);
  setWorkspaceAllowedBots(store, project.id, []);
  work.recover(); await Promise.resolve();
  expect(store.listTasks()).toHaveLength(1);
  expect(work.board(bot.id).cards[0]?.follow?.report).toContain("未启动");
});

it("requires an explicit eligible target without a default and accepts a project ID to disambiguate names", async () => {
  const { bot, host, store, project, work } = fixture();
  host.bots.save({ changes: { workspaceId: null } }, bot.id);
  host.bots.save({ changes: { preferences: { ...DEFAULT_BOT_PREFERENCES, directWork: true } } }, bot.id);
  const chat = await host.bots.home(bot.id);
  const start = (sourceItemId: string, text: string) => {
    store.appendItem({ id: sourceItemId, sessionId: chat.id, type: "user", createdAt: chat.createdAt, text, fromPerson: true });
    return work.start(bot.id, { sessionId: chat.id, sourceItemId, operationId: sourceItemId, workspaceId: project.id, title: "整理接口", text });
  };
  await expect(start("unnamed", "请独立整理接口")).rejects.toThrow("目标");
  setWorkspaceAllowedBots(store, project.id, ["another-bot"]);
  await expect(start("blocked", "请在 Jellybean 项目整理接口")).rejects.toThrow("工作范围");
  setWorkspaceAllowedBots(store, project.id, []);
  store.addWorkspace({ name: "Jellybean", path: join(project.path, "another") });
  await expect(start("ambiguous", "请在 jellybean 项目整理接口")).rejects.toThrow("同名");
  const result = await start("explicit", "请在项目 " + project.id + " 整理接口");
  expect(store.listSessions({ taskId: result.taskId })[0]?.workspaceId).toBe(project.id);
  expect(host.bots.bot(bot.id).workspaceId).toBeNull();
});

it("reuses the operation and protects the original execution against duplicate requests and malformed inputs", async () => {
  const { bot, store, project, work } = fixture();
  const req = { operationId: "first", title: "物品预览", text: "调查物品预览", workspaceId: project.id };
  const one = await work.start(bot.id, req);
  expect(await work.start(bot.id, req)).toEqual({ taskId: one.taskId, repeated: true });
  await expect(work.start(bot.id, { ...req, text: "替换原委托" })).rejects.toThrow("同一条消息");
  await expect(work.start(bot.id, { ...req, operationId: "second" })).rejects.toThrow("已有同名工作");
  await expect(work.start(bot.id, { ...req, workspaceId: "foreign" })).rejects.toThrow("工作范围");
  expect(store.listSessions({ taskId: one.taskId })[0]?.options.permission).toBe("read-only");
  expect(work.board(bot.id).cards.map(c => c.roles)).toEqual([["execute"]]);
  expect(work.board(bot.id).cards[0]?.executionSessionId).toBe(store.listSessions({ taskId: one.taskId })[0]?.id);
});

it("projects the current Codex plan on the active execution without treating it as delivery progress", async () => {
  const { bot, store, host, project, work } = fixture();
  const { taskId } = await work.start(bot.id, { workspaceId: project.id, operationId: "plan-ui", title: "方案工作", text: "执行" });
  const session = store.listSessions({ taskId })[0]!;
  store.appendItem({ id: "turn-plan", sessionId: session.id, type: "turn", state: "running", turnId: "turn-plan", startedAt: session.createdAt, createdAt: session.createdAt });
  store.updateSession(session.id, { status: "running" });
  store.appendItem({ id: "plan-progress", sessionId: session.id, type: "tool", kind: "plan", name: "update_plan", status: "completed",
    summary: "1/3 已完成", input: "✓ 检查工作范围\n→ 执行兼容修改\n○ 复核结果", detail: "执行", createdAt: session.createdAt });
  const board = work.board(bot.id);
  expect(board.cards[0]).toMatchObject({ activity: "running", plan: { completed: 1, total: 3, current: "执行兼容修改" } });
  expect(host.bots.sidebar().work?.[bot.id]?.[0]?.plan).toEqual(board.cards[0]!.plan);
  expect(board.cards[0]?.progress).toBeUndefined();
  store.appendItem({ id: "turn-next", sessionId: session.id, type: "turn", state: "running", turnId: "turn-next", startedAt: session.createdAt, createdAt: session.createdAt });
  expect(work.board(bot.id).cards[0]?.plan).toBeUndefined();
});

it("lets the person review a standalone assignment without giving it management authority", async () => {
  const { bot, store, host, project, work } = fixture();
  const { taskId } = await work.start(bot.id, { workspaceId: project.id, operationId: "deliver", title: "联调说明", text: "给我说明" });
  const session = store.listSessions({ taskId })[0]!;
  store.updateSession(session.id, { status: "completed" });
  const checks = { acceptanceChecks: [{ criterion: "有说明", detail: "已核对", status: "verified" as const }] };
  const result = host.orchestration.submit(session.id, "第一版", "3/3", checks);
  expect(store.getTask(taskId)).toMatchObject({ column: "review", managerTaskId: null });
  expect(() => host.tasks.patchTask(taskId, { column: "done" })).toThrow("用户验收");
  expect(() => host.orchestration.review(session.id, result.id, true, "自验")).toThrow();
  await Promise.resolve();
  expect(work.board(bot.id).cards[0]).toMatchObject({ status: "等你验收", follow: { state: "notified" } });
  work.action(bot.id, work.board(bot.id).cards[0]!.follow!.id, "seen");
  host.collab.addTaskNote(taskId, { text: "补了一条备注" });
  await Promise.resolve();
  expect(work.updates(bot.id)).toBe(0);
  const rejected = host.orchestration.reviewByUser(taskId, result.id, false, "补一条说明");
  await Promise.resolve();
  expect(work.board(bot.id).cards[0]!.follow).toMatchObject({ state: "watching" });
  expect(rejected.state).toBe("returned");
  expect(store.getTask(taskId)?.column).toBe("doing");
  store.updateSession(session.id, { status: "completed" });
  const next = host.orchestration.submit(session.id, "补充说明", "4/4", checks);
  await Promise.resolve();
  expect(work.updates(bot.id)).toBe(1);
  expect(work.board(bot.id).cards[0]!.follow?.report).toContain("补充说明");
  expect(next.id).not.toBe(result.id);
  expect(() => host.orchestration.reviewByUser(taskId, result.id, true, "不应接受旧版")).toThrow();
  expect(host.orchestration.reviewByUser(taskId, next.id, true, "通过").state).toBe("accepted");
  await Promise.resolve();
  expect(work.updates(bot.id)).toBe(0);
  expect(work.board(bot.id).cards[0]).toMatchObject({ activity: "accepted", evidence: { id: next.id, verification: "4/4" } });
  const shown = host.bots.sidebar().work?.[bot.id]?.[0];
  expect(shown).toMatchObject({ taskId, status: "验收通过", acceptedAt: expect.any(String) });
  expect(shown).not.toHaveProperty("evidence");
  expect(shown).not.toHaveProperty("executionSessionId");
  expect(host.orchestration.results(taskId).map(r => r.state)).toEqual(["returned", "accepted"]);
});

it("explains verified progress and never double counts a shared task or reports unrelated project activity", async () => {
  const { host, bot, store, work, task, project } = fixture();
  const other = host.bots.save({ name: "小陈", profileId: bot.profileId, enabled: true, workspaceId: project.id, purpose: "联调", memory: "" });
  host.tasks.changeCapability(task.id, { add: bot.id });
  host.tasks.changeCapability(task.id, { add: other.id });
  work.follow(bot.id, { taskId: task.id, when: "change" });
  work.follow(other.id, { taskId: task.id, when: "change" });
  store.putChecklistItem({ taskId: task.id, id: "progress-1", text: "确认范围", done: true, doneBySessionId: null, doneAt: task.createdAt, source: "", position: 0 });
  store.putChecklistItem({ taskId: task.id, id: "progress-2", text: "核对旧存档", done: false, doneBySessionId: null, doneAt: null, source: "", position: 1 });
  host.collab.addTaskNote(task.id, { text: "客户端已经拿到测试包" });
  await Promise.resolve();
  const cards = work.board(bot.id).cards;
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ checklist: { completed: 1, total: 2, next: "核对旧存档" }, latestNote: { text: "客户端已经拿到测试包" },
    follow: { state: "notified", report: "暂无运行会话 · 已核对 1/2 项 · 客户端已经拿到测试包" } });
  expect(work.brief(bot.id).stopped?.count).toBe(1);
  expect(work.brief(bot.id, "foreign").stopped?.count).toBe(0);
  expect(work.updates(other.id)).toBe(1);
  const directory = host.bots.sidebar().work!;
  for (const id of [bot.id, other.id]) {
    expect(directory[id]).toMatchObject([{ taskId: task.id, roles: ["member", "follow"], checklist: { total: 2, completed: 1 }, unread: true }]);
    expect(directory[id]![0]).not.toHaveProperty("follow");
  }
  setWorkspaceAllowedBots(store, project.id, [other.id]);
  expect(host.bots.sidebar().work?.[bot.id] ?? []).toEqual([]);
  expect(host.bots.sidebar().work?.[other.id]).toHaveLength(1);
  expect(work.brief(bot.id).stopped?.count).toBe(0);
  expect(work.updates(bot.id)).toBe(0);
});

it("does not let restoring a project roster resurrect a revoked execution, even in the same turn", async () => {
  const { bot, host, store, project, work, task, formal, submit } = fixture();
  formal();
  const other = host.bots.save({ name: "另一位助理", purpose: "独立检查", profileId: bot.profileId, enabled: true, workspaceId: project.id, memory: "" });
  work.follow(bot.id, { taskId: task.id, when: "accepted", afterAcceptance: "更新验收记录" });
  host.projects.updateWorkspace(project.id, { allowedBotIds: [other.id] });
  host.projects.updateWorkspace(project.id, { allowedBotIds: [] });
  host.bots.currentWorkAccepted = () => true;
  submit("accepted"); await Promise.resolve();
  expect(store.listTasks()).toHaveLength(1);
  expect(work.board(bot.id).cards[0]?.follow?.report).toContain("未启动");
});

it("stops a deferred action if the bot loses its scope while paused and requires a new grant after changing defaults", async () => {
  const { bot, host, store, project, work, task, formal, submit } = fixture();
  formal();
  const prefs = { ...DEFAULT_BOT_PREFERENCES, directWork: true, workProjectIds: [project.id] };
  host.bots.save({ changes: { preferences: prefs } }, bot.id);
  work.follow(bot.id, { taskId: task.id, when: "accepted", afterAcceptance: "整理联调报告" });
  host.bots.save({ changes: { enabled: false, preferences: { ...prefs, workProjectIds: [] } } }, bot.id);
  await Promise.resolve();
  expect(work.board(bot.id).unavailable).toHaveLength(1);
  expect(host.bots.bot(bot.id).preferences?.directWork).toBe(false);
  host.bots.currentWorkAccepted = () => true;
  submit("accepted");
  host.bots.save({ changes: { enabled: true, preferences: { ...prefs, directWork: false, workProjectIds: null } } }, bot.id);
  work.recover();
  await Promise.resolve();
  expect(store.listTasks()).toHaveLength(1);
  expect(work.board(bot.id).cards[0]?.follow?.report).toContain("未启动");
  host.bots.save({ changes: { preferences: prefs } }, bot.id);
  host.bots.save({ changes: { workspaceId: null } }, bot.id);
  expect(host.bots.bot(bot.id).preferences?.directWork).toBe(false);
});

it("allows a new reminder on a later change and never restarts a canceled one from the same source", async () => {
  const { bot, task, move, work } = fixture();
  const args = { taskId: task.id, when: "change" };
  const first = work.follow(bot.id, args, "one");
  move("review"); await Promise.resolve();
  expect(work.follow(bot.id, args, "one").id).toBe(first.id);
  const second = work.follow(bot.id, args, "two");
  expect(second.id).not.toBe(first.id);
  work.action(bot.id, second.id, "stop");
  expect(() => work.follow(bot.id, args, "two")).toThrow("已停止");
  move("doing"); work.recover(); await Promise.resolve();
  expect(work.updates(bot.id)).toBe(0);
});

it("marks inactive work from the last verifiable update and lets execution take priority over a patrol", async () => {
  const { work, task, bot, host, project, store } = fixture();
  const ago = new Date(Date.now() - 8 * 86_400_000).toISOString();
  store.db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(ago, task.id);
  expect(work.board(bot.id, { taskId: task.id }).cards[0]?.inactiveDays).toBe(8);
  host.collab.addTaskNote(task.id, { text: "已有新进展" });
  expect(work.board(bot.id, { taskId: task.id }).cards[0]?.inactiveDays).toBeUndefined();
  const direct = await work.start(bot.id, { operationId: "active", workspaceId: project.id, title: "验证交付优先级", text: "验证" });
  const chat = store.listSessions({ taskId: direct.taskId })[0]!;
  store.updateSession(chat.id, { status: "running" });
  const run = () => host.bots.dutyJob().run({ kind: "bot", botId: bot.id, prompt: "核对项目进展" },
    { itemId: "inspect", startedAt: new Date().toISOString(), endedAt: null, ok: null, summary: "" }, new AbortController().signal);
  expect(await run()).toMatchObject({ skipped: true, summary: expect.stringContaining("交办") });
  host.bots.save({ changes: { preferences: { ...DEFAULT_BOT_PREFERENCES, autonomousWork: false } } }, bot.id);
  expect(await run()).toMatchObject({ skipped: true, summary: "自主工作已关闭。" });
  expect(store.listSessions()).toHaveLength(1);
});

it("reports interruptions and keeps the link to the same task after a successful retry", async () => {
  const { work, store, host, bot, project } = fixture();
  const { taskId } = await work.start(bot.id, { operationId: "abort", workspaceId: project.id, title: "整理发布流程", text: "整理" });
  const session = store.listSessions({ taskId })[0]!;
  host.publish({ type: "session.upserted", session: store.updateSession(session.id, { status: "interrupted" }) });
  await Promise.resolve();
  expect(work.board(bot.id).cards[0]?.follow?.report).toContain("已中断");
  host.publish({ type: "session.upserted", session: store.updateSession(session.id, { status: "running" }) });
  await Promise.resolve();
  expect(work.updates(bot.id)).toBe(0);
  expect(work.board(bot.id).cards[0]?.follow).toMatchObject({ taskId, state: "watching" });
});
