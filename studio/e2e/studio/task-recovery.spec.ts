import { expect, test } from "@playwright/test";
import type { RecoverySnapshot, Session, Task, Topic, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("board recovery rechecks the original lead, keeps stopped sessions paused and shows durable receipts", async () => {
  const studio = await launchStudio({ dsh: true });
  try {
    const { page } = studio;
    await page.evaluate(() => {
      localStorage.setItem("amo.notifyInApp", "0");
      window.dispatchEvent(new Event("amo:notifyPrefs"));
      document.documentElement.dataset.theme = "light";
    });
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("Studio") });
    const topic = await studio.api<Topic>("POST", "/api/topics", { title: "工作台改进", workspaceIds: [ws.id] });
    const { task, session } = await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
      title: "机器人委托与画布审阅", column: "doing", lead: true, leadMode: "local", workspaceId: ws.id, topicId: topic.id,
      firstSession: { profileId: "codex-mock", text: "检查交付，等待复验" },
    });
    for (const title of ["委托完整保存与原卡重试", "画布讨论定位与追问复验"]) {
      await studio.api("POST", "/api/tasks", { title, column: "review", managerTaskId: task.id, topicId: topic.id, workspaceId: ws.id });
    }
    const stopped = await studio.api<{ session: Session }>("POST", "/api/tasks", { title: "暂停场景检查", workspaceId: ws.id, firstSession: { profileId: "dsh-mock", text: "[[slow]]" } });
    await studio.api("POST", "/api/sessions/" + stopped.session.id + "/interrupt", {});
    const snapshot = () => studio.api<RecoverySnapshot>("GET", "/api/task-recovery");
    await expect.poll(async () => (await snapshot()).issues.map(r => r.kind).sort()).toEqual(["review", "stopped"]);
    await page.getByTestId("scope-all").click();
    await page.getByTestId("recovery-open").click();
    const dialog = page.getByTestId("recovery-center");
    const toggle = dialog.getByRole("switch");
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(dialog.getByText("↳ 委托完整保存与原卡重试")).toBeVisible();
    await screenshot(studio.app, "studio", "task-recovery", page);
    await dialog.getByRole("button", { name: /暂停与忽略/ }).click();
    await expect(dialog.getByText("暂停场景检查")).toBeVisible();
    await expect(dialog.getByText("恢复会话")).toHaveCount(0);
    await dialog.getByRole("button", { name: /待处理/ }).click();
    await dialog.getByRole("button", { name: "提醒主控" }).click();
    await expect.poll(async () => (await snapshot()).history[0]?.sessionId).toBe(session.id);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.getByTestId("recovery-open").click();
    await expect(toggle).toBeChecked();
    await dialog.getByRole("button", { name: /恢复记录/ }).click();
    await expect(dialog.locator(".rc-row")).toHaveCount(1);
    await expect(dialog.locator(".rc-row")).toContainText("已送达");
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await screenshot(studio.app, "studio", "task-recovery-history", page);
  } finally { await studio.close(); }
});
