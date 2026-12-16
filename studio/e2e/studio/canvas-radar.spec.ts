import { expect, test } from "@playwright/test";
import type { CanvasDoc, Session, Task, Topic, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;
test.afterEach(async () => { await studio?.close(); studio = undefined; });

test("canvas status radar locates off-screen running and review cards with beacons, spotlight, and minimap", async () => {
  studio = await launchStudio({ dsh: true });
  const { page, app } = studio;
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("canvas-radar") });
  const topic = await studio.api<Topic>("POST", "/api/topics", { title: "Merge服务器联调" });

  const doneTask = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "格子改成了 8 x 7", column: "done", workspaceId: ws.id, topicId: topic.id });
  const reviewInView = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "MergeGame主玩法", column: "review", workspaceId: ws.id, topicId: topic.id });
  const reviewOffscreen = await studio.api<{ task: Task }>("POST", "/api/tasks", { title: "体力回复跨天结算边界", column: "review", workspaceId: ws.id, topicId: topic.id });
  const runOffscreen = await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
    title: "断线重连防重放校验",
    workspaceId: ws.id,
    topicId: topic.id,
    firstSession: { profileId: "dsh-mock", text: "[[slow]]" },
  });

  for (const t of [doneTask.task, reviewInView.task, reviewOffscreen.task, runOffscreen.task]) {
    await studio.api("PUT", `/api/tasks/${t.id}/canvas`, { onCanvas: true });
  }
  const doc = await studio.api<CanvasDoc>("GET", `/api/topics/${topic.id}/canvas`);
  const posByTask = new Map<string, { x: number; y: number }>([
    [doneTask.task.id, { x: 80, y: 140 }],
    [reviewInView.task.id, { x: 420, y: 260 }],
    [runOffscreen.task.id, { x: 1850, y: 240 }],
    [reviewOffscreen.task.id, { x: 520, y: 1250 }],
  ]);
  await studio.api("PUT", `/api/topics/${topic.id}/canvas`, {
    ...doc,
    nodes: doc.nodes.map((node) => (node.kind === "task" && posByTask.has(node.taskId) ? { ...node, pos: posByTask.get(node.taskId)! } : node)),
  });

  await page.getByRole("button", { name: "画布", exact: true }).click();
  await expect(page.getByTestId("canvas-status-radar")).toBeVisible();
  await expect(page.getByTestId("radar-running-count")).toHaveText("1");
  await expect(page.getByTestId("radar-review-count")).toHaveText("2");

  // Minimap is expanded by default and can be toggled.
  await expect(page.getByTestId("canvas-minimap")).toBeVisible();
  await expect(page.getByTestId("canvas-minimap-toggle")).toHaveAttribute("aria-pressed", "true");

  // Off-screen beacons appear for the running and review cards outside the initial viewport.
  const beacons = page.getByTestId("canvas-edge-beacon");
  await expect(beacons.filter({ hasText: "断线重连" })).toBeVisible();
  await expect(beacons.filter({ hasText: "体力回复" })).toBeVisible();

  // Capture dark theme with radar pill, beacons, and minimap.
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await screenshot(app, "studio", "canvas-radar-dark", page);

  // Open popover list and enable spotlight.
  await page.getByTestId("radar-list-toggle").click();
  await expect(page.getByTestId("radar-popover")).toBeVisible();
  await expect(page.getByTestId("radar-popover-item")).toHaveCount(3);
  await page.getByTestId("radar-spotlight-toggle").click();
  await expect(page.getByTestId("canvas-viewport")).toHaveAttribute("data-spotlight", "true");
  await screenshot(app, "studio", "canvas-radar-spotlight-dark", page);

  // Check light theme contrast too.
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await screenshot(app, "studio", "canvas-radar-light", page);

  // Click running radar button to jump to the off-screen running card and select it.
  await page.getByTestId("radar-cycle-running").click();
  await expect(page.getByTestId("canvas-card").filter({ hasText: "断线重连防重放校验" })).toHaveClass(/selected/);

  // Collapse minimap and verify toggle state.
  await page.getByTestId("canvas-minimap-toggle").click();
  await expect(page.getByTestId("canvas-minimap")).toHaveCount(0);
  await expect(page.getByTestId("canvas-minimap-toggle")).toHaveAttribute("aria-pressed", "false");

  await studio.api("POST", `/api/sessions/${runOffscreen.session.id}/interrupt`, {});
});
