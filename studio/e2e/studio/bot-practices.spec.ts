import { expect, test } from "@playwright/test";
import type { StudioBot, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("工位经验更正、停用、回退和跨项目复用", async () => {
  const studio = await launchStudio();
  const { page, app } = studio;
  try {
    const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Client") });
    const other = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Server") });
    const bot = await studio.api<StudioBot>("POST", "/api/bots", { name: "核查助手", purpose: "核查改动", profileId: "codex-mock", enabled: true, workspaceId: project.id, permission: "workspace-write", memory: "" });
    await page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true }).click();
    await expect(page.getByRole("button", { name: "流程", exact: true })).toHaveCount(0);
    await page.getByTestId("bot-tab-memory").click();
    await page.getByRole("button", { name: "经验档案", exact: true }).click();
    const modal = page.locator(".practice-modal");
    await modal.getByText("新增项目经验").click();
    await modal.getByLabel("经验内容").fill("必须使用蓝色");
    await modal.getByText("确认保存经验").click();
    await modal.getByText("更正", { exact: true }).click();
    await modal.getByLabel("经验内容").fill("必须检查间距");
    await modal.getByText("确认保存经验").click();
    await modal.getByText("停用", { exact: true }).click();
    await modal.getByText("确认保存经验").click();
    await expect(modal).toContainText("已停用");
    await modal.getByText("历史版本").click();
    await screenshot(app, "studio", "bot-practice-history", page);
    await modal.getByText("回退到 v1").click();
    await modal.getByText("确认保存经验").click();
    await expect(modal).toContainText("必须使用蓝色");
    await modal.getByText("跨项目复用", { exact: true }).click();
    await modal.getByLabel("目标项目").selectOption(other.id);
    await modal.getByLabel("只填写可复用的内容").fill("检查色彩对比度");
    await modal.getByText("预览目标内容").click();
    await expect(modal.getByText("确认写入目标项目")).toBeEnabled();
    await screenshot(app, "studio", "bot-practice-transfer", page);
    await modal.getByText("确认写入目标项目").click();
    await modal.getByText("完成", { exact: true }).click();
    await modal.getByLabel("执行项目").selectOption(other.id);
    await expect(modal).toContainText("检查色彩对比度");
    await expect(modal).not.toContainText("必须使用蓝色");
    await modal.getByText("关闭").click();
  } finally { await studio.close(); }
});
