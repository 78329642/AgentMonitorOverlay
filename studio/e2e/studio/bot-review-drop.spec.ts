import { expect, test, type Locator } from "@playwright/test";
import type { GitChanges, GitFileDiff, StudioBot, Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

// Two real, off-screen Electron windows. Only the OS cursor's DIP point is injected: CDP mouse.move
// can exercise pointer capture outside the workbench, but cannot move the person's system cursor.
async function setup(s: Studio) {
  const { app, page } = s;
  const bot = await s.api<StudioBot>("POST", "/api/bots", { name: "薄荷", purpose: "核对改动", memory: "", profileId: "codex-mock", avatar: "mascot:B1", workspaceId: null, enabled: true });
  const source = page.getByTestId("bots-nav").getByRole("button", { name: bot.name, exact: true });
  const root = s.workspace("garden");
  const ws = await s.api<Workspace>("POST", "/api/workspaces", { path: root });
  const files = ["src/Leaf.ts", "src/Seed.ts"];
  const changes: GitChanges = {
    range: "working", truncated: false,
    files: files.map(path => ({ path, status: "modified", additions: 1, deletions: 1, binary: false })),
    status: { repo: true, root, branch: "main", head: "a".repeat(40), upstream: null, base: null, mergeBase: null },
  };
  await app.context().route("**/api/workspaces/" + ws.id + "/git/changes?*", route => route.fulfill({ json: changes }));
  await app.context().route("**/api/workspaces/" + ws.id + "/git/diff?*", route => {
    const path = new URL(route.request().url()).searchParams.get("path")!;
    const symbol = path.includes("Leaf") ? "leaves" : "seeds";
    const result: GitFileDiff = {
      range: "working", path, binary: false, tooLarge: false,
      lines: [
        { kind: "del", oldLine: 1, newLine: null, text: "const " + symbol + " = 1;" },
        { kind: "add", oldLine: null, newLine: 1, text: "const " + symbol + " = 2;" },
      ],
      hunks: [{ start: 0, end: 2, oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
    };
    return route.fulfill({ json: result });
  });
  await source.waitFor();
  const opened = app.waitForEvent("window");
  await page.evaluate(target => (window as unknown as { amo: { openReview(t: unknown): Promise<void> } }).amo.openReview(target), { workspaceId: ws.id, file: files[0] });
  const review = await opened;
  const left = review.locator('[data-review-path="src/Seed.ts"]');
  const right = review.locator(".gr-diff");
  const whole = review.locator(".gr-title");
  await expect(right).toContainText("leaves");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes("#review?"))!.webContents.setZoomFactor(1.25));
  await page.evaluate(() => { document.documentElement.dataset.botDragStyle = "prism"; });

  const point = async (target?: Locator) => {
    const center = target ? await target.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }) : null;
    await app.evaluate(({ BrowserWindow }, css) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes("#review?"))!;
      const bounds = win.getContentBounds(), zoom = win.webContents.getZoomFactor();
      Object.assign(globalThis, { __amoOutsidePoint: css ? { x: Math.round(bounds.x + css.x * zoom), y: Math.round(bounds.y + css.y * zoom) } : { x: 240, y: 180 } });
    }, center);
  };
  const start = async (target?: Locator) => {
    await point(target);
    await source.hover();
    await page.mouse.down();
    await page.mouse.move(520, 280, { steps: 5 });
    await page.mouse.move(-15, 280);
    await expect(page.locator(".bot-drag-preview .bot-avatar")).toBeHidden();
  };
  const hint = review.locator(".bot-drag-preview small");
  const frame = review.locator(".bot-flight-frame[data-bot-over]");
  const panel = page.getByTestId("bot-action");
  const noAssistant = () => expect(app.windows().some(w => w.url().includes("#bot-desktop?"))).toBe(false);
  return { bot, start, left, right, whole, point, review, hint, frame, panel, noAssistant };
}

test("07 drags across windows into a different file, the current diff and the entire scaled Git Review", async () => {
  const s = await launchStudio();
  try {
    const { page, app } = s;
    const { bot, start, left, right, whole, point, review, hint, frame, panel, noAssistant } = await setup(s);
    const check = async (name: string, title: string, match: RegExp, exclude: RegExp) => {
      await expect(frame).toHaveAttribute("data-drag-style", "prism");
      await expect(review.locator(".bot-drag-preview strong")).toHaveText(bot.name);
      await screenshot(app, "studio", "bot-review-" + name, review, "review");
      await page.mouse.up();
      await expect(hint).toHaveCount(0);
      await expect(frame).toHaveCount(0);
      const summary = panel.locator(".bot-brief-doc summary");
      await expect(summary).toContainText(title);
      await summary.click();
      const content = panel.getByLabel("引用内容 1");
      await expect(content).toHaveValue(match);
      await expect(content).not.toHaveValue(exclude);
      if (name === "diff") await screenshot(app, "studio", "bot-review-preview", page);
      noAssistant();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
    };
    await start(left);
    await expect(hint).toContainText("检查文件 · Seed.ts");
    await check("file", "文件 · Seed.ts", /Seed\.ts[\s\S]*\+const seeds = 2/, /leaves|Leaf\.ts/);
    await expect(left).toHaveAttribute("aria-current", "false");
    await start(whole);
    await expect(hint).toContainText("整个 Review");
    await point(right);
    await expect(hint).toContainText("检查差异 · Leaf.ts");
    await check("diff", "文件差异 · Leaf.ts", /Leaf\.ts[\s\S]*-const leaves = 1;[\s\S]*\+const leaves = 2;/, /seeds|Seed\.ts/);
    await start(whole);
    await expect(hint).toContainText("整个 Review · 2 个文件");
    await check("all", "Git Review · 2 个文件", /工作区改动[\s\S]*Leaf\.ts[\s\S]*Seed\.ts/, /const leaves|const seeds/);
    expect(await s.api("GET", "/api/bots/" + bot.id + "/chats")).toHaveLength(0);
  } finally { await s.close(); }
});

test("94 reuses a single avatar across review, desktop and workbench, cancels and retains external capture", async () => {
  const s = await launchStudio();
  try {
    const { page, app } = s;
    const { start, left, point, hint, frame, panel, noAssistant } = await setup(s);
    const overlays = () => app.windows().filter(w => w.url().startsWith("data:text/html"));
    await start();
    await expect.poll(() => overlays().length).toBe(1);
    const ghost = overlays()[0]!;
    await expect(ghost.locator("strong")).toHaveText("薄荷");
    await expect(ghost.locator("div > span")).toContainText("松手取景预览");
    await point(left);
    await expect(hint).toContainText("Seed.ts");
    await point();
    await expect(frame).toHaveCount(0);
    await expect(hint).toHaveCount(0);
    expect(overlays()).toHaveLength(1);
    expect(overlays()[0]).toBe(ghost);
    await page.mouse.move(520, 280);
    await expect(page.locator(".bot-drag-preview .bot-avatar")).toBeVisible();
    await point(left);
    await page.mouse.move(-15, 280);
    await expect(hint).toContainText("Seed.ts");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(hint).toHaveCount(0);
    await expect(frame).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    noAssistant();
    await app.evaluate(() => { Object.assign(globalThis, { __amoOutside: { kind: "window", title: "窗外示例" } }); });
    await start();
    await page.mouse.up();
    await expect.poll(() => app.windows().some(w => w.url().includes("#bot-desktop?"))).toBe(true);
    const desk = app.windows().find(w => w.url().includes("#bot-desktop?"))!;
    await expect(desk.getByTestId("outside-card")).toContainText("窗外示例");
    await expect(panel).toHaveCount(0);
  } finally { await s.close(); }
});
