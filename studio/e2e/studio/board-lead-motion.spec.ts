import { expect, test } from "@playwright/test";
import type { Task, Topic } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("command modal plays card fly-out on open, card recall on close, and skips flights in reduced motion", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "no-preference" });

    const topic = await studio.api<Topic>("POST", "/api/topics", { title: "MergeGame" });
    const { task: root } = await studio.api<{ task: Task }>("POST", "/api/tasks", {
      title: "MergeGame主玩法",
      lead: true,
      leadMode: "local",
      topicId: topic.id,
    });
    const columns = ["done", "done", "done", "doing", "doing", "review", "review", "todo", "todo"] as const;
    for (let i = 0; i < columns.length; i++) {
      await studio.api("POST", "/api/tasks", {
        title: `子模块执行卡 ${i + 1}`,
        column: columns[i],
        topicId: topic.id,
        managerTaskId: root.id,
      });
    }

    const card = page.getByTestId("task-card").filter({ hasText: root.title });
    const deckWrap = page.locator(".lead-deck-wrap").filter({ has: card });
    const command = card.getByRole("button", { name: "打开指挥舱" });
    const modal = page.getByTestId("lead-command-modal");
    await expect(card).toContainText(`挂靠 ${columns.length} 张执行卡`);
    await expect(command).toBeVisible();

    await page.evaluate(() => {
      const seen = { open: 0, close: 0, maxRunningOpen: 0, maxRunningClose: 0 };
      (window as unknown as { __leadMotion?: typeof seen }).__leadMotion = seen;
      const obs = new MutationObserver(() => {
        const openClones = document.querySelectorAll<HTMLElement>('.lead-flight-card[data-lead-flight-dir="open"]');
        if (openClones.length > 0) {
          seen.open = Math.max(seen.open, openClones.length);
          const running = [...openClones].filter((el) => el.getAnimations().length > 0).length;
          seen.maxRunningOpen = Math.max(seen.maxRunningOpen, running);
        }
        const closeClones = document.querySelectorAll<HTMLElement>('.lead-flight-card[data-lead-flight-dir="close"]');
        if (closeClones.length > 0) {
          seen.close = Math.max(seen.close, closeClones.length);
          const running = [...closeClones].filter((el) => el.getAnimations().length > 0).length;
          seen.maxRunningClose = Math.max(seen.maxRunningClose, running);
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    });

    // Dark theme: open -> inspect mid-open -> settle -> inspect mid-recall -> verify clean unmount.
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>(".lead-open-hint")?.click();
    });
    await page.evaluate(async () => {
      for (const a of document.getAnimations()) {
        const target = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
        if (target?.closest(".lead-cmd-backdrop")) {
          a.currentTime = 115;
          a.pause();
        }
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await expect(modal).toBeVisible();
    await screenshot(app, "studio", "board-lead-open-mid-dark");
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (a.playState === "paused") a.play();
      }
    });

    await expect(deckWrap).toHaveClass(/is-command-open/);
    await expect(modal.getByTestId("lead-exec-card")).toHaveCount(columns.length);
    await expect(page.locator(".lead-flight-card")).toHaveCount(0);
    const hiddenAfterOpen = await modal.locator(".lead-exec-card").evaluateAll((els) =>
      els.filter((el) => getComputedStyle(el).opacity === "0").length,
    );
    expect(hiddenAfterOpen).toBe(0);
    await screenshot(app, "studio", "board-lead-command-dark", page);

    await page.evaluate(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="lead-cmd-close"]')?.click();
      for (const a of document.getAnimations()) {
        const target = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
        if (target?.closest(".lead-cmd-backdrop")) {
          a.currentTime = 155;
          a.pause();
        }
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await expect(modal).toHaveAttribute("data-motion-state", "closing");
    await expect(page.locator('.lead-flight-card[data-lead-flight-dir="close"]')).toHaveCount(columns.length);
    await screenshot(app, "studio", "board-lead-recall-mid-dark");
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (a.playState === "paused") a.play();
      }
    });
    await expect(modal).toHaveCount(0);
    await expect(deckWrap).not.toHaveClass(/is-command-open/);

    const metrics = await page.evaluate(() => (window as unknown as { __leadMotion: { open: number; close: number; maxRunningOpen: number; maxRunningClose: number } }).__leadMotion);
    expect(metrics.open).toBe(columns.length);
    expect(metrics.maxRunningOpen).toBe(columns.length);
    expect(metrics.close).toBe(columns.length);
    expect(metrics.maxRunningClose).toBe(columns.length);

    // Light theme mid-open check.
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>(".lead-open-hint")?.click();
    });
    await page.evaluate(async () => {
      for (const a of document.getAnimations()) {
        const target = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
        if (target?.closest(".lead-cmd-backdrop")) {
          a.currentTime = 110;
          a.pause();
        }
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await expect(modal).toBeVisible();
    await screenshot(app, "studio", "board-lead-open-mid-light");
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (a.playState === "paused") a.play();
      }
    });
    await expect(page.locator(".lead-flight-card")).toHaveCount(0);

    // Rapid reopen while closing must not leave the modal stuck or unmounted.
    await page.keyboard.press("Escape");
    await expect(modal).toHaveAttribute("data-motion-state", "closing");
    await command.click();
    await expect(modal).toHaveAttribute("data-motion-state", "open");
    await expect(modal.getByTestId("lead-exec-card")).toHaveCount(columns.length);
    await expect(page.locator(".lead-flight-card")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);

    // Reduced motion opens and closes immediately without spawning flight clones.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      const seen = (window as unknown as { __leadMotion: { open: number; close: number } }).__leadMotion;
      seen.open = 0;
      seen.close = 0;
    });
    await command.click();
    await expect(modal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    const reducedMetrics = await page.evaluate(() => (window as unknown as { __leadMotion: { open: number; close: number } }).__leadMotion);
    expect(reducedMetrics.open).toBe(0);
    expect(reducedMetrics.close).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await studio.close();
  }
});
