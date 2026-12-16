import { expect, test } from "@playwright/test";
import type { Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("missing Claude history restores the draft on cancel, and only retries after confirmation", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("history") });
    await studio.api("POST", "/api/tasks", { title: "恢复 Claude 历史", workspaceId: ws.id, firstSession: { profileId: "claude-mock", text: "之前的消息" } });
    await page.getByTestId("task-card").filter({ hasText: "恢复 Claude 历史" }).click();
    await expect(page.getByTestId("msg-agent").first()).toBeVisible();
    const attempts: { text: string; restartClaudeRef?: string }[] = [];
    await page.route("**/api/sessions/*/messages", async route => {
      const input = route.request().postDataJSON();
      attempts.push(input);
      if (input.restartClaudeRef) await route.fulfill({ json: { mode: "start" } });
      else await route.fulfill({ status: 409, json: { error: { code: "conflict", message: "找不到历史文件", details: { reason: "claude-history-missing", ref: "missing-ref" } } } });
    });
    await page.evaluate(() => {
      let cancel = true;
      window.confirm = (message) => {
        document.body.dataset.historyPrompt = message;
        if (!cancel) return true;
        cancel = false;
        return false;
      };
    });
    const composer = page.getByLabel("输入消息");
    await composer.fill("请继续核对上次的修改");
    await composer.press("Enter");
    await expect(page.locator("body")).toHaveAttribute("data-history-prompt", /Claude 看不到之前的对话/);
    await expect(composer).toHaveText("请继续核对上次的修改");
    expect(attempts).toHaveLength(1);
    await screenshot(app, "studio", "claude-history-cancel", page);
    await composer.press("Enter");
    await expect.poll(() => attempts.length).toBe(3);
    expect(attempts[2]).toEqual({ ...attempts[0], restartClaudeRef: "missing-ref" });
    await expect(composer).toHaveText("");
  } finally { await studio.close(); }
});
