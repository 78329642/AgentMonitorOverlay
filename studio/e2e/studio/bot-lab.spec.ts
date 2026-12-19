import { expect, test } from "@playwright/test";
import type { BotRequest, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function prepare(studio: Studio) {
  const { page, app } = studio;
  const bot = (name: string, profileId: string, purpose: string, avatar: string) =>
    studio.api<StudioBot>("POST", "/api/bots", { name, profileId, purpose, avatar, memory: "", workspaceId: null, enabled: true });
  const mint = await bot("薄荷", "codex-mock", "交互设计", "mascot:B1");
  await bot("小紫", "codex-mock", "可用性检查", "mascot:A1");
  await bot("青柠", "claude-mock", "审查代码", "mascot:D1");
  const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Garden") });
  const task = async (title: string) => (await studio.api<{task:Task}>("POST", "/api/tasks", { title, workspaceId: project.id, description:"检查两种主题下的文字对比度" })).task;
  const first = await task("核对登录按钮"), second = await task("测试深色主题");
  const card = (t:Task) => page.getByTestId("task-card").filter({hasText:t.title});
  await expect(card(second)).toBeVisible();
  const source = page.getByTestId("bots-nav").getByRole("button",{name:mint.name,exact:true});
  const panel = page.getByTestId("bot-action");
  const shot = (name:string) => screenshot(app, "studio", "lab-" + name, page);
  const btn = (name: string | RegExp) => panel.getByRole("button",{name,exact:typeof name==="string"});
  const open = async () => {
    await source.click({button:"right"});
    await page.getByText("机器人工位…",{exact:true}).click();
    await expect(btn("概览")).toBeVisible();
  };
  const close = async () => { await page.keyboard.press("Escape"); await expect(panel).toBeHidden(); };
  const requests = () => studio.api<BotRequest[]>("GET","/api/bot-requests");
  return { page, mint, panel, source, open, close, btn, shot, requests, card, first, second };
}

test("merged station entries keep work, history, memory and growth features reachable", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, open, btn, panel, shot } = await prepare(studio);
    await open();

    await btn("工作").click();
    for (const label of ["工作清单", "执行记录", "请求记录", "自动化"]) await expect(btn(label)).toBeVisible();
    await btn("工作清单").click();
    await expect(panel.getByRole("region", { name: "机器人工作清单" })).toBeVisible();
    await shot("merged-work-entries");
    await btn("执行记录").click();
    await expect(panel.getByTestId("bot-desk")).toBeVisible();
    await btn("请求记录").click();
    await expect(panel.getByText("暂无请求记录")).toBeVisible();
    await btn("概览").click();
    await expect(btn("记忆管理")).toBeVisible();
    await expect(btn("邀请协作")).toBeVisible();
    await btn("资料与记忆").click();
    for (const label of ["资料目录", "记忆管理", "资料收集"]) await expect(btn(label)).toBeVisible();
    await btn("协作").click();
    for (const label of ["邀请协作", "群组"]) await expect(btn(label)).toBeVisible();
    await expect(btn("带我看")).toHaveCount(0);
    await shot("merged-collaboration-entries");
    await btn("设置").click();
    for (const label of ["机器人配置", "接收与接单"]) await expect(btn(label)).toBeVisible();
    await expect(btn("玩法开关")).toHaveCount(0);
    await btn("成长").click();
    const growth = panel.getByTestId("bot-growth");
    for (const label of ["装备", "孵化", "拜师", "家谱"]) await expect(growth.getByRole("button", { name: new RegExp(label) })).toBeVisible();
    await expect(panel).not.toContainText(/许愿池|体检|探索地图|合作伙伴/);
    await shot("merged-growth-entries");
  } finally { await studio.close(); }
});

test("62–64, 69–70, 74, 76, 85 classify and preview a meal, confirm text memory, switch off and restore", async () => {
  const s = await launchStudio();
  try {
    const { page, panel, source, open, close, btn, shot, requests, card, first, second } = await prepare(s);
    await source.hover(); await page.mouse.down(); await card(first).hover(); await page.keyboard.down("Shift");
    await expect(page.locator(".bot-drag-preview strong")).toContainText("背包 1");
    await card(second).hover(); await expect(page.locator(".bot-drag-preview strong")).toContainText("背包 2");
    await shot("gather");
    await page.keyboard.up("Shift"); await page.mouse.up();
    await panel.locator(".lab-meal button").first().click();
    await expect(panel.getByLabel("引用内容 1")).toBeVisible();
    await panel.getByLabel("资料用途 1").selectOption({label:"需要检查"});
    await panel.getByLabel("附上对象定位").check();
    await shot("meal");
    await panel.getByLabel("加入工作契约").check();
    await panel.getByLabel("核对范围").fill("仅检查登录页，不修改其他界面");
    await panel.getByLabel("验收标准").fill("提供两种主题下的截图");
    await panel.getByLabel("加入交付包").check();
    await panel.getByLabel("验证证据").fill("已核对按钮间距");
    await panel.getByLabel("遗留问题").fill("窄屏需复测");
    await panel.locator(".bot-brief-preview summary").click();
    await expect(panel.locator(".bot-brief-preview")).toContainText("窄屏需复测");
    await expect(panel.locator(".bot-brief-preview")).toContainText("需要检查");
    await panel.locator(".bot-brief-foot").scrollIntoViewIfNeeded(); await shot("contract"); await close();
    const feed = (type:string) => source.evaluate((el,t)=>{
      const dataTransfer = new DataTransfer(); dataTransfer.setData("text/plain","界面验收需要同时检查明暗主题。");
      el.dispatchEvent(new DragEvent(t,{dataTransfer,bubbles:true,cancelable:true}));
    },type);
    await feed("dragover"); await expect(page.locator(".robot-desktop-hint")).toContainText("64"); await shot("feed");
    await feed("drop"); await panel.locator(".bot-brief-doc summary").click();
    await panel.getByLabel("引用内容 1").fill("界面验收需要检查明暗主题与键盘焦点。");
    await shot("food"); await btn("70 存入记忆").click();
    await expect(panel.getByLabel("新增记忆")).toHaveValue("界面验收需要检查明暗主题与键盘焦点。");
    await btn("预览记忆").click(); await shot("vault"); await btn("确认追加记忆").click();
    await expect(panel).toContainText("已追加到长期记忆"); await close();
    await open(); await btn("设置").click(); await panel.getByText("拖拽与取材", { exact: true }).click();
    await panel.getByText("拖文字喂给机器人",{exact:false}).click(); await shot("switches"); await close();
    await feed("dragover"); await expect(page.locator(".robot-desktop-hint")).toHaveCount(0);
    await open(); await btn("设置").click(); await panel.getByText("拖拽与取材", { exact: true }).click();
    await expect(panel.getByRole("checkbox", { name: /拖文字喂给机器人/ })).toBeVisible();
    expect(await requests()).toHaveLength(0);
  } finally { await s.close(); }
});

test("retired wish, health, map and tour tools stay out of the station",async()=>{
  const s = await launchStudio();
  try {
    const { page, open, btn, panel, source, shot, requests } = await prepare(s);
    await open();
    await expect(panel).not.toContainText(/许愿池|保存愿望|开始体检|探索地图|带我看|记忆保险箱/);
    await btn("资料与记忆").click(); await btn("资料收集").click();
    await expect(panel.getByLabel("资料内容")).toBeVisible();
    await panel.getByLabel("资料名称").fill("本地验收笔记");
    await panel.getByLabel("资料内容").fill("先核对暗色主题，再检查键盘焦点。");
    await btn("加入资料收集").click();
    await expect(panel.getByText("本地验收笔记")).toBeVisible();
    await shot("materials");
    await btn("存入记忆").click();
    await expect(panel.getByLabel("新增记忆")).toHaveValue("先核对暗色主题，再检查键盘焦点。");
    await btn("预览记忆").click();
    await expect(panel.getByText(/保存后的全文/)).toBeVisible();
    await btn("确认追加记忆").click();
    await expect(panel).toContainText("已追加到长期记忆");
    await btn("资料与记忆").click(); await btn("资料收集").click();
    await btn("带入聊天").click();
    await expect(page.getByRole("textbox", { name: "聊天消息" })).toContainText("先核对暗色主题");
    expect(await requests()).toHaveLength(0);
  } finally { await s.close(); }
});

test("collaboration invites selected members once and keeps the group view separate",async()=>{
  const s = await launchStudio({mockScript:()=>({kind:"text",text:"建议加测键盘焦点。"})});
  try {
    const { open, btn, panel, shot, requests } = await prepare(s);
    await open(); await btn("协作").click(); await btn("邀请协作").click();
    await panel.getByLabel("协作内容").fill("请核对登录按钮的键盘焦点。");
    await panel.getByLabel("青柠", { exact: true }).check();
    await shot("invite"); expect(await requests()).toHaveLength(0);
    await btn("确认邀请").click();
    await expect(panel).toContainText("已邀请 1 位机器人");
    await expect.poll(async () => (await requests()).length).toBe(1);
    await shot("invite-sent");
    await btn("返回草稿").click();
    await btn("群组").click();
    await expect(panel.getByLabel("群组名称")).toBeVisible();
    expect(await requests()).toHaveLength(1);
  } finally { await s.close(); }
});
