import { expect, test } from "@playwright/test";
import type { StudioSettings } from "@amo-studio/protocol";
import { selectSettingsPage } from "../support/settings.js";
import { launchStudio, screenshot } from "../support/studio.js";

test("Unity screenshot retention can be changed independently of checkout cleanup", async () => {
  const studio = await launchStudio();
  try {
    const { page } = studio;
    await page.getByRole("button", { name: "设置", exact: true }).click({ timeout: 30_000 });
    const settings = page.getByRole("dialog", { name: "设置", exact: true });
    await page.route("**/api/worktrees", route => route.fulfill({ json: [{
      id: "sample", name: "#13 全量验收树", owner: "#13 · 主界面验收", taskId: "sample",
      kind: "unity", workspace: "Unity", workspaceId: "sample", path: "D:/Studio/plane-unity/sample/worktree",
      repoPath: "D:/Game", head: "bf55cf1".padEnd(40, "0"), branch: null, state: "blocked", occupants: [],
      reason: "共享 Unity 验收树永久保留，空闲时供下一次验收复用。", createdAt: "2026-12-06T13:42:00Z", releasedAt: "2026-12-14T12:34:00Z",
    }] }));
    await selectSettingsPage(settings, "工作树管理");
    const unity = settings.locator('.wt-row[data-kind="unity"]');
    await expect(unity).toContainText("永久保留");
    await expect(settings.locator('.worktree-mini-pill[data-state="retained"]')).toContainText("永久保留");
    await expect(unity.locator(".worktree-delete-btn")).toHaveCount(0);
    await screenshot(studio.app, "studio", "unity-retained-tree", page);
    await settings.getByRole("tab", { name: "回收设置" }).click();
    const days = settings.getByLabel("成功验收截图保留时间");
    await expect(days).toHaveValue("30");
    await days.scrollIntoViewIfNeeded();
    await screenshot(studio.app, "studio", "unity-retention", page);
    for (const value of ["", "14"]) {
      await days.selectOption(value);
      await expect.poll(() => studio.api<StudioSettings>("GET", "/api/settings")).toMatchObject({
        unityFrameRetentionDays: value ? Number(value) : null, planeWorktreeRetentionDays: null,
      });
      await expect(days).toHaveValue(value);
    }
  } finally {
    await studio.page.unrouteAll({ behavior: "ignoreErrors" });
    await studio.close();
  }
});
