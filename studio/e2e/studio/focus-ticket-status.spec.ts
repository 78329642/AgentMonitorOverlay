import { expect, test } from "@playwright/test";
import { launchStudio, screenshot } from "../support/studio.js";

test("Focus shows a status beside each actionable bot ticket", async () => {
  const studio = await launchStudio();
  try {
    const { page, app, api } = studio;
    await api("PUT", "/api/settings", { teamTasksEnabled: true });
    const cases = [
      ["待验收", { state: "review", manualIntake: true }],
      ["待确认", { state: "awaiting-approval" }],
      ["待答复", { state: "awaiting-user" }],
      ["已暂停", { state: "paused", systemPauseReason: "等待恢复连接" }],
      ["待归档", { state: "sent", requesterReview: "confirmed" }],
      ["待重新分析", { state: "executing", manualIntake: true, rootTaskId: "root", baseDrift: { head: null, reason: "基准变化" } }],
      ["回写失败", { state: "failed", failureStage: "writeback" }],
      ["失败", { state: "failed" }],
    ] as const;
    const jobs = cases.map(([, job], i) => ({
      ...job, id: String(i), taskId: `task-${i}`, botTaskId: "bot", botSessionId: null, botName: "工程助手",
      item: { number: `#${14 + i}`, title: "倍率按钮" },
    }));
    await app.context().route("**/api/team-board/bot-attention", route => route.fulfill({ json: jobs }));
    await page.getByRole("button", { name: "更多工具", exact: true }).click();
    const opened = app.waitForEvent("window");
    await page.getByRole("button", { name: /^Focus/ }).click();
    const focus = await opened;
    const rows = focus.getByTestId("focus-plane-bot");
    await expect(rows).toHaveCount(cases.length);
    for (const [i, [word]] of cases.entries()) {
      await expect(rows.filter({ hasText: jobs[i]!.item.number }).getByTestId("focus-status-word")).toContainText(word);
    }
    await expect(rows.first()).toContainText("请到工程中验收");
    await screenshot(app, "studio", "focus-ticket-status", focus, "focus");
  } finally {
    await studio.close();
  }
});
