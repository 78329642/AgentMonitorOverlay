import { expect, test, type Page } from "@playwright/test";
import type { StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

async function dragBy(page: Page, locator: ReturnType<Page["locator"]>, dx: number, dy: number) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 6 });
  await page.mouse.up();
}

test("pocket, lab and growth dialogs support free resizing, persistence and reset in both themes", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, app } = studio;
    const mint = await studio.api<StudioBot>("POST", "/api/bots", {
      name: "薄荷",
      profileId: "codex-mock",
      purpose: "负责交互设计与体验走查，核对深浅主题对比度。",
      avatar: "mascot:B1",
      memory: "核对截图比例。",
      workspaceId: null,
      enabled: true,
    });
    await studio.api<StudioBot>("POST", "/api/bots", {
      name: "小紫",
      profileId: "claude-mock",
      purpose: "可用性复核与边界测试。",
      avatar: "mascot:A1",
      memory: "",
      workspaceId: null,
      enabled: true,
    });
    const project = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Garden") });
    await studio.api<{ task: Task }>("POST", "/api/tasks", {
      title: "核对登录按钮与键盘焦点",
      workspaceId: project.id,
      description: "检查明暗主题下的按钮与弹窗尺寸。",
      holderBotId: mint.id,
    });

    const panel = page.getByTestId("bot-action");
    const grip = page.getByTestId("bot-action-resize-grip");

    // 1. 打开随身口袋（通过事件触发 03 口袋）
    await page.evaluate((id) => {
      window.dispatchEvent(new CustomEvent("amo:bot-action", { detail: { serial: 1, number: "03", ids: [id], items: [] } }));
    }, mint.id);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { name: "随身口袋" })).toBeVisible();
    const beforePocket = await panel.boundingBox();
    expect(beforePocket).not.toBeNull();
    await screenshot(app, "studio", "bot-pocket-dark", page);

    // 拖动右下角抓手调大随身口袋
    await dragBy(page, grip, 90, 60);
    const afterPocket = await panel.boundingBox();
    expect(afterPocket!.width).toBeGreaterThan(beforePocket!.width + 80);
    expect(afterPocket!.height).toBeGreaterThan(beforePocket!.height + 50);
    await screenshot(app, "studio", "bot-pocket-resized-dark", page);

    // 切到浅色主题再拍一张
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await screenshot(app, "studio", "bot-pocket-resized-light", page);

    // 点击恢复默认大小
    await panel.getByRole("button", { name: "恢复默认大小" }).click();
    const resetPocket = await panel.boundingBox();
    expect(Math.abs(resetPocket!.width - beforePocket!.width)).toBeLessThan(8);

    // 2. 切到成长工坊，验证独立尺寸并自由缩小/调大
    await panel.getByRole("button", { name: "成长工坊", exact: true }).click();
    await expect(panel.getByRole("heading", { name: "成长工坊" })).toBeVisible();
    const beforeGrowth = await panel.boundingBox();
    await dragBy(page, grip, -90, -55);
    const afterGrowth = await panel.boundingBox();
    expect(afterGrowth!.width).toBeLessThan(beforeGrowth!.width - 60);
    await screenshot(app, "studio", "bot-growth-resized-light", page);
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await screenshot(app, "studio", "bot-growth-resized-dark", page);

    // 3. 返回口袋再进入机器人工位，拖动调宽，验证持久化和宽屏排版
    await panel.getByRole("button", { name: "返回", exact: true }).click();
    await panel.getByRole("button", { name: "机器人工位", exact: true }).click();
    await expect(panel.getByRole("heading", { name: /机器人工位/ })).toBeVisible();
    const beforeLab = await panel.boundingBox();
    await dragBy(page, grip, 80, 50);
    const afterLab = await panel.boundingBox();
    expect(afterLab!.width).toBeGreaterThan(beforeLab!.width + 60);
    await screenshot(app, "studio", "bot-lab-resized-dark", page);
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await screenshot(app, "studio", "bot-lab-resized-light", page);

    // 关闭重开，验证工位尺寸已持久化
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await page.evaluate((id) => {
      window.dispatchEvent(new CustomEvent("amo:bot-action", { detail: { serial: 2, number: "lab", ids: [id], items: [] } }));
    }, mint.id);
    await expect(panel).toBeVisible();
    const reopenedLab = await panel.boundingBox();
    expect(Math.abs(reopenedLab!.width - afterLab!.width)).toBeLessThan(6);
    expect(Math.abs(reopenedLab!.height - afterLab!.height)).toBeLessThan(6);
  } finally {
    await studio.close();
  }
});
