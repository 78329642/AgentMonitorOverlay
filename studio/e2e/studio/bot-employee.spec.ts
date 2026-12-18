import { test, expect } from "@playwright/test";
import { defaultScript } from "@amo-studio/testkit";
import type { BotWorkBoard, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";
import { appointment, firstSession, resultIn, workbench } from "../support/bot-lead-local.js";

test("personal work links the original card, reports once in chat and keeps the draft through independent execution", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "小白", purpose: "关注项目进展，及时告诉我需要决定的事情。", memory: "", profileId: "codex-mock", workspaceId: project.id, enabled: true });
    const create = async (title: string) => (await studio.api<{ task: Task }>("POST", "/api/tasks", { workspaceId: project.id, title, column: "doing" })).task;
    const task = await create("背包重构 · 客户端联调");
    const other = await create("邮件系统 · 验证旧存档");
    const board = () => studio.api<BotWorkBoard>("GET", `/api/bots/${bot.id}/work`);
    const report = page.getByRole("region", { name: "工作汇报" });
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    const composer = page.getByRole("textbox", { name: "输入消息" });
    await composer.fill("这条消息还没写完");
    const work = page.getByRole("region", { name: "机器人工作清单" });
    await work.getByText("找任务").click();
    await work.getByRole("searchbox").fill("背包");
    await expect(work.getByText(other.title)).toHaveCount(0);
    await work.getByText(task.title).click();
    await work.getByLabel("跟进条件").selectOption("review");
    await work.getByText("跟进并提醒我").click();
    await expect(work.getByText("停止跟进")).toBeVisible();
    await work.getByText("停止跟进").click();
    await expect(work.getByText(task.title)).toHaveCount(0);
    await expect.poll(async () => (await board()).cards).toEqual([]);
    await work.getByText("找任务").click();
    await work.getByText(task.title).click();
    await work.getByText("跟进并提醒我").click();
    await expect(work.getByText("停止跟进")).toBeVisible();
    await studio.api("PATCH", `/api/tasks/${task.id}`, { column: "review" });
    await expect(report).toContainText(task.title);
    await expect(report).toContainText("待审阅");
    await work.getByText("找任务").click();
    await report.getByRole("button", { name: "工作清单" }).click();
    await expect(work.getByText("查找原任务")).toHaveCount(0);
    await expect(work.getByText("已读", { exact: true })).toBeVisible();
    await expect(composer).toHaveText("这条消息还没写完");
    await screenshot(app, "studio", "bot-employee-report", page);
    await report.getByRole("button", { name: "标记汇报已读" }).click();
    await expect(report).toHaveCount(0);
    await page.getByTestId("bot-tab-chats").click();
    await expect(page.locator(".bot-workspace-chat-row").first()).toContainText("待审阅");
    await page.getByTestId("bot-tab-memory").click();
    await expect(page.getByText("编辑职责与记忆")).toBeVisible();
    await page.getByTestId("bot-tab-home").click();
    await work.getByText("交办任务", { exact: true }).click();
    await work.getByLabel("工作标题").fill("核对邮件协议");
    await work.getByLabel("工作要求").fill("只读检查客户端邮件消息，给我一份核对清单。");
    await work.getByText("开始独立任务").click();
    await expect(work.getByText("核对邮件协议", { exact: true })).toBeVisible();
    await expect(composer).toHaveText("这条消息还没写完");
    const rows = (await board()).cards;
    expect(rows.find(c => c.taskId === task.id)).toMatchObject({ column: "review", follow: { state: "notified", seen: true } });
    expect(rows.filter(c => c.origin === "assigned")).toMatchObject([{ ownerId: bot.id, roles: ["execute"] }]);
    await app.evaluate(({ BrowserWindow }, url) => { BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url)!.setSize(960, 740); }, page.url());
    await work.getByText("找任务").click();
    await work.getByText(other.title).click();
    await expect(work.getByLabel("跟进条件").locator('option[value="accepted"]')).toHaveCount(0);
    await work.getByLabel("跟进条件").selectOption("done");
    await expect(work.getByText("跟进并提醒我")).toBeInViewport();
    await expect(work.locator(".employee-row").filter({ hasText: "核对邮件协议" })).toContainText("尚未继续");
    await expect.poll(() => work.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(app, "studio", "bot-employee-narrow", page);
  } finally { await studio.close(); }
});

test("a commissioned bot submits one real mock delivery and follows the accepted version", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "小陈", purpose: "独立交付并验证", memory: "", profileId: "codex-mock", workspaceId: project.id, enabled: true });
    const monitor = await studio.api<StudioBot>("POST", "/api/bots", { name: "小白", purpose: "跟进正式验收", memory: "", profileId: "codex-mock", workspaceId: project.id, enabled: true });
    const member = (name: string) => page.getByTestId("bots-nav").getByRole("button", { name, exact: true });
    await member(monitor.name).click();
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    await member(bot.name).click();
    await expect(page.getByRole("textbox", { name: "输入消息" })).toBeVisible();
    const payload = { summary: "客户端联调完成", verification: "3 份旧存档通过", acceptanceChecks: [{ criterion: "打开背包", status: "verified", detail: "逐个打开旧存档检查" }] };
    const { taskId } = await studio.api<{ taskId: string }>("POST", `/api/bots/${bot.id}/work/start`, {
      workspaceId: project.id, title: "背包联调", text: `[[mcp: task_submit_result ${JSON.stringify(payload)}]]`, operationId: "test-delivery",
    });
    await studio.api("POST", `/api/bots/${monitor.id}/work/follow`, { taskId, when: "accepted" });
    await resultIn(studio, taskId, "submitted", 30000);
    const report = page.getByRole("region", { name: "工作汇报" });
    await expect(report).toContainText("客户端联调完成", { timeout: 15000 });
    await page.getByRole("button", { name: "更多工具", exact: true }).click();
    const opening = app.waitForEvent("window");
    await page.getByRole("button", { name: /^Focus/ }).click();
    const focus = await opening;
    const waiting = focus.getByTestId("focus-lead-review");
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText("背包联调");
    await expect(waiting).toContainText("待验收");
    await screenshot(app, "studio", "bot-employee-focus", focus, "focus");
    await report.getByRole("button", { name: /背包联调/ }).click();
    await page.getByTestId("root-delivery-open-modal").click({timeout: 12000});
    await expect(page.getByText("3 份旧存档通过", { exact: true }).first()).toBeVisible();
    await screenshot(app, "studio", "bot-employee-delivery", page);
    await page.getByTestId("root-delivery-modal-accept").click();
    await resultIn(studio, taskId, "accepted", 15000);
    await expect(waiting).toHaveCount(0);
    await page.keyboard.press("Escape");
    await member(monitor.name).click();
    await expect(report).toContainText("验收通过");
    await expect(report).toContainText("客户端联调完成");
  } finally { await studio.close(); }
});

test("the station's work scope switches preserve other bot settings and limit the directory", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const first = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") });
    await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Other") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "小林", purpose: "检查提交结果", memory: "", profileId: "codex-mock", workspaceId: first.id, enabled: true });
    const load = () => studio.api<BotWorkBoard>("GET", `/api/bots/${bot.id}/work`);
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    await page.getByRole("button", { name: "Bot 设置", exact: true }).click();
    const scope = page.getByRole("button", { name: "工作范围与自主工作" });
    await scope.click();
    await expect.poll(async () => (await load()).projects.length).toBe(2);
    await page.getByLabel("只允许选中的项目").check();
    await expect.poll(async () => (await load()).projects.map(p => p.name)).toEqual(["Jellybean"]);
    await page.getByRole("switch", { name: "允许自主工作" }).uncheck();
    await page.getByRole("switch", { name: "默认项目直接开工" }).check();
    await expect.poll(async () => (await studio.api<StudioBot[]>("GET", "/api/bots")).find(b => b.id === bot.id)?.preferences)
      .toMatchObject({ workProjectIds: [first.id], directWork: true, autonomousWork: false });
    await screenshot(app, "studio", "bot-employee-access", page);
    await page.getByLabel("只允许选中的项目").uncheck();
    await expect.poll(async () => (await load()).projects.length).toBe(2);
  } finally { await studio.close(); }
});

test("a watcher sends a supplement to the incumbent lead, sees the real receipt and the team counts one task", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const p = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") });
    const create = (name: string) => studio.api<StudioBot>("POST", "/api/bots", { name, purpose: "跟进联调", memory: "", profileId: "codex-mock", workspaceId: p.id, enabled: true });
    const lead = await create("小林");
    const follow = await create("小白");
    const { receipt } = await appointment(studio, { source: { kind: "manual" }, intent: "create", operationId: "employee-lead",
      title: "背包重构", workspaceId: p.id, topic: { topicTitle: "客户端" }, botId: lead.id, useWorktree: false, firstMessage: "核对现有范围，先等我补充" });
    await firstSession(studio, receipt.taskId);
    await studio.api("POST", `/api/bots/${follow.id}/work/follow`, { taskId: receipt.taskId, when: "accepted" });
    await studio.api("POST", `/api/tasks/${receipt.taskId}/notes`, { text: "客户端正在核对兼容范围" });
    await page.getByTestId("bots-nav").getByRole("button", { name: follow.name, exact: true }).click();
    const list = page.getByRole("region", { name: "机器人工作清单" });
    await list.getByText("背包重构").click();
    await expect(list).toContainText("客户端正在核对兼容范围");
    await list.getByText("给主控追加要求").click();
    const modal = page.getByTestId("lead-appointment");
    await expect(modal.getByRole("combobox")).toBeDisabled();
    await expect(modal).toContainText(lead.name);
    await modal.getByRole("textbox").fill("请把旧存档兼容加入客户端验收条件。");
    const reopen = modal.getByRole("checkbox", { name: "重开这项工作" });
    if (await reopen.isVisible()) await reopen.check();
    await modal.getByRole("button", { name: /发送给主控|确认重开并追加/ }).click();
    await expect(list.getByTestId("lead-acceptance")).toContainText(/已送达主控会话|主控已处理/, { timeout: 20000 });
    await screenshot(app, "studio", "bot-employee-lead", page);
    await workbench(page);
    await page.locator(".employee-team summary").click();
    await expect(page.locator(".employee-team").getByText("背包重构")).toHaveCount(1);
    await screenshot(app, "studio", "bot-employee-team", page);
  } finally { await studio.close(); }
});

test("a preauthorised follow-up starts only once after a formal acceptance and respects the autonomy switch", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") });
    const create = (name: string) => studio.api<StudioBot>("POST", "/api/bots", { name, purpose: "独立交付", memory: "", profileId: "codex-mock", workspaceId: project.id, enabled: true });
    const bot = await create("小陈");
    const assistant = await create("小白");
    const payload = { summary: "接口验收材料", verification: "协议已核对", acceptanceChecks: [{ criterion: "协议", status: "verified", detail: "消息字段齐全" }] };
    const { taskId } = await studio.api<{ taskId: string }>("POST", `/api/bots/${bot.id}/work/start`, {
      workspaceId: project.id, title: "联调接口", text: `[[mcp: task_submit_result ${JSON.stringify(payload)}]]`, operationId: "prerequisite" });
    const result = await resultIn(studio, taskId, "submitted", 25000);
    await page.getByTestId("bots-nav").getByRole("button", { name: assistant.name, exact: true }).click();
    const list = page.getByRole("region", { name: "机器人工作清单" });
    await list.getByText("找任务").click();
    await list.getByText("联调接口").click();
    await list.getByLabel("跟进条件").selectOption("accepted");
    await list.getByPlaceholder("留空只提醒", { exact: false }).fill("根据接口整理客户端核对清单");
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await screenshot(app, "studio", "bot-employee-after", page);
    await list.getByText("授权验收后开工").click();
    await expect(list.getByText("停止跟进")).toBeVisible();
    const autonomous = (enabled: boolean) => studio.api<StudioBot>("PUT", `/api/bots/${assistant.id}`, { changes: { preferences: {
      allowGroupAsk: true, inactiveDays: 7, notifications: { approval: false, completed: false, failed: false }, autonomousWork: enabled,
    } } });
    const rows = async () => (await studio.api<BotWorkBoard>("GET", `/api/bots/${assistant.id}/work`)).cards;
    expect((await autonomous(false)).preferences?.autonomousWork).toBe(false);
    await studio.api("POST", `/api/tasks/${taskId}/workflow/user-review`, { resultId: result.id, accept: true, review: "同意" });
    await expect(list).toContainText("自主工作已关闭");
    expect((await rows()).filter(c => c.origin === "autonomous")).toHaveLength(0);
    expect((await autonomous(true)).preferences?.autonomousWork).toBe(true);
    await expect.poll(async () => (await rows()).filter(c => c.origin === "autonomous").length).toBe(1);
    await expect(page.getByRole("region", { name: "工作汇报" })).toContainText("已建立后续任务");
    await expect(list.getByText("后续任务", { exact: true })).toBeVisible();
    await list.getByText("后续任务", { exact: true }).click();
    const card = (await rows()).find(c => c.origin === "autonomous")!;
    expect((await firstSession(studio, card.taskId)).options.permission).toBe("read-only");
    expect(card.ownerId).toBe(assistant.id);
    expect(card.prerequisite).toMatchObject({ taskId, title: "联调接口", resultId: result.id, current: true });
  } finally { await studio.close(); }
});

test("a real local home turn can discover and follow by name, then assign while the original chat stays open", async () => {
  let projectId = "";
  let original = "";
  const request = "请独立整理客户端发布步骤";
  const outputs: string[] = [];
  const studio = await launchStudio({ mockScript: req => {
    if (req.afterToolOutput) {
      outputs.push(req.lastTool?.output ?? "");
      return { kind: "text", text: "本轮工具结果已收到" };
    }
    const tool = (name: string, args: unknown) => defaultScript({ ...req, lastUserText: `[[mcp: ${name} ${JSON.stringify(args)}]]` });
    if (req.lastUserText.includes("看看背包联调")) return tool("bot_work_find", { search: "背包联调" });
    if (req.lastUserText.includes("这张卡变动时告诉我")) return tool("bot_work_follow", { taskId: original, when: "change" });
    if (req.lastUserText.includes(request) && req.tools.some(name => name.endsWith("bot_work_start")))
      return tool("bot_work_start", { workspaceId: projectId, title: "整理发布步骤", request });
    return { kind: "text", text: "正在整理独立任务" };
  } });
  const { page } = studio;
  try {
    projectId = (await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Jellybean") })).id;
    const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "助理小青", purpose: "跟进项目", memory: "", profileId: "codex-mock", workspaceId: projectId, enabled: true,
      preferences: { directWork: true, inactiveDays: 7, allowGroupAsk: true, notifications: { approval: false, completed: false, failed: false } } });
    original = (await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "背包联调", workspaceId: projectId, column: "doing" })).task.id;
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    const input = page.getByRole("textbox", { name: "输入消息", exact: true });
    const send = async (message: string, n: number) => {
      await input.fill(message);
      await page.getByRole("button", { name: "发送", exact: true }).click();
      await expect(page.getByText("本轮工具结果已收到", { exact: true })).toHaveCount(n, { timeout: 15000 });
    };
    const cards = async () => (await studio.api<BotWorkBoard>("GET", `/api/bots/${bot.id}/work`)).cards;
    await send("帮我看看背包联调", 1);
    expect(outputs[0]).toContain(original);
    expect(await cards()).toHaveLength(0);
    await send("这张卡变动时告诉我", 2);
    expect(await cards()).toMatchObject([{ taskId: original, follow: { state: "watching" } }]);
    await send(request, 3);
    expect(outputs[2]).toContain("taskId");
    const assigned = (await cards()).filter(c => c.origin === "assigned");
    expect(assigned).toHaveLength(1);
    expect(assigned[0]?.sourceItemId).toBeTruthy();
    await studio.api("POST", `/api/tasks/${original}/notes`, { text: "已完成接口核对，下一步验证旧存档。" });
    await expect(page.getByRole("region", { name: "工作汇报" })).toContainText("下一步验证旧存档");
    await expect(input).toBeEditable();
    await screenshot(studio.app, "studio", "bot-employee-chat", page);
  } finally { await studio.close(); }
});
