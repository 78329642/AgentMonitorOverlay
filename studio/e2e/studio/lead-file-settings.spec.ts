import { expect, test } from "@playwright/test";
import type { StudioSettings, Workspace } from "@amo-studio/protocol";
import { appointment, createBot, firstSession, items, snapshot } from "../support/bot-lead-local.js";
import { launchStudio, screenshot } from "../support/studio.js";

test("lead file settings persist project and independent Bot choices and apply only to personal work", async () => {
  const studio = await launchStudio();
  try {
    const { page } = studio;
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("lead-settings") });
    const bot = await createBot(studio, ws, "工程负责人");
    await createBot(studio, ws, "产品负责人");
    const open = async () => {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("tab", { name: "主控读写权限" }).click();
    };
    const id = (key: string) => page.getByTestId("lp-" + key);
    const setting = id("bot-setting-" + bot.id);
    await open();
    await id("project-select").selectOption(ws.id);
    await expect(id("global-readonly")).toHaveAttribute("aria-pressed", "true");
    await id("mode-readonly").click();
    await id("global-autowrite").click();
    await expect(id("preview-outcome")).toHaveText("本轮只读");
    await expect(page.getByText(/暂时无法读取固定接单/)).toHaveCount(0);
    await screenshot(studio.app, "studio", "lead-file-settings", page);
    await id("tab-bots").click();
    await id("bot-default-readonly").click();
    await setting.selectOption("autowrite");
    await expect(id("preview-outcome")).toHaveText("本轮可写");
    await id("bot-source-ticket").click();
    await expect(id("preview-outcome")).toHaveText("本轮只读");
    await id("bot-source-direct").click();
    await id("save-btn").click();
    await expect(id("status-banner")).toContainText("已保存");
    await page.getByLabel("关闭提示", { exact: true }).click();
    await screenshot(studio.app, "studio", "lead-file-bots", page);
    await page.keyboard.press("Escape");
    await open();
    await id("tab-bots").click();
    await expect(setting).toHaveValue("autowrite");
    await setting.selectOption("default");
    await expect(id("preview-outcome")).toHaveText("本轮只读");
    await id("undo-btn").click();
    await expect(setting).toHaveValue("autowrite");
    await page.keyboard.press("Escape");
    const policy = (await studio.api<StudioSettings>("GET", "/api/settings")).leadFilePolicy!;
    expect(policy.botOverrides).toEqual({ [bot.id]: "autowrite" });
    expect(policy.overrides).toContainEqual({ projectId: ws.id, enabled: true, mode: "readonly" });
    const { receipt } = await appointment(studio, { operationId: "lead-file-auto", source: { kind: "manual" }, intent: "create", title: "主控自动读写", workspaceId: ws.id, topic: { topicTitle: "团队协作" }, botId: bot.id, firstMessage: "工作回合" });
    const lead = await firstSession(studio, receipt.taskId);
    await expect.poll(async () => (await items(studio, lead.id)).some(it => it.type === "notice" && it.message.includes("本轮可修改工作区"))).toBe(true);
    await expect.poll(async () => (await snapshot(studio)).sessions.find(s => s.id === lead.id)?.status).toBe("idle");
    await page.getByTestId("scope-topic-团队协作").click();
    await page.getByTestId("task-card").filter({ hasText: "主控自动读写" }).click();
    await expect(page.getByTestId("switch-permission")).toContainText("自动读写");
  } finally { await studio.close(); }
});
