import { expect, test } from "@playwright/test";
import { DEFAULT_BOT_PREFERENCES, type BotGroup, type BotRequest, type StudioBot } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function createBot(studio: Studio, name: string, avatar: string, purpose: string, receiveMessages = true) {
  return studio.api<StudioBot>("POST", "/api/bots", { name, purpose, avatar, profileId: "codex-mock", workspaceId: null, memory: "", enabled: true,
    preferences: { ...DEFAULT_BOT_PREFERENCES, receiveMessages } });
}
async function duo(studio: Studio) {
  const { page } = studio;
  const first = await createBot(studio, "小紫", "mascot:A1", "设计交互流程，梳理用户体验。");
  const second = await createBot(studio, "薄荷", "mascot:B1", "复核边界条件和可行性。");
  const panel = page.getByTestId("bot-action");
  const row = (bot: StudioBot) => page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true });
  const open = async () => {
    await row(first).hover(); await page.mouse.down(); await row(second).hover();
    await expect(page.locator(".bot-drag-preview small")).toContainText("组队");
    await page.mouse.up();
    await expect(panel.locator(".bot-duo").first()).toBeVisible();
  };
  const requests = () => studio.api<BotRequest[]>("GET", "/api/bot-requests");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  return { first, second, panel, open, requests, button };
}

test("a centre drop previews the team, guards paused recipients, saves and reuses a group without sending", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { first, second, panel, open, requests, button } = await duo(studio);
    const third = await createBot(studio, "阿橙", "mascot:E1", "编写测试案例。");
    const quiet = await createBot(studio, "小蓝", "mascot:H1", "整理素材。", false);
    const groups = () => studio.api<BotGroup[]>("GET", "/api/bot-groups");
    await open();
    expect(await groups()).toHaveLength(0);
    const add = panel.getByLabel("添加小队成员");
    await expect(add.locator(`option[value="${quiet.id}"]`)).toBeDisabled();
    await add.selectOption(third.id);
    await expect(panel.locator(".duo-bio")).toHaveCount(3);
    await button("移出阿橙").click();
    const save = button("创建并打开群聊");
    await studio.api("PATCH", `/api/bots/${second.id}`, { enabled: false });
    await expect(save).toBeDisabled();
    await studio.api("PATCH", `/api/bots/${second.id}`, { enabled: true });
    await expect(save).toBeEnabled();
    await panel.getByLabel("小队名称").fill("体验复核小队");
    await screenshot(studio.app, "studio", "bot-duo-team", studio.page);
    await save.click();
    const group = studio.page.getByRole("region", { name: "Bot 群组" });
    await expect(group).toContainText("体验复核小队");
    expect((await groups())[0]?.memberIds).toEqual([first.id, second.id]);
    await open();
    await button("打开 体验复核小队").click();
    await expect(panel).toHaveCount(0);
    expect(await groups()).toHaveLength(1);
    expect(await requests()).toHaveLength(0);
  } finally { await studio.close(); }
});

const launch = () => launchStudio({ taskSidebar: false, mockScript: request => ({ kind: "text", text: request.lastUserText.includes("你是 小紫。") ? "添加可跳过的拖动演示。" : "首次拖动时仅标出可用区域。" }) });

test("blind entries use separate chats and a shared prompt, reveal on choice and restore without another send", async () => {
  const studio = await launch();
  try {
    const { panel, open, requests, button } = await duo(studio);
    await open();
    await button("盲选").click();
    await expect(button("发送盲选题")).toBeDisabled();
    await panel.getByLabel("讨论题目").fill("如何让第一次打开工作台的人学会拖动头像？");
    await panel.locator(".bot-duo summary").click();
    await expect(panel).toContainText("请勿署名");
    expect(await requests()).toHaveLength(0);
    await button("发送盲选题").click();
    const turns = panel.locator(".duo-turn");
    await expect(button("选 A 并揭晓")).toBeVisible({ timeout: 45_000 });
    await expect(turns).toHaveCount(2);
    await expect(panel.locator(".bot-duo")).not.toContainText(/小紫|薄荷/);
    const rows = await requests();
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text).toBe(rows[1]!.text);
    expect(new Set(rows.map(row => row.sessionId)).size).toBe(2);
    expect(rows.every(row => row.destination === "new")).toBe(true);
    await screenshot(studio.app, "studio", "bot-duo-blind", studio.page);
    const winning = await turns.first().locator(".duo-result").innerText();
    const winner = rows.find(row => row.result === winning)!.botName;
    await button("选 A 并揭晓").click();
    await expect(panel.locator(".duo-turn[data-winner]")).toContainText(winner);
    await expect(turns.first()).toContainText("1 轮中获选 1 次");
    await studio.page.keyboard.press("Escape");
    await open();
    await button("继续上次盲选").click();
    await expect(panel.locator(".duo-turn[data-winner]")).toContainText(winner);
    await expect(button("选 A 并揭晓")).toHaveCount(0);
    expect(await requests()).toHaveLength(2);
  } finally { await studio.close(); }
});

test("relay only sends edited text on handoff and debate follows the chosen side order", async () => {
  const studio = await launch();
  try {
    const { first, panel, open, requests, button } = await duo(studio);
    await open();
    await button("接力").click();
    await panel.getByLabel("讨论题目").fill("第一次打开工作台，应该演示拖动吗？");
    await button("发送第一棒").click();
    const next = panel.getByLabel("将发给薄荷的内容");
    await expect(next).toHaveValue(/添加可跳过的拖动演示/, { timeout: 45_000 });
    expect(await requests()).toHaveLength(1);
    await screenshot(studio.app, "studio", "bot-duo-relay", studio.page);
    await next.fill("只检查首次拖动的反馈。");
    await button("传给薄荷").click();
    const completed = panel.locator(".duo-turn[data-status=completed]");
    await expect(completed).toHaveCount(2, { timeout: 45_000 });
    expect((await requests()).find(row => row.botName === "薄荷")?.text).toBe("只检查首次拖动的反馈。");
    await button("返回组队").click();
    await button("正反辩论").click();
    await button("上移薄荷").click();
    await panel.getByLabel("讨论题目").fill("第一次使用应该直接播放演示。");
    // 模拟 Host 已经收到请求，工作台在收到回执前断线。重试只能产生原来的两次请求。
    await studio.page.route("**/api/bots/" + first.id + "/requests", async route => {
      await route.fetch();
      await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "模拟丢失回执" } } });
    }, { times: 1 });
    await button("发送辩题").click();
    await expect(panel).toContainText("模拟丢失回执", { timeout: 45_000 });
    await button("重试发送").click();
    await expect(completed).toHaveCount(2, { timeout: 45_000 });
    const debate = (await requests()).filter(row => row.text.includes("第一次使用应该直接播放演示"));
    expect(debate).toHaveLength(2);
    expect(debate.find(row => row.botName === "薄荷")?.text).toContain("正方，支持");
    expect(debate.find(row => row.botName === "小紫")?.text).toContain("反方，反对");
  } finally { await studio.close(); }
});
