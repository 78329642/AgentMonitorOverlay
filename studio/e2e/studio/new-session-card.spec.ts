import { expect, test } from "@playwright/test";
import type { Task, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;
test.afterEach(async () => { await studio?.close(); studio = undefined; });

test("wide new-session card centers in empty tasks and pops beside sidebar when sessions exist", async () => {
  studio = await launchStudio();
  const { page, app } = studio;
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("new-session-card") });
  const { task } = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "新会话布局验收", workspaceId: ws.id, firstMessage: "整理右侧栏新建会话卡片的排版与视觉层次" });

  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.locator(`[data-testid="task-card"][data-task-id="${task.id}"]`).click();

  // Empty task (会话 0): wide card centered in main thread area with NewTaskPage controls.
  const stageCard = page.getByTestId("new-session-card");
  await expect(stageCard).toBeVisible();
  const stageBox = await stageCard.boundingBox();
  expect(stageBox?.width ?? 0).toBeGreaterThanOrEqual(420);
  await expect(stageCard.getByTestId("all-models")).toBeVisible();
  await expect(stageCard.getByLabel("权限")).toBeVisible();
  await screenshot(app, "studio", "new-session-empty-stage", page);

  // Open model drawer inside stage card.
  await stageCard.getByTestId("all-models").click();
  await expect(stageCard.getByTestId("model-drawer")).toBeVisible();
  await screenshot(app, "studio", "new-session-empty-drawer", page);
  await stageCard.getByTestId("all-models").click();

  // Start first session.
  await stageCard.getByRole("button", { name: "开始新会话" }).click();
  await expect(page.getByTestId("session-row")).toHaveCount(1);
  await expect(page.getByTestId("new-session-card")).toHaveCount(0);

  // With an existing session: clicking + 新会话 opens wide popover beside the right sidebar.
  await page.getByTestId("new-session-toggle").click();
  const popover = page.getByTestId("new-session-popover");
  await expect(popover).toBeVisible();
  const popBox = await popover.boundingBox();
  expect(popBox?.width ?? 0).toBeGreaterThanOrEqual(450);
  await expect(popover.getByTestId("all-models")).toBeVisible();
  await expect(popover.getByLabel("权限")).toBeVisible();
  await screenshot(app, "studio", "new-session-popover", page);

  // Open model drawer inside popover.
  await popover.getByTestId("all-models").click();
  await expect(popover.getByTestId("model-drawer")).toBeVisible();
  await screenshot(app, "studio", "new-session-popover-drawer", page);

  // Clicking toggle again closes it cleanly.
  await page.getByTestId("new-session-toggle").click();
  await expect(popover).toHaveCount(0);

  // Reopen and start a second session.
  await page.getByTestId("new-session-toggle").click();
  await popover.getByRole("button", { name: "开始新会话" }).click();
  await expect(page.getByTestId("session-row")).toHaveCount(2);
  await expect(popover).toHaveCount(0);
});
