import { expect, test } from "@playwright/test";
import type { CanvasDoc, Workspace, Topic } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;

test.afterEach(async () => {
  await studio?.close();
  studio = undefined;
});

test("canvas sidebar: legacy tab fallback and the agent view", async () => {
  studio = await launchStudio();
  const { page } = studio;
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("alpha") });
  const topic = await studio.api<Topic>("POST", "/api/topics", { title: "画布" });
  const { task } = await studio.api<{ task: { id: string } }>("POST", "/api/tasks", { title: "整理导入流程", workspaceId: ws.id, topicId: topic.id, firstSession: { profileId: "codex-mock" } });
  await page.evaluate(() => localStorage.setItem("amo.canvasSideTab", "todo"));
  await studio.api("PUT", `/api/tasks/${task.id}/canvas`, { onCanvas: true }); // shown on the canvas (S11-A: not automatic)
  await page.getByRole("button", { name: "画布", exact: true }).click();
  await expect(page.getByTestId("canvas-card")).toHaveCount(1);

  await expect(page.getByTestId("side-tab-talk")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("side-tab-todo")).toHaveCount(0);

  // Agent view: outline and JSON, refreshed when the canvas changes.
  await page.getByRole("tab", { name: "agent 视角" }).click();
  const view = page.getByTestId("agent-view");
  await expect(view).toContainText("未分组");
  await expect(view).toContainText("整理导入流程");
  await page.getByRole("button", { name: "+ 分组" }).click();
  await expect.poll(async () => (await studio!.api<CanvasDoc>("GET", `/api/topics/${topic.id}/canvas`)).groups.length).toBe(1);
  await page.getByRole("tab", { name: "agent 视角" }).click();
  await expect(view).toContainText("分组「新分组」");
  await page.getByRole("button", { name: "JSON" }).click();
  const json = JSON.parse((await view.textContent())!) as { groups: unknown[]; ungrouped: { tasks: Array<{ title: string }> } };
  expect(json.groups).toHaveLength(1);
  expect(json.ungrouped.tasks.map((t) => t.title)).toEqual(["整理导入流程"]);
  expect(await view.textContent()).not.toMatch(/"pos"|"rect"/);
  await screenshot(studio.app, "stage-3", "S3-05-agent-view", page);
});
