import { expect, test } from "@playwright/test";
import type { Task, Topic } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("only the command button on a folded lead opens its execution cards", async () => {
  const studio = await launchStudio({ dsh: true });
  try {
    const { page } = studio;
    const topic = await studio.api<Topic>("POST", "/api/topics", { title: "玩法开发" });
    const { task } = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "合成玩法主控", lead: true, leadMode: "local", topicId: topic.id });
    for (const column of ["done", "doing", "review", "todo"]) {
      await studio.api("POST", "/api/tasks", { title: `执行任务 ${column}`, column, topicId: topic.id, managerTaskId: task.id });
    }
    await studio.api("POST", "/api/tasks", { title: "等待确认", topicId: topic.id, managerTaskId: task.id, firstSession: { profileId: "dsh-mock", text: "[[ask: npm test]]" } });
    const card = page.getByTestId("task-card").filter({ hasText: task.title });
    const command = card.getByRole("button", { name: "打开指挥舱" });
    const modal = page.getByTestId("lead-command-modal");
    const pills = card.locator(".lead-agg-pill");
    await expect(card.getByTestId("lead-pill-blocked")).toBeVisible();
    await expect(pills).toHaveCount(5);
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await screenshot(studio.app, "studio", "board-folded-lead", page);
    const fold = page.getByTestId("board-fold-leads");
    await fold.uncheck();
    await expect(page.getByTestId("task-card")).toHaveCount(6);
    await expect(command).toHaveCount(0);
    await fold.check();
    await expect(page.getByTestId("task-card")).toHaveCount(1);
    await command.click();
    await expect(modal.getByTestId("lead-exec-card")).toHaveCount(5);
    await modal.getByTestId("lead-filter-done").click();
    await expect(modal.getByTestId("lead-exec-card")).toHaveCount(1);
    await modal.getByTestId("lead-cmd-close").click();
    await expect(modal).toHaveCount(0);
    await command.press("Enter");
    await expect(modal.getByTestId("lead-exec-card")).toHaveCount(5);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    const title = card.getByRole("button", { name: /合成玩法主控/ });
    await pills.first().click({ modifiers: ["Control"] });
    await expect(title).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    for (const target of [title, card.locator(".card-status"), card.locator(".lead-seg-bar"), ...await pills.all(), card.locator(".card-meta"), card]) {
      await target.click(target === card ? { position: { x: 8, y: 12 } } : {});
      await expect(page.getByTestId("task-title")).toContainText(task.title);
      await expect(modal).toHaveCount(0);
      await page.getByRole("button", { name: "全部任务", exact: true }).click();
    }
  } finally {
    await studio.close();
  }
});
