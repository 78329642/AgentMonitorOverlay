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
    await open(); await btn("设置").click(); await btn("玩法开关").click();
    await panel.getByText("拖文字喂给机器人",{exact:false}).click(); await shot("switches"); await close();
    await feed("dragover"); await expect(page.locator(".robot-desktop-hint")).toHaveCount(0);
    await open(); await btn("设置").click(); await btn("玩法开关").click(); await btn("关闭全部新增玩法").click();
    await btn("工作").click(); await expect(btn("工作状态")).toHaveCount(0); await close();
    await open(); await btn("协作").click(); await expect(btn("协作交接")).toHaveCount(0);
    await btn("设置").click(); await btn("玩法开关").click(); await btn("全部开启").click(); await btn("协作").click();
    await expect(btn("协作交接")).toBeVisible();
    expect(await requests()).toHaveLength(0);
  } finally { await s.close(); }
});

test("65/93 bound route and spotlight, work history, wishes, health and map",async()=>{
  const s = await launchStudio({mockScript:()=>({kind:"text",text:"2 | 核对深色下的文字对比度\n1 | 检查按钮边距\n99 | 忽略这一行"})});
  try {
    const { page, open, btn, panel, source, shot, requests } = await prepare(s);
    await source.click({button:"right"}); await shot("menu"); await page.keyboard.press("Escape");
    await open(); await btn("协作").click(); await btn("带我看").click(); await shot("guide");
    await btn(/定位/).first().click(); const tour = page.getByTestId("lab-tour");
    await expect(tour).toBeVisible(); await page.keyboard.press("Escape");
    expect(await requests()).toHaveLength(0);
    await open(); await btn("协作").click(); await btn("带我看").click(); await btn(/发送标题/).click();
    await btn("按 AI 路线带看").click({timeout:30000});
    await expect(tour).toContainText("1 / 2"); await expect(tour).toContainText("核对深色");
    await shot("spot"); await tour.getByText("下一步").click(); await expect(tour).toContainText("检查按钮");
    await shot("next"); await tour.getByText("结束").click(); await expect(tour).toHaveCount(0);
    await open(); await btn("工作").click(); await expect(panel.getByLabel("工位会话")).toBeVisible();
    await shot("status"); await panel.getByText(/复制变更清单/).scrollIntoViewIfNeeded(); await shot("trace");
    await btn("资料与记忆").click(); await btn("记忆与工具").click(); await panel.getByLabel("新愿望").fill("希望能自动对比两种主题");
    await btn("保存愿望").click(); await expect(panel).toContainText("希望能自动对比"); await shot("wish");
    await btn(/88.*体检/).click(); await btn("开始体检").click(); await expect(panel).toContainText("Host 已响应"); await shot("health");
    await btn(/90.*探索地图/).click(); await expect(panel.getByLabel("探索会话")).toBeVisible(); await shot("map");
    expect(await requests()).toHaveLength(1);
  } finally { await s.close(); }
});

test("67, 71–73, 87 relay sends once per independent chat and only returns an edited reply on confirmation",async()=>{
  const s = await launchStudio({mockScript:()=>({kind:"text",text:"建议加测键盘焦点。"})});
  try {
    const { open, btn, panel, shot, requests } = await prepare(s);
    await open(); await btn("协作").click(); await btn("协作交接").click();
    await panel.getByLabel("协作内容").fill("请做一次可用性检查，重点核对登录按钮。"); await shot("recommend");
    await btn(/71.*交接/).click(); await panel.getByLabel("青柠",{exact:true}).check(); await shot("handoff");
    await btn(/72.*平行/).click(); await panel.getByLabel("青柠",{exact:true}).check(); await panel.getByLabel("小紫",{exact:true}).check();
    await shot("parallel"); expect(await requests()).toHaveLength(0); await btn("确认发送给 2 位").click();
    await expect(panel.locator(".duo-result")).toHaveCount(2,{timeout:35000}); await shot("pigeon"); await btn("返回草稿").click();
    await btn(/73.*对讲/).click(); await panel.getByLabel("小紫",{exact:true}).check(); await btn("确认发送给 1 位").click();
    await btn("准备回传").click({timeout:30000}); await panel.getByRole("textbox").fill("请补充键盘验收步骤。"); await shot("radio");
    expect(await requests()).toHaveLength(3); await btn("确认回传给薄荷").click();
    await expect.poll(async()=>(await requests()).find(r=>r.text==="请补充键盘验收步骤。")?.status,{timeout:30000}).toBe("completed");
    expect(await requests()).toHaveLength(4);
  } finally { await s.close(); }
});
