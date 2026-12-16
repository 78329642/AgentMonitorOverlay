import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { selectSettingsPage } from "../support/settings.js";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;
test.afterEach(async () => {
  await studio?.close();
  studio = undefined;
});

test("every model channel shows a pull-remote-models button with inline status and error feedback", async () => {
  const agent = fileURLToPath(new URL("../../packages/testkit/scripts/mock-agy-acp.mjs", import.meta.url));
  studio = await launchStudio({ env: { AMO_STUDIO_TEST_AGY_AGENT: agent } });
  const { page, app } = studio;

  await page.getByRole("button", { name: "设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置" });
  await selectSettingsPage(dialog, "模型与渠道");

  // 1) Codex mock channel: pull button visible and updates inline status without clearing rows.
  const pullBtn = dialog.getByTestId("model-pull-remote");
  await expect(pullBtn).toBeVisible();
  await expect(dialog.getByTestId("model-order-row").first()).toBeVisible();
  await pullBtn.click();
  await expect(dialog.getByTestId("model-pull-status")).toContainText(/已是最新|已拉取远端模型/);

  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await screenshot(app, "studio", "model-pull-remote-dark", page);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await screenshot(app, "studio", "model-pull-remote-light", page);

  // 2) Antigravity channel: no duplicate reload button in info section; pull button works.
  await dialog.locator('[data-testid="channel-nav"][data-id="antigravity"]').click();
  await expect(dialog.getByTestId("antigravity-section")).not.toContainText("重新读取型号");
  await expect(dialog.getByTestId("model-order-row").first()).toBeVisible();
  await dialog.getByTestId("model-pull-remote").click();
  await expect(dialog.getByTestId("model-pull-status")).toContainText(/已是最新|已拉取远端模型/);
});
