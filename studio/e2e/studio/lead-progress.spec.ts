import { expect, test } from "@playwright/test";
import type { Session, SessionItem, Task, Topic, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("lead follows an authentic report back to the submitting session", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("lead-progress") });
    const topic = await studio.api<Topic>("POST", "/api/topics", { title: "界面检查" });
    const create = (title: string, text: string, managerTaskId?: string) => studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
      title, workspaceId: ws.id, topicId: topic.id, ...(managerTaskId ? { managerTaskId } : { lead: true, leadMode: "local" }),
      firstSession: { profileId: "codex-mock", text },
    });
    const items = (session: Session) => studio.api<SessionItem[]>("GET", `/api/sessions/${session.id}/items`);
    const lead = await create("界面验收主控", "请汇总界面检查结果。");
    await expect.poll(async () => (await items(lead.session)).some(i => i.type === "turn" && i.state === "completed")).toBe(true);
    const worker = await create("补交并推送教程两行，核验四文件发布候选", "检查设置页文字是否完整。", lead.task.id);
    await expect.poll(async () => (await items(lead.session)).some(i => i.type === "user" && i.reportSources?.some(s => s.sessionId === worker.session.id))).toBe(true);
    await page.getByTestId("task-card").filter({ hasText: lead.task.title }).click();
    const source = page.getByTitle(`打开来源会话 · ${worker.task.title}`, { exact: true }).first();
    await expect(source).toBeVisible();
    await source.scrollIntoViewIfNeeded();
    // 来源标题独占气泡顶部一行，不应被行内 24ch 规则错误折成两行。
    const box = await source.boundingBox();
    expect(box?.height ?? 999).toBeLessThan(32);
    await screenshot(app, "studio", "lead-report-source", page);
    await source.click();
    await expect(page.getByTestId("msg-user").filter({ hasText: "检查设置页文字是否完整。" }).first()).toBeVisible();
  } finally {
    await studio.close();
  }
});
