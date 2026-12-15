import { expect, test } from "@playwright/test";
import type { SessionItem, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;
test.afterEach(async () => { await studio?.close(); studio = undefined; });

test("turn review arrows follow the visible file order, reveal the selection and leave comment editing alone", async () => {
  studio = await launchStudio({ mockModel: false });
  const { app, page } = studio;
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("turn-review") });
  const paths = Array.from({ length: 40 }, (_, i) => `src/File-${String(i).padStart(2, "0")}.ts`);
  // Recorded edits are in first-touched order; navigation follows the sorted list on screen.
  const items: SessionItem[] = [{
    id: "edit", sessionId: "recorded", seq: 1, createdAt: "2026-11-07T00:00:00Z",
    type: "tool", name: "edit", kind: "edit", summary: "recorded changes", status: "completed",
    files: [...paths].reverse().map((path) => ({ path, change: "update", added: 1, removed: 1, diff: `@@ -1 +1 @@\n-old\n+${path}` })),
  }];
  await app.context().route("**/api/sessions/recorded/items", (route) => route.fulfill({ json: items }));
  const opened = app.waitForEvent("window");
  await page.evaluate((target) => (window as unknown as { amo: { openReview(t: unknown): Promise<void> } }).amo.openReview(target), { workspaceId: ws.id, sessionId: "recorded", turnItemId: "edit", file: paths[0] });
  const review = await opened;
  await review.waitForLoadState("domcontentloaded");
  const list = review.getByRole("navigation", { name: "本轮改动的文件" });
  const selected = list.locator('[data-testid="review-file"][aria-current="true"]');
  const at = async (index: number) => {
    await expect(selected).toHaveAttribute("title", paths[index]!);
    await expect(review.getByTestId("review-file-head").locator("code")).toHaveAttribute("title", paths[index]!);
    await expect(review.getByTestId("diff-lines")).toContainText(paths[index]!);
    await expect(selected).toBeInViewport({ ratio: 1 });
  };
  await at(0);
  await selected.click();
  await review.keyboard.press("ArrowUp");
  await at(0);
  await review.keyboard.press("ArrowDown");
  await at(1);
  await review.keyboard.press("j");
  await at(2);
  await review.keyboard.press("k");
  await at(1);
  await review.keyboard.press("ArrowUp");
  await at(0);
  // Repeated events can arrive before React paints the previous selection.
  await review.evaluate(() => {
    for (let i = 0; i < 45; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  });
  await at(39);
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await screenshot(app, "studio", "turn-review-arrow-keys", review, "review");
  await review.keyboard.press("ArrowDown");
  await at(39);
  await review.locator(".gr-line.add").getByTestId("add-comment").click();
  const input = review.getByTestId("comment-draft").getByRole("textbox");
  await input.fill("检查改动");
  await input.press("ArrowUp");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("检查改动");
  await at(39);
  await input.press("Control+ArrowUp");
  await at(39);
});

test("会话改动切换平铺和工作树，按目录顺序切换文件并展开折叠的目录", async () => {
  studio = await launchStudio({ mockModel: false });
  const { app, page } = studio;
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: studio.workspace("JellybeanUnity") });
  const paths = ["README.md", "Assets/Scripts/Board/Cell.cs", "Assets/Scripts/Views/BoardView.cs", "C:\\Temp\\probe.py"];
  const items: SessionItem[] = [{
    id: "edit", sessionId: "recorded", seq: 1, createdAt: "2026-12-14T00:00:00Z",
    type: "tool", name: "edit", kind: "edit", summary: "改动棋盘", status: "completed",
    files: paths.map((path) => ({ path, change: "update", added: 1, removed: 1, diff: "@@ -1 +1 @@\n-old\n+" + path })),
  }, {
    id: "script", sessionId: "recorded", seq: 2, createdAt: "2026-12-14T00:01:00Z",
    type: "tool", name: "shell", summary: "p = Path('Assets/Scripts/Views/BoardView.cs')\np.write_bytes(data)\nprint(p.name)", status: "completed", detail: "BoardView.cs\r\n",
  }];
  await app.context().route("**/api/sessions/recorded/items*", (route) => route.fulfill({ json: items }));
  await page.evaluate(() => localStorage.setItem("amo.theme", "dark"));
  const opened = app.waitForEvent("window");
  await page.evaluate((target) => (window as unknown as { amo: { openReview(t: unknown): Promise<void> } }).amo.openReview(target), { workspaceId: ws.id, sessionId: "recorded", sessionChanges: true });
  const review = await opened;
  const list = review.getByRole("navigation", { name: "会话改动的文件" });
  const flat = list.getByRole("button", { name: "平铺" });
  const tree = list.getByRole("button", { name: "工作树" });
  const selected = list.locator('[data-testid="review-file"][aria-current="true"]');
  await expect(flat).toHaveAttribute("aria-pressed", "true");
  await expect(selected).toHaveAttribute("title", paths[0]!);
  await tree.click();
  await expect(selected).toHaveAttribute("title", paths[0]!);
  await expect(list.getByTestId("review-folder")).toHaveCount(4);
  const temp = list.getByTestId("review-folder").filter({ hasText: "C:/Temp" });
  await temp.click();
  await expect(list.getByTestId("review-file")).toHaveCount(3);
  await review.keyboard.press("k");
  await expect(temp).toHaveAttribute("aria-expanded", "true");
  await expect(selected).toHaveAttribute("title", paths[3]!);
  await expect(review.getByTestId("diff-lines")).toContainText(paths[3]!);
  await review.keyboard.press("ArrowUp");
  await expect(selected).toHaveAttribute("title", paths[2]!);
  await expect(review.getByTestId("review-file-head")).toContainText("1 次补丁 · 1 次相关脚本");
  await review.locator("details summary").click();
  await expect(review.getByText(/p\.write_bytes/)).toBeVisible();
  await screenshot(app, "studio", "session-review-tree", review, "review");
  await flat.click();
  await expect(list.getByTestId("review-folder")).toHaveCount(0);
  await expect(selected).toHaveAttribute("title", paths[2]!);
  await screenshot(app, "studio", "session-review-flat", review, "review");
  await review.keyboard.press("j");
  await expect(selected).toHaveAttribute("title", paths[3]!);
  await tree.click();
  await review.reload();
  await expect(tree).toHaveAttribute("aria-pressed", "true");
});
