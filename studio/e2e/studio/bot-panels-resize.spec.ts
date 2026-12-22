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

test("bot station moves and shares its size across tabs and entry points in both themes", async () => {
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

    // 接口创建成功时，首屏可能还没挂载机器人入口。等头像可见再模拟 03 手势。
    await expect(page.getByTestId("bots-nav").getByRole("button", { name: mint.name, exact: true })).toBeVisible();
    await page.evaluate((id) => {
      window.dispatchEvent(new CustomEvent("amo:bot-action", { detail: { serial: 1, number: "03", ids: [id], items: [] } }));
    }, mint.id);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { name: /机器人工位/ })).toBeVisible();
    const beforeOverview = await panel.boundingBox();
    expect(beforeOverview).not.toBeNull();
    await screenshot(app, "studio", "station-overview-dark", page);

    await dragBy(page, panel.locator(".bot-action-head h2"), 36, 20);
    expect((await panel.boundingBox())!.x).toBeGreaterThan(beforeOverview!.x + 25);
    await panel.getByRole("button", { name: "恢复默认大小" }).click();
    expect(Math.abs((await panel.boundingBox())!.x - beforeOverview!.x)).toBeLessThan(3);
    // 拖动右下角抓手调大工位
    await dragBy(page, grip, 90, 60);
    const afterOverview = await panel.boundingBox();
    expect(afterOverview!.width).toBeGreaterThan(beforeOverview!.width + 80);
    expect(afterOverview!.height).toBeGreaterThan(beforeOverview!.height + 50);
    await screenshot(app, "studio", "station-overview-resized-dark", page);

    // 切到浅色主题再拍一张
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await screenshot(app, "studio", "station-overview-resized-light", page);

    // 点击恢复默认大小
    await panel.getByRole("button", { name: "恢复默认大小" }).click();
    const resetOverview = await panel.boundingBox();
    expect(Math.abs(resetOverview!.width - beforeOverview!.width)).toBeLessThan(8);

    // 2. 切到成长工坊，验证共享尺寸并自由缩小/调大
    await panel.getByRole("button", { name: "档案", exact: true }).click();
    await panel.getByRole("button", { name: "成长", exact: true }).click();
    await expect(panel.getByTestId("bot-growth")).toBeVisible();
    const beforeGrowth = await panel.boundingBox();
    await dragBy(page, grip, -90, -55);
    const afterGrowth = await panel.boundingBox();
    expect(afterGrowth!.width).toBeLessThan(beforeGrowth!.width - 60);
    await screenshot(app, "studio", "bot-growth-resized-light", page);
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await screenshot(app, "studio", "bot-growth-resized-dark", page);

    // 切换页签保留尺寸。
    await panel.getByRole("button", { name: "工作", exact: true }).click();
    expect(Math.abs((await panel.boundingBox())!.width - afterGrowth!.width)).toBeLessThan(3);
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
