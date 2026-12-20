import { expect, test, type Locator } from "@playwright/test";
import { taskCardSize, type CanvasDoc, type StateSnapshot, type StudioBot, type Task, type Topic, type Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function setup(studio: Studio) {
  const { page } = studio;
  const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "薄荷", purpose: "复核", memory: "", profileId: "claude-mock", workspaceId: null, enabled: true });
  const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("alpha") });
  const topic = await studio.api<Topic>("POST", "/api/topics", { title: "上线检查", workspaceIds: [project.id] });
  const source = page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true });
  const start = async () => { await source.hover(); await page.mouse.down(); };
  const hint = page.locator(".bot-drag-preview small");
  const panel = page.getByTestId("bot-action");
  const view = page.getByTestId("canvas-viewport");
  const nav = page.getByTestId(`scope-topic-${topic.title}`);
  const state = () => studio.api<StateSnapshot>("GET", "/api/state");
  const canvas = () => studio.api<CanvasDoc>("GET", `/api/topics/${topic.id}/canvas`);
  const open = async () => {
    await nav.click();
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await expect(view).toBeVisible();
    await page.getByRole("button", { name: "复位", exact: true }).click();
  };
  const inspect = async (target: Locator, instruction: string, title: string) => {
    await start();
    await target.hover();
    await expect(hint).toContainText(instruction);
    await expect(page.locator(".bot-flight-frame[data-bot-over]")).toBeVisible();
    await page.mouse.up();
    await expect(panel).toContainText(title);
    await expect(panel).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  };
  const draft = async () => {
    await start();
    const rect = (await view.boundingBox())!;
    const x = Math.floor(rect.x + rect.width * .46), y = Math.floor(rect.y + rect.height * .64);
    await page.mouse.move(x, y, { steps: 8 });
    await expect(hint).toContainText("松手在此新建任务");
    await page.mouse.up();
    await expect(page.getByLabel("第一句话")).toBeVisible();
    await expect(panel).toBeHidden();
    return { x, y };
  };
  return { bot, project, topic, nav, start, hint, panel, state, canvas, open, inspect, draft };
}

test("bot surfaces distinguish topic, task card, note and canvas and never dispatch on hover or cancel", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    const { project, bot, topic, nav, start, hint, panel, state, canvas, open, inspect } = await setup(studio);
    const { task } = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "核对按钮间距", workspaceId: project.id, topicId: topic.id });
    await studio.api("PUT", `/api/tasks/${task.id}/canvas`, { onCanvas: true });
    const doc = await canvas();
    await studio.api("PUT", `/api/topics/${topic.id}/canvas`, { ...doc, nodes: [
      ...doc.nodes.map(node => ({ ...node, pos: { x: 70, y: 100 } })),
      { id: "memo", kind: "note", text: "核对亮色主题", pos: { x: 70, y: 280 }, groupId: null },
    ] });
    const before = await canvas();
    const card = page.getByTestId("task-card").filter({ hasText: task.title });
    await expect(card).toBeVisible();
    await start();
    await nav.hover();
    await expect(hint).toContainText("松手梳理专题");
    await card.hover();
    await expect(hint).toContainText("松手安排任务");
    await screenshot(app, "studio", "bot-board-hover", page);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(panel).toBeHidden();
    await expect(page.locator(".bot-flight-frame")).toHaveCount(0);
    await inspect(card, "松手安排任务", task.title);
    await inspect(nav, "松手梳理专题", topic.title);
    await open();
    await inspect(page.getByTestId("canvas-card"), "松手安排任务", task.title);
    await inspect(page.getByTestId("canvas-note"), "松手整理便签", "画布便签");
    const view = (await page.getByTestId("canvas-viewport").boundingBox())!;
    await start();
    await page.mouse.move(view.x + 45, view.y + 85);
    await page.keyboard.down("Control");
    for (const [x, y] of [[45, 85], [340, 85], [340, 390], [45, 390], [45, 85]] as const) {
      await page.mouse.move(view.x + x, view.y + y, { steps: 8 });
    }
    await expect(hint).toContainText("松手核对圈选 · 2 份");
    await expect(page.locator(".canvas-bot-hint")).toBeVisible();
    await screenshot(app, "studio", "bot-canvas-loop", page);
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect(panel).toContainText(task.title);
    await expect(panel).toContainText("画布便签");
    await expect(page.locator(".canvas-bot-hint")).toBeHidden();
    expect((await state()).tasks.find(t => t.id === task.id)?.capabilityBots ?? []).toEqual([]);
    await panel.getByRole("button", { name: "加入任务", exact: true }).click();
    await expect(panel).toContainText("其他资料不参与此操作");
    await panel.getByRole("button", { name: "确认加入 · 1" }).click();
    await expect(panel).toContainText("已加入 1 项");
    await panel.getByRole("button", { name: "完成", exact: true }).click();
    await expect(panel).toBeHidden();
    expect(await canvas()).toEqual(before);
    expect((await state()).tasks.find(t => t.id === task.id)?.capabilityBots).toEqual([{ id: bot.id, name: bot.name }]);
    expect(await studio.api("GET", "/api/bot-requests")).toEqual([]);
  } finally { await studio.close(); }
});

test("bot on canvas starts a draft at the scaled drop point and respects project restrictions", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    const { project, bot, topic, open, state, canvas, draft, inspect } = await setup(studio);
    const other = await studio.api<StudioBot>("POST", "/api/bots", { name: "阿橙", purpose: "检查", memory: "", profileId: "claude-mock", workspaceId: null, enabled: true });
    await studio.api("PATCH", `/api/workspaces/${project.id}`, { allowedBotIds: [other.id] });
    await open();
    await draft();
    const participants = page.getByRole("group", { name: "参与机器人" });
    await expect(participants).toBeHidden();
    await expect(page.getByRole("alert").filter({ hasText: "当前项目不可用" })).toBeVisible();
    await studio.api("PATCH", `/api/workspaces/${project.id}`, { allowedBotIds: [bot.id] });
    await page.getByTestId("back").click();
    await page.getByRole("button", { name: "缩小", exact: true }).click();
    await expect(page.getByTestId("zoom-label")).toHaveText("83%");
    const world = (await page.getByTestId("canvas-world").boundingBox())!;
    const drop = await draft();
    await expect(page.getByTestId("draft-topic-pick")).toContainText(topic.title);
    await expect(page.getByTestId("draft-project-pick")).toContainText("alpha");
    await expect(participants).toContainText(bot.name);
    expect((await state()).tasks.filter(t => t.topicId === topic.id)).toHaveLength(0);
    await page.getByLabel("第一句话").fill("按图检查间距");
    await screenshot(app, "studio", "bot-canvas-draft", page);
    await page.getByTestId("draft-start").click();
    await expect(page.getByTestId("thread-head")).toBeVisible();
    const created = (await state()).tasks.find(t => t.topicId === topic.id)!;
    expect(created.capabilityBots).toEqual([{ id: bot.id, name: bot.name }]);
    const card = (await canvas()).nodes.find(n => n.kind === "task" && n.taskId === created.id)!;
    const size = taskCardSize({}, created);
    expect(Math.abs(world.x + world.width * (card.pos.x + size.w / 2) - drop.x)).toBeLessThan(2);
    expect(Math.abs(world.y + world.height * (card.pos.y + size.h / 2) - drop.y)).toBeLessThan(2);
    const title = page.getByTestId("thread-head").locator(".thread-title");
    await inspect(title, "松手引用会话信息", (await title.innerText()).trim());
    expect(await studio.api("GET", "/api/bot-requests")).toEqual([]);
  } finally { await studio.close(); }
});

test("dropping into another topic leaves the existing draft untouched", async () => {
  const studio = await launchStudio();
  try {
    const { page } = studio;
    const { open, draft } = await setup(studio);
    await page.getByRole("button", { name: "+ 新任务" }).click();
    await page.getByLabel("第一句话").fill("保留的草稿内容");
    await page.getByTestId("back").click();
    await open();
    await draft();
    await expect(page.getByRole("alert").filter({ hasText: "已原样保留" })).toBeVisible();
    await expect(page.getByLabel("第一句话")).toHaveText("保留的草稿内容");
    await expect(page.getByTestId("draft-topic-pick")).toContainText("不选");
    await expect(page.getByRole("group", { name: "参与机器人" })).toBeHidden();
  } finally { await studio.close(); }
});
