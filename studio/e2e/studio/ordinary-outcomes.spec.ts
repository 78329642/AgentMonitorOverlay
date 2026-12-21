import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import type { OutcomePreview, OutcomeVersion, Session, StateSnapshot, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("new bot requires explicit separate permission, then files ordinary work once without formal review", async () => {
  const studio = await launchStudio();
  const { app, page } = studio;
  try {
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("ShopStudio") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", {
      name: "商城开发助手", purpose: "开发商城并修复问题", memory: "", profileId: "codex-mock", workspaceId: ws.id, enabled: true,
    });
    await studio.api<Session>("POST", `/api/bots/${bot.id}/home`, {});
    const tasks = async () => (await studio.api<StateSnapshot>("GET", "/api/state")).tasks.filter(t => t.workspaceId === ws.id && !t.botId && !t.archivedAt);
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    const input = page.getByRole("textbox", { name: "输入消息", exact: true });
    const send = async (text: string) => { await input.fill(text); await input.press("Enter"); };
    await expect(input).toBeVisible();
    await expect(page.locator(".bot-home-work-bar")).toHaveCount(0);
    await expect(page.getByLabel("主聊天模式", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("开工项目", { exact: true })).toHaveCount(0);
    await input.fill("只讨论商城功能，不要建卡");
    await expect(page.locator(".bot-home-work-hint")).toHaveCount(0);
    await screenshot(app, "studio", "bot-home-content-only", page);
    await input.press("Enter");
    await expect(input).toHaveText("");
    await expect(page.getByText(/MOCK: 只讨论商城功能/).first()).toBeVisible();
    expect(await tasks()).toHaveLength(0);
    const draft = "请修复登录按钮";
    await input.fill(draft);
    await expect(page.locator(".bot-home-work-bar")).toHaveCount(0);
    await screenshot(app, "studio", "bot-home-intent", page);
    await input.press("Enter");
    const confirm = page.locator(".bot-home-work-dialog");
    await expect(confirm).toContainText(draft);
    await expect(confirm).toContainText(ws.name);
    await screenshot(app, "studio", "bot-home-first", page);
    await confirm.getByText("取消", { exact: true }).click();
    await expect(input).toHaveText(draft);
    expect(await tasks()).toHaveLength(0);
    await send(draft);
    await expect(confirm.getByText("确认建卡并带队")).toHaveCount(0);
    await confirm.getByText("确认建卡并开工", { exact: true }).click();
    await expect.poll(async () => (await tasks()).length).toBe(1);
    const original = (await tasks())[0]!;
    expect(original.holderBot?.id).toBe(bot.id);
    expect(original.finalDelivery).toBeUndefined();
    await expect(input).toHaveText("");
    await input.fill("请修复结算图标");
    await expect(page.locator(".bot-home-work-hint")).toContainText("发送后新建普通任务并开工");
    await send("请开发一套完整的商城系统");
    await expect(confirm.getByText("确认建卡并带队")).toBeVisible();
    await expect(confirm.getByText("确认建卡并开工")).toHaveCount(0);
    await expect(confirm.getByText("选择工作方式")).toHaveCount(0);
    await screenshot(app, "studio", "bot-home-lead-permission", page);
    await confirm.getByText("取消", { exact: true }).click();
    expect(await tasks()).toHaveLength(1);
    await page.getByRole("button", { name: "机器人设置", exact: true }).click();
    await page.getByRole("button", { name: "工作范围与自主工作" }).click();
    const revoke = page.getByRole("button", { name: /撤销授权 .*独立开工/ });
    await expect(revoke).toHaveCount(1);
    await revoke.click();
    await expect(revoke).toHaveCount(0);
    await page.keyboard.press("Escape");
    if (await page.getByTestId("bot-action").isVisible()) await page.keyboard.press("Escape");
    await expect(page.getByTestId("bot-action")).toHaveCount(0);
    await send("请修复结算图标");
    await expect(confirm.getByText("确认建卡并开工")).toBeVisible();
    await confirm.getByText("取消", { exact: true }).click();
    await expect.poll(async () => (await tasks())[0]?.column, { timeout: 20_000 }).toBe("review");
    await studio.api("PATCH", `/api/tasks/${original.id}`, { column: "done" });
    expect((await tasks())[0]?.column).toBe("done");
    await page.getByTestId("scope-all").click();
    await page.locator(`[data-testid="task-card"][data-task-id="${original.id}"]`).click();
    await expect(page.getByTestId("task-delivery-review-open")).toHaveCount(0);
    const closed = page.locator(".ordinary-complete-notice");
    await expect(closed).toBeVisible();
    await send("上次为什么会出错？");
    await expect.poll(async () => {
      const s = (await studio.api<StateSnapshot>("GET", "/api/state")).sessions.find(row => row.taskId === original.id);
      return s ? (await studio.api<Array<{ type: string; state: string }>>("GET", `/api/sessions/${s.id}/items`))
        .filter(i => i.type === "turn" && i.state === "completed").length : 0;
    }).toBeGreaterThanOrEqual(2);
    expect((await tasks())[0]?.column).toBe("done");
    await screenshot(app, "studio", "bot-ordinary-complete", page);
    await closed.getByText("继续修改").click();
    await expect.poll(async () => (await tasks())[0]?.column).toBe("doing");
  } finally { await studio.close(); }
});

test("stopping from the bot chat retains the card and never reports an interrupted turn as ready", async () => {
  const studio = await launchStudio({ mockScript: () => ({ kind: "text", text: "检查登录按钮的点击事件。".repeat(75), chunks: 200, delayMs: 230 }) });
  const { app, page } = studio;
  try {
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Login") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", {
      name: "登录界面助手", purpose: "处理登录报错", memory: "", profileId: "codex-mock", workspaceId: ws.id, enabled: true,
    });
    await studio.api("POST", `/api/bots/${bot.id}/home`, {});
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    const input = page.getByRole("textbox", { name: "输入消息", exact: true });
    await input.fill("请修复登录按钮");
    await input.press("Enter");
    await page.getByRole("button", { name: "确认建卡并开工" }).click();
    const card = page.locator(".turn-work-card").filter({ hasText: "登录按钮" });
    await card.getByRole("button", { name: "停止执行" }).click();
    await expect(card).toContainText("保留任务");
    await screenshot(app, "studio", "bot-stop-assignment", page);
    await card.getByRole("button", { name: "确认", exact: true }).click();
    await expect(card).toContainText("已中断", { timeout: 12000 });
    // Wait beyond the Host's 4s settle timer so a transient idle state cannot mask a false receipt.
    await page.waitForTimeout(4500);
    await expect(card).toContainText("已中断");
    const original = (await studio.api<StateSnapshot>("GET", "/api/state")).tasks.filter(t => t.holderBot?.id === bot.id);
    expect(original).toHaveLength(1);
    expect(original[0]?.column).toBe("doing");
    await expect(card).not.toContainText("待审阅");
  } finally { await studio.close(); }
});

test("task outcomes and project library share a conclusion and reference it without sending or creating a task", async () => {
  const studio = await launchStudio();
  const { app, page } = studio;
  try {
    const makeProject = (name: string) => studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace(name) });
    const ws = await makeProject("商城项目"), other = await makeProject("另一个项目");
    const create = (title: string, workspaceId: string) => studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
      title, workspaceId, firstSession: { profileId: "codex-mock", text: "检查界面布局。" },
    });
    const original = await create("购买请求排查", ws.id);
    const next = await create("修正购买按钮", ws.id);
    await create("其他项目不能引用", other.id);
    await page.getByTestId("scope-all").click();
    await page.getByTestId("task-card").filter({ hasText: original.task.title }).click();
    await page.getByTestId("sidebar-outcomes").click();
    const side = page.getByRole("region", { name: "任务成果" });
    await side.getByText("保存结论", { exact: true }).click();
    const title = "重复购买的原因";
    await side.getByLabel("标题", { exact: true }).fill(title);
    await side.getByLabel("结论", { exact: true }).fill("重新打开商城时重复注册了回调。");
    await side.getByText("保存到成果", { exact: true }).click();
    await expect(side.locator(".outcome-library-row").filter({ hasText: title })).toHaveCount(1);
    await screenshot(app, "studio", "task-outcome-sidebar", page);
    await side.getByText("项目成果库", { exact: true }).click();
    const lib = page.getByRole("dialog", { name: "项目成果库" });
    await lib.getByLabel("成果类型").selectOption("结论");
    await lib.getByLabel("搜索成果").fill("重复购买");
    await expect(lib.locator(".outcome-library-row")).toHaveCount(1);
    await screenshot(app, "studio", "project-outcomes", page);
    await lib.locator(".outcome-library-row").first().click();
    const preview = page.getByRole("dialog", { name: "成果预览" });
    await expect(preview).toContainText("重复注册了回调");
    await preview.getByText("引用到任务草稿").click();
    await expect(preview.getByLabel("目标任务")).not.toContainText("其他项目不能引用");
    await preview.getByLabel("目标任务").selectOption(next.session.id);
    await screenshot(app, "studio", "project-outcome-cite", page);
    const messages = () => studio.api<unknown[]>("GET", `/api/sessions/${next.session.id}/items`);
    const before = await messages();
    await preview.getByText("放入草稿").click();
    await preview.getByText("打开草稿").click();
    await expect(page.getByRole("textbox", { name: "输入消息", exact: true })).toContainText("重复购买");
    expect((await messages()).length).toBe(before.length);
    expect((await studio.api<StateSnapshot>("GET", "/api/state")).tasks.filter(t => t.workspaceId === ws.id && !t.botId)).toHaveLength(2);
  } finally { await studio.close(); }
});

test("a cleared snapshot draft releases its version across reload, but a sent reference stays protected", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const folder = studio.workspace("DraftReference");
    writeFileSync(join(folder, "设计.md"), "草稿引用的固定版本");
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: folder });
    const create = (title: string) => studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
      title, workspaceId: ws.id, firstSession: { profileId: "codex-mock", text: "请先阅读。" },
    });
    const source = await create("设计草稿");
    const target = await create("页面实现");
    const pending = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "未开始的实现", workspaceId: ws.id, column: "todo" });
    const file = await studio.api<OutcomePreview>("POST", "/api/outcomes/preview", {
      taskId: source.task.id, sessionId: source.session.id, path: "设计.md",
    });
    const freeze = async (reason: string) => studio.api<OutcomeVersion>("POST", "/api/outcomes/choose", {
      source: file.source, revision: file.revision, decision: "reject", reason, keep: "",
    });
    const first = await freeze("第一份");
    const cleanup = (id: string, revision?: string) => studio.api<{ blocked: boolean; revision: string }>("POST", "/api/outcomes/change", {
      taskId: source.task.id, versionId: id, action: "clean", revision,
    });
    const input = page.getByRole("textbox", { name: "输入消息", exact: true });
    const quote = async (targetId = target.session.id) => {
      await page.getByTestId("scope-all").click();
      await page.getByTestId("task-card").filter({ hasText: source.task.title }).first().click();
      await page.getByTestId("sidebar-outcomes").click();
      const side = page.getByRole("region", { name: "任务成果" });
      await side.locator(".outcome-library-row").filter({ hasText: "已否决" }).first().click();
      const preview = page.getByRole("dialog", { name: "成果预览" });
      await preview.getByText("引用到任务草稿").click();
      await preview.getByLabel("目标任务").selectOption(targetId);
      await preview.getByText("放入草稿").click();
      await preview.getByText("打开草稿").click();
      if (targetId !== pending.task.id) await expect(input).toContainText("草稿引用的固定版本");
    };
    await quote(pending.task.id);
    const pendingDraft = page.locator(".task-outcome-pending");
    await expect(pendingDraft).toContainText("任务草稿已引用成果");
    await expect(page.locator(".toast-close")).toHaveCount(0, { timeout: 12000 });
    await screenshot(app, "studio", "outcome-clear-before-start", page);
    expect((await cleanup(first.id)).blocked).toBe(true);
    await pendingDraft.getByRole("button", { name: "清空任务草稿" }).click();
    await expect(pendingDraft).toHaveCount(0);
    await expect.poll(async () => (await cleanup(first.id)).blocked).toBe(false);
    expect((await studio.api<StateSnapshot>("GET", "/api/state")).sessions.some(s => s.taskId === pending.task.id)).toBe(false);
    await quote();
    await expect(input).toContainText(first.id);
    expect((await cleanup(first.id)).blocked).toBe(true);
    await page.reload();
    await expect(input).toContainText(first.id);
    await input.fill("");
    await expect.poll(async () => (await cleanup(first.id)).blocked).toBe(false);
    const clear = await cleanup(first.id);
    expect((await cleanup(first.id, clear.revision)).blocked).toBe(false);

    const second = await freeze("第二份");
    await quote();
    await expect(input).toContainText(second.id);
    await screenshot(app, "studio", "outcome-draft-reference", page);
    await input.press("Enter");
    await expect(input).toHaveText("");
    await expect.poll(async () => (await studio.api<Array<{ type: string; text?: string }>>("GET", `/api/sessions/${target.session.id}/items`))
      .some(i => i.type === "user" && i.text?.includes(second.id))).toBe(true);
    await expect.poll(() => page.evaluate(() => localStorage.getItem("amo.outcomeDraftPins"))).toBeNull();
    expect((await cleanup(second.id)).blocked).toBe(true);
  } finally { await studio.close(); }
});
