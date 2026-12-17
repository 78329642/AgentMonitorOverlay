import { expect, test } from "@playwright/test";
import type { Session, StateSnapshot, StudioBot, Task, Topic } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

const createBot = (studio: Studio, name: string) => studio.api<StudioBot>("POST", "/api/bots", {
  name, purpose: "检查排版", memory: "", profileId: "codex-mock", workspaceId: null, enabled: true,
});
async function collect(studio: Studio, name: string, first: Task, next?: Task) {
  const { page } = studio;
  const card = (task: Task) => page.getByTestId("task-card").filter({ hasText: task.title });
  await page.getByTestId("bots-nav").getByRole("button", { name, exact: true }).hover();
  await page.mouse.down();
  await card(first).hover();
  if (next) {
    await page.keyboard.down("Shift");
    await expect(page.locator(".bot-drag-preview small")).toContainText("已收集");
    await card(next).hover();
    await expect(page.locator(".bot-drag-preview strong")).toContainText("背包 2");
    await page.keyboard.up("Shift");
  }
  await page.mouse.up();
  const panel = page.getByTestId("bot-action");
  await expect(panel.locator(".bot-brief-doc")).toHaveCount(next ? 2 : 1);
  return panel;
}

test("16 a lead and its descendant require an explicit choice before either roster changes", async () => {
  const studio = await launchStudio();
  try {
    const { page } = studio;
    const bot = await createBot(studio, "薄荷");
    const topic = await studio.api<Topic>("POST", "/api/topics", { title: "界面检查" });
    const create = async (title: string, flags: Partial<Task>) => (await studio.api<{ task: Task }>("POST", "/api/tasks", { title, topicId: topic.id, ...flags })).task;
    const lead = await create("统筹验收", { lead: true, leadMode: "local" });
    const worker = await create("检查按钮", { managerTaskId: lead.id });
    await page.getByTestId("board-fold-leads").uncheck();
    const panel = await collect(studio, bot.name, worker, lead);
    const join = panel.getByRole("button", { name: "加入任务", exact: true });
    const confirm = panel.getByRole("button", { name: /确认加入/ });
    const rosters = async () => {
      const state = await studio.api<StateSnapshot>("GET", "/api/state");
      return [lead, worker].map(t => state.tasks.find(task => task.id === t.id)?.capabilityBots?.map(ref => ref.id) ?? []);
    };
    await join.click();
    await expect(panel.getByText("上下级冲突")).toHaveCount(2);
    await expect(confirm).toBeDisabled();
    expect(await rosters()).toEqual([[], []]);
    await screenshot(studio.app, "studio", "bot-batch-conflict", page);
    await panel.getByRole("checkbox", { name: /统筹验收/ }).uncheck();
    await expect(confirm).toHaveText("确认加入 · 1");
    await confirm.click();
    await expect(panel).toContainText("已加入 1 项");
    expect(await rosters()).toEqual([[], [bot.id]]);
    await panel.getByRole("button", { name: "完成", exact: true }).click();
    await collect(studio, bot.name, lead);
    await join.click();
    await expect(panel).toContainText("已参与下级任务");
    await expect(confirm).toBeDisabled();
  } finally { await studio.close(); }
});

async function team(studio: Studio) {
  const mint = await createBot(studio, "薄荷"), plum = await createBot(studio, "小紫");
  const { task } = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "核对标题留白" });
  await studio.api("POST", "/api/bot-groups", { name: "排版小队", memberIds: [mint.id, plum.id] });
  const panel = await collect(studio, "排版小队", task);
  return { panel, mint, plum, task };
}

test("21 a missing unsent member stays visible and prevents partial fan-out", async () => {
  const studio = await launchStudio();
  try {
    const { panel, mint, plum } = await team(studio);
    await studio.api("DELETE", "/api/bots/" + mint.id);
    await expect(panel).toContainText("成员已移除");
    await expect(panel).toContainText("待发送成员已暂停、移除或关闭接收消息");
    await expect(panel.getByRole("button", { name: "发送给 2 位机器人" })).toBeDisabled();
    expect(await studio.api("GET", "/api/bots/" + plum.id + "/chats")).toEqual([]);
  } finally { await studio.close(); }
});

test("21 retry a lost receipt after the successful first member pauses and is removed, without a duplicate turn", async () => {
  const studio = await launchStudio({ mockScript: () => ({ kind: "text", text: "标题间距合适。" }) });
  try {
    const { page } = studio;
    const { panel, mint, plum, task } = await team(studio);
    const posted: { botId: string; id: string }[] = [];
    page.on("request", request => {
      const match = /\/api\/bots\/([^/]+)\/chat$/.exec(request.url());
      if (match && request.method() === "POST") posted.push({ botId: match[1]!, id: request.postDataJSON().id });
    });
    await page.route("**/api/bots/" + plum.id + "/chat", async route => {
      await route.fetch();
      await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "模拟丢失回执" } } });
    }, { times: 1 });
    await panel.getByRole("button", { name: "发送给 2 位机器人" }).click();
    await expect(panel).toContainText("模拟丢失回执", { timeout: 30000 });
    const chats = (bot: StudioBot) => studio.api<Session[]>("GET", "/api/bots/" + bot.id + "/chats");
    const turns = () => studio.mock!.requests.filter(req => req.lastUserText.includes(task.title));
    await expect.poll(() => turns().length, { timeout: 30000 }).toBe(2);
    await expect.poll(async () => (await chats(mint)).map(chat => chat.status), { timeout: 30000 }).toEqual([expect.stringMatching(/^(completed|idle)$/)]);
    const retry = panel.getByRole("button", { name: "发送给 1 位机器人" });
    await studio.api("PATCH", "/api/bots/" + mint.id, { enabled: false });
    await expect(page.getByTestId("bots-nav").locator('[data-bot-id="' + mint.id + '"]')).toHaveAttribute("data-paused", "true");
    await expect(retry).toBeEnabled();
    await studio.api("DELETE", "/api/bots/" + mint.id);
    await expect(panel).toContainText("成员已移除 · 已送达");
    await expect(retry).toBeEnabled();
    await screenshot(studio.app, "studio", "bot-batch-retry", page);
    await retry.click();
    await expect(panel.getByRole("button", { name: "已送达", exact: true })).toBeDisabled();
    expect(posted.map(row => row.botId)).toEqual([mint.id, plum.id, plum.id]);
    expect(posted[2]!.id).toBe(posted[1]!.id);
    expect(await chats(plum)).toHaveLength(1);
    expect(turns()).toHaveLength(2);
  } finally { await studio.close(); }
});
