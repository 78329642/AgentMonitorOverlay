import { execFileSync } from "node:child_process";
import { selectSettingsPage } from "../support/settings.js";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { OpenInApps, OpenInResult, Session, Task, Workspace } from "@amo-studio/protocol";
import { defaultClaudeScript, defaultScript, DEMO_FILE, DEMO_FILE_TEXT } from "@amo-studio/testkit";
import { launchStudio, screenshot, settlePaint, type Studio, confirmBookmarkNote } from "../support/studio.js";

// S12-C: files in the conversation. Names in a reply, tool rows and file chips become links when the file exists. Stage
// 13 (S13-A): a click opens the viewer window (查看器: one preview window, reused until 固定), Ctrl+click VS Code, a
// right click the file menu (在查看器中打开 / 在侧栏预览 / 查看未提交的改动 / … / 加书签, in groups, a letter each); a finished turn lists the files it
// changed and shows each one's diff in the quick look. Test mode records VS Code / Explorer launches (dryRun).

let studio: Studio | undefined;

test.afterEach(async () => {
  await studio?.close();
  studio = undefined;
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=AMO Test", "-c", "user.email=amo@test.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true });

/** The next open-in request: what was asked and what the Host answered. */
async function nextOpenIn(page: Page, act: () => Promise<void>): Promise<{ asked: { path: string; app: string; line?: number }; result: OpenInResult }> {
  const response = page.waitForResponse((r) => r.url().includes("/api/open-in") && r.request().method() === "POST");
  await act();
  const r = await response;
  return { asked: r.request().postDataJSON() as { path: string; app: string; line?: number }, result: (await r.json()) as OpenInResult };
}

/** The next window the app opens (a viewer, a review), once loaded. */
async function nextWindow(app: ElectronApplication, act: () => Promise<void>): Promise<Page> {
  const opened = app.waitForEvent("window");
  await act();
  const win = await opened;
  await win.waitForLoadState("domcontentloaded");
  return win;
}

const viewers = (app: ElectronApplication) => app.windows().filter((w) => w.url().includes("#viewer"));

test("Windows drive links in a reply open the named file at its line", async () => {
  test.skip(process.platform !== "win32", "Windows drive paths");
  studio = await launchStudio({ transcriptView: "compact", mockScript: ({ lastUserText }) => ({ kind: "text", text: lastUserText }) });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  const plain = join(dir, "source.txt");
  const spaced = join(dir, "source (local).txt");
  writeFileSync(plain, "first line\nplain file\n");
  writeFileSync(spaced, "first line\nfile with spaces and parentheses\n");
  const drivePath = encodeURI(plain.replaceAll("\\", "/"));
  const spacedPath = spaced.replaceAll("\\", "/");
  const { id: workspaceId } = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", {
    title: "Windows drive links",
    workspaceId,
    firstSession: {
      profileId: "codex-mock",
      text: `[Drive path](${drivePath}:1) · [Slash drive path](/${drivePath}:2) · [Path with spaces](<${spacedPath}:2>)`,
    },
  });
  await page.getByTestId("task-card").first().click();
  const reply = page.getByTestId("msg-agent").filter({ hasText: "Drive path" });
  await expect(reply).toBeVisible({ timeout: 30_000 });

  const driveLink = reply.getByRole("link", { name: "Drive path", exact: true });
  const slashDriveLink = reply.getByRole("link", { name: "Slash drive path", exact: true });
  const spacedLink = reply.getByRole("link", { name: "Path with spaces", exact: true });
  await expect(driveLink).toHaveAttribute("data-path", plain);
  await expect(slashDriveLink).toHaveAttribute("data-path", plain);
  await expect(spacedLink).toHaveAttribute("data-path", spaced);
  await screenshot(app, "studio", "chat-windows-drive-links", page);

  const viewer = await nextWindow(app, () => driveLink.click());
  await expect(viewer.getByTestId("viewer-name")).toHaveText("source.txt");
  await expect(viewer.getByTestId("viewer-lines")).toHaveText("第 1 行");
  await slashDriveLink.click();
  await expect(viewer.getByTestId("viewer-lines")).toHaveText("第 2 行");

  await spacedLink.click();
  await expect(viewer.getByTestId("viewer-name")).toHaveText("source (local).txt");
  await expect(viewer.getByTestId("viewer-lines")).toHaveText("第 2 行");
  await expect(viewer.getByTestId("viewer-code")).toContainText("file with spaces and parentheses");
});

test("parenthesized Windows paths in messages open existing files", async () => {
  test.skip(process.platform !== "win32", "Windows drive paths");
  studio = await launchStudio({ transcriptView: "compact", mockScript: ({ lastUserText }) => ({ kind: "text", text: lastUserText }) });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  const common = join(dir, ".data", "common");
  mkdirSync(common, { recursive: true });
  const report = join(common, "upstream-master-review.md");
  const notes = join(common, "review notes.txt");
  writeFileSync(report, "# Review report\n");
  writeFileSync(notes, "first line\nreview notes\n");
  const reportPath = report.replaceAll("\\", "/");
  const notesPath = `/${notes.replaceAll("\\", "/")}:2`;
  const missingPath = join(common, "missing.md").replaceAll("\\", "/");
  const { id: workspaceId } = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", {
    title: "Parenthesized files",
    workspaceId,
    firstSession: { profileId: "codex-mock", text: `(${reportPath})\n\n(${notesPath})\n\n(${missingPath})` },
  });
  await page.getByTestId("task-card").first().click();
  const user = page.getByTestId("msg-user");
  const reply = page.getByTestId("msg-agent");
  await expect(reply).toBeVisible({ timeout: 30_000 });
  for (const message of [user, reply]) {
    await expect(message.getByRole("link", { name: reportPath, exact: true })).toHaveAttribute("data-path", report);
    await expect(message.getByRole("link", { name: notesPath, exact: true })).toHaveAttribute("data-path", notes);
    await expect(message.getByTestId("file-link")).toHaveCount(2);
    await expect(message).toContainText(`(${missingPath})`);
  }
  const viewer = await nextWindow(app, () => user.getByRole("link", { name: reportPath, exact: true }).click());
  await expect(viewer.getByTestId("viewer-rendered")).toContainText("Review report");
  await reply.getByRole("link", { name: notesPath, exact: true }).click();
  await expect(viewer.getByTestId("viewer-name")).toHaveText("review notes.txt");
  await expect(viewer.getByTestId("viewer-lines")).toHaveText("第 2 行");
  await screenshot(app, "studio", "chat-parenthesized-drive-paths", page);
});

test("explicit directory links in a reply open their folders in Explorer", async () => {
  studio = await launchStudio({ transcriptView: "compact", mockScript: ({ lastUserText }) => ({ kind: "text", text: lastUserText }) });
  const { app, page } = studio;
  const dir = studio.workspace("alpha");
  const prefab = join(dir, "Assets", "Prefab Files");
  const sprite = join(dir, "Assets", "Sprite");
  mkdirSync(prefab, { recursive: true });
  mkdirSync(sprite, { recursive: true });
  const { id: workspaceId } = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", {
    title: "看交付目录",
    workspaceId,
    firstSession: {
      profileId: "codex-mock",
      text: `[Prefab 目录](${encodeURI(prefab.replaceAll("\\", "/"))}) · [Sprite 目录](Assets/Sprite)\n\n\`Assets/Sprite\` · [不存在的目录](Assets/Missing)`,
    },
  });
  await page.getByTestId("task-card").first().click();
  const reply = page.getByTestId("msg-agent").filter({ hasText: "Prefab 目录" });
  await expect(reply).toBeVisible({ timeout: 30_000 });

  for (const [label, path] of [["Prefab 目录", prefab], ["Sprite 目录", sprite]] as const) {
    const folder = reply.getByText(label, { exact: true });
    await expect(folder).toHaveAttribute("data-path", path, { timeout: 4_000 });
    await expect(folder).toHaveRole("link");
    const { asked, result } = await nextOpenIn(page, () => folder.click());
    expect(asked).toEqual({ app: "explorer", path });
    expect(result).toEqual({ app: "explorer", path, dryRun: true });
  }

  const folder = reply.getByRole("link", { name: "Sprite 目录" });
  const viaKeyboard = await nextOpenIn(page, () => folder.press("Enter"));
  expect(viaKeyboard.asked).toEqual({ app: "explorer", path: sprite });
  await folder.click({ button: "right" });
  const menu = page.getByTestId("file-menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["在资源管理器中打开E", "复制路径C", "复制名称N"]);
  const viaMenu = await nextOpenIn(page, () => menu.getByRole("menuitem", { name: "在资源管理器中打开" }).click());
  expect(viaMenu.asked).toEqual({ app: "explorer", path: sprite });

  await expect(reply.locator("code", { hasText: "Assets/Sprite" })).toBeVisible();
  await expect(reply.getByTestId("file-link")).toHaveCount(2);
  expect(viewers(app)).toHaveLength(0);
  await screenshot(app, "studio", "chat-directory-links", page);
});

test("a web page named in the conversation opens in the viewer on a click, rendered; the browser is on the menu (2026-10-28)", async () => {
  studio = await launchStudio();
  const { app, page } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, "report.html"), "<!doctype html><title>报告</title><p>进度</p>\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
    title: "看报告",
    workspaceId: ws.id,
    firstSession: { profileId: "codex-mock", text: `看一下这份\n\n引用文件：\n- ${join(dir, "report.html")}` },
  });
  await page.getByTestId("task-card").first().click();
  const chip = page.getByTestId("msg-user").getByTestId("msg-file");
  await expect(chip).toHaveAttribute("data-file-link", "", { timeout: 30_000 });
  const viewer = await nextWindow(app, () => chip.click());
  await expect(viewer.getByTestId("viewer-rendered")).toHaveAttribute("data-kind", "html");
  await chip.click({ button: "right" });
  const menu = page.getByTestId("file-menu");
  await expect(menu.getByRole("menuitem").first()).toHaveAccessibleName("在查看器中打开");
  await expect(menu.getByRole("menuitem", { name: "用浏览器打开" })).toHaveAttribute("aria-keyshortcuts", "W");
  // Its letter opens it.
  const open = await nextOpenIn(page, () => page.keyboard.press("w"));
  expect(open.asked).toMatchObject({ path: join(dir, "report.html"), app: "default" });
  expect(open.result).toMatchObject({ app: "default", dryRun: true });
  await expect(menu).toHaveCount(0);

  await chip.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "复制源文件", exact: true }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { __amoCopiedFile?: string }).__amoCopiedFile)).toBe(join(dir, "report.html"));
  const lastCopied = () => app.evaluate(() => (globalThis as { __amoCopied?: string[] }).__amoCopied?.at(-1));
  await chip.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "复制名称", exact: true }).click();
  await expect.poll(lastCopied).toBe("report.html");
  await expect(menu).toHaveCount(0);
  await chip.click({ button: "right" });
  await page.keyboard.press("c");
  await expect.poll(lastCopied).toBe(join(dir, "report.html"));
  await chip.click({ button: "right" });
  await page.keyboard.press("n");
  await expect.poll(lastCopied).toBe("report.html");
  await expect(menu).toHaveCount(0);
});

async function approveUntilAnswered(page: Page, answer: string) {
  const deadline = Date.now() + 90_000;
  while (!(await page.getByTestId("msg-agent").filter({ hasText: answer }).count())) {
    if (Date.now() > deadline) throw new Error("the turn did not finish");
    const approve = page.getByTestId("approval").filter({ has: page.getByRole("button", { name: "批准" }) }).first();
    if (await approve.count()) await approve.getByRole("button", { name: "批准" }).click().catch(() => undefined);
    await page.waitForTimeout(150);
  }
}

test("names of existing files in a reply open the viewer, the quick look, VS Code and Explorer", async () => {
  studio = await launchStudio();
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, DEMO_FILE), DEMO_FILE_TEXT);
  writeFileSync(join(dir, "README.md"), "# 导入器\n\n从接口拉数据，**失败时重试**。\n\n- `importer.py`：入口\n- 接口文档见 [API 说明](https://example.com/api)\n\n> 重试间隔用 *指数退避*。\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  const { vscode } = await studio.api<OpenInApps>("GET", "/api/open-in/apps");
  await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
    title: "看文件",
    workspaceId: ws.id,
    firstSession: { profileId: "codex-mock", text: `[[files]] 入口在哪\n\n引用文件：\n- ${join(dir, "README.md")}` },
  });
  await page.getByTestId("task-card").first().click();
  const reply = page.getByTestId("msg-agent").filter({ hasText: "入口在" });
  await expect(reply).toBeVisible({ timeout: 60_000 });

  // Only names of files that exist are links: importer.py:4 and the README link, not missing/nope.ts or the command.
  const links = reply.getByTestId("file-link");
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveText("importer.py:4");
  await expect(links.first()).toHaveAttribute("data-path", join(dir, DEMO_FILE));
  await expect(reply.locator("code", { hasText: "missing/nope.ts" })).toBeVisible();
  // The code block is coloured.
  await expect(reply.locator(".md-pre span[style]").first()).toBeVisible();

  // The person's file chip is a link too.
  const chip = page.getByTestId("msg-user").getByTestId("msg-file");
  await expect(chip).toHaveAttribute("data-file-link", "");

  // Click: the viewer window, scrolled to line 4 and marking it, with colours; the conversation keeps its right column.
  const viewer = await nextWindow(app, () => links.first().click());
  await expect(viewer.getByTestId("viewer-name")).toHaveText(DEMO_FILE);
  await expect(viewer.getByTestId("viewer-lines")).toHaveText("第 4 行");
  await expect(viewer.getByTestId("viewer-code")).toHaveAttribute("data-highlighted", "");
  await expect(viewer.locator(".gr-line.marked")).toHaveAttribute("data-line", "new:4");
  await expect(viewer.locator(".gr-line.marked")).toContainText("def fetch(url):");
  await expect(page.getByTestId("file-preview")).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "任务侧栏" })).toBeVisible();
  await screenshot(app, "stage-13", "S13-A-viewer-code", viewer, "viewer");

  // VS Code at the line (when this machine has it), Explorer with the file selected; 标记 marks it.
  if (vscode) {
    const open = await nextOpenIn(viewer, () => viewer.getByTestId("viewer-vscode").click());
    expect(open.asked).toMatchObject({ path: join(dir, DEMO_FILE), app: "vscode", line: 4 });
    expect(open.result.dryRun).toBe(true);
  } else await expect(viewer.getByTestId("viewer-vscode")).toHaveCount(0);
  const reveal = await nextOpenIn(viewer, () => viewer.getByTestId("viewer-reveal").click());
  expect(reveal.asked).toMatchObject({ path: join(dir, DEMO_FILE), app: "explorer" });
  expect(reveal.result).toMatchObject({ app: "explorer", dryRun: true });
  await viewer.getByTestId("mark-file").click();
  await confirmBookmarkNote(viewer, "demo 的入口");
  await expect(viewer.getByTestId("toast")).toContainText("书签添加成功");
  await expect(viewer.getByTestId("mark-file")).toHaveText("已加书签");

  // The README link (#L2) opens rendered; source still marks the exact line.
  await links.last().click();
  await expect(viewer.getByTestId("viewer-name")).toHaveText("README.md");
  await expect(viewer.locator(".fp-md strong")).toHaveText("失败时重试");
  await viewer.getByRole("button", { name: "源码" }).click();
  await expect(viewer.locator(".gr-line.marked")).toHaveAttribute("data-line", "new:2");
  await viewer.getByRole("button", { name: "渲染" }).click();
  await expect(viewer.locator(".fp-md strong")).toHaveText("失败时重试");
  await expect(viewer.locator(".fp-md .md-link")).toHaveText("API 说明");
  expect(viewers(app)).toHaveLength(1);
  await screenshot(app, "stage-13", "S13-A-viewer-markdown", viewer, "viewer");

  // 置顶 left of 最小化 (问题 #3): the window goes above the others, and back.
  const onTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop() && w.webContents.getURL().includes("#viewer")).map((w) => w.webContents.getURL()));
  const pinButton = viewer.getByTestId("win-pin");
  await expect(viewer.getByTestId("win-controls").locator("button").first()).toHaveAttribute("data-testid", "win-pin");
  await expect(pinButton).toHaveAttribute("aria-pressed", "false");
  await pinButton.click();
  await expect(pinButton).toHaveAttribute("aria-pressed", "true");
  await expect.poll(onTop).toEqual([viewer.url()]);
  await screenshot(app, "stage-13", "S13-A-viewer-on-top", viewer, "viewer");
  await pinButton.click();
  await expect(pinButton).toHaveAttribute("aria-pressed", "false");
  await expect.poll(onTop).toEqual([]);

  // 锁定 (was 固定, 问题 #3): that window stays as it is, and the next file opens in a new preview window, which the chip then reuses.
  await viewer.getByTestId("viewer-pin").click();
  await expect(viewer.getByTestId("viewer-pin")).toHaveText("已锁定");
  const second = await nextWindow(app, () => links.first().click());
  await expect(second.getByTestId("viewer-name")).toHaveText(DEMO_FILE);
  await expect(second.getByTestId("viewer-pin")).toHaveText("锁定");
  await chip.click();
  await expect(second.getByTestId("viewer-name")).toHaveText("README.md");
  await expect(viewer.getByTestId("viewer-name")).toHaveText("README.md");
  await expect(viewer.locator(".fp-md strong")).toBeVisible();
  expect(viewers(app)).toHaveLength(2);

  // Ctrl+click goes straight to VS Code.
  if (vscode) {
    const open = await nextOpenIn(page, () => links.first().click({ modifiers: ["Control"] }));
    expect(open.asked).toMatchObject({ app: "vscode", line: 4 });
  }

  // Right click: the file menu, in groups, a letter each. 在侧栏预览 (P) the README (linked at #L2): source first, marking
  // line 2; then rendered.
  await links.last().click({ button: "right" });
  const menu = page.getByTestId("file-menu");
  const items: Array<[string, string]> = [["在查看器中打开", "O"], ["在侧栏预览", "P"], ["查看未提交的改动", "D"], ...(vscode ? [["用 VS Code 打开", "V"] as [string, string]] : []), ["在资源管理器中显示", "E"], ["复制源文件", "F"], ["复制路径", "C"], ["复制名称", "N"], ["加书签", "B"]];
  await expect(menu.getByRole("menuitem")).toHaveText(items.map(([label, key]) => label + key));
  await expect(menu.getByRole("group")).toHaveCount(3);
  await screenshot(app, "stage-13", "S13-A-file-menu", page);
  await page.keyboard.press("p");
  await expect(menu).toHaveCount(0);
  const preview = page.getByTestId("file-preview");
  await expect(preview.getByTestId("file-preview-name")).toHaveText("README.md:2");
  await expect(preview.locator(".fp-row.marked")).toHaveAttribute("data-line", "2");
  await expect(page.getByRole("complementary", { name: "任务侧栏" })).toHaveCount(0);
  await preview.getByRole("button", { name: "渲染" }).click();
  await expect(preview.locator(".fp-md strong")).toHaveText("失败时重试");
  // 标记 from the quick look: marks the file at the line; then "已标记" (accent).
  await preview.getByTestId("mark-file").click();
  await confirmBookmarkNote(page);
  await expect(preview.getByTestId("mark-file")).toHaveText("已加书签");
  await expect(preview.getByTestId("mark-file")).toHaveAttribute("data-marked", "");

  // Esc closes it; the right column comes back.
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "任务侧栏" })).toBeVisible();

  // The session bar's ⋯ (2026-11-03, 问题 #15: out of the bar): the working directory in Explorer (and VS Code).
  await page.getByTestId("session-more").click();
  if (vscode) await expect(page.getByTestId("session-vscode")).toBeVisible();
  const folder = await nextOpenIn(page, () => page.getByTestId("session-explorer").click());
  expect(folder.asked).toMatchObject({ path: ws.path, app: "explorer" });
  await expect(page.getByTestId("session-menu")).toHaveCount(0);
});

test("a finished turn lists the files it changed; each opens its diff, then the file; 用 git diff 看", async () => {
  studio = await launchStudio({ transcriptView: "standard" });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, DEMO_FILE), DEMO_FILE_TEXT);
  writeFileSync(join(dir, "notes.md"), "# 笔记\n\n没有改动的文件。\n");
  writeFileSync(join(dir, "aaa-other.txt"), "before\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  writeFileSync(join(dir, "aaa-other.txt"), "after\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", {
    title: "导入重试",
    workspaceId: ws.id,
    firstSession: { profileId: "codex-mock", text: `[[demo]] 给导入器加上重试\n\n引用文件：\n- ${join(dir, "notes.md")}` },
  });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, "retries");

  const turn = page.getByTestId("turn").last();
  const changes = turn.getByTestId("turn-changes");
  await expect(changes).toBeVisible();
  await expect(changes).toContainText("改动了 1 个文件");
  const row = changes.getByTestId("turn-change");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(DEMO_FILE);
  await expect(row).toContainText("+12");
  await expect(changes.getByTestId("turn-changes-review")).toHaveText("在 Review 里看");

  // The turn's diff in the quick look; a click on 打开文件 shows the file as it is now (patched).
  await row.click();
  const preview = page.getByTestId("file-preview");
  const diff = preview.getByTestId("file-preview-diff");
  await expect(diff).toBeVisible();
  await expect(diff.locator(".fp-diff-row.add").first()).toBeVisible();
  await expect(diff).toContainText("retries=3");
  await screenshot(app, "stage-12", "S12-C-turn-changes", page);
  await preview.getByRole("button", { name: "打开文件" }).click();
  await expect(preview.getByTestId("file-preview-code")).toContainText("def fetch(url, retries=3, backoff=0.5):");
  await preview.getByRole("button", { name: "本轮改动" }).click();
  await expect(diff).toBeVisible();

  // The work rows: the read row's file name opens the viewer; the diff card's header is a link too.
  await turn.getByTestId("turn-fold").click();
  await turn.getByTestId("process-group").getByRole("button").first().click();
  const read = turn.locator('[data-testid="tool"][data-kind="read"]');
  const viewer = await nextWindow(app, () => read.getByTestId("file-link").click());
  await expect(viewer.getByTestId("viewer-name")).toHaveText(DEMO_FILE);
  await expect(viewer.getByTestId("viewer-code")).toContainText("def fetch(url, retries=3, backoff=0.5):");
  const edit = turn.locator('[data-testid="tool"][data-kind="edit"]');
  await edit.locator(".pr-title").click();
  await expect(edit.locator(".pr-diff-head").getByTestId("file-link")).toHaveText(DEMO_FILE);
  await screenshot(app, "stage-12", "S12-C-tool-rows", page);

  // The viewer's 改动 mode: the project's Git Review inside the window, at this file.
  await viewer.getByTestId("viewer-mode-changes").click();
  await expect(viewer.getByTestId("review-file-head")).toContainText(DEMO_FILE);
  await expect(viewer.locator(".gr-line.add").filter({ hasText: "retries=3" }).first()).toBeVisible();
  await screenshot(app, "stage-13", "S13-A-viewer-changes", viewer, "viewer");
  await viewer.getByTestId("viewer-mode-file").click();
  await expect(viewer.getByTestId("viewer-code")).toBeVisible();

  // Later edits and commits must not change the recorded diff opened from this turn.
  writeFileSync(join(dir, DEMO_FILE), "def fetch(url, retries=99):\n    pass\n");
  git(dir, "add", DEMO_FILE);
  git(dir, "commit", "-q", "-m", "later edit");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await settlePaint(page);
  await row.click({ button: "right" });
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await screenshot(app, "studio", "file-menu-review", page);
  const review = await nextWindow(app, () => page.getByTestId("file-menu").getByRole("menuitem", { name: "在 Review 里看" }).click());
  await expect(review.getByTestId("review-file-head")).toContainText(DEMO_FILE);
  await expect(review.getByTestId("turn-review")).toBeVisible();
  await expect(review.getByTestId("review-scope")).toHaveText("本轮改动");
  await expect(review.getByTestId("review-file")).toHaveCount(1);
  await expect(review.getByTestId("review-file")).toHaveAttribute("aria-current", "true");
  await expect(review.locator(".gr-line.add").filter({ hasText: "retries=3" }).first()).toBeVisible();
  await expect(review.getByTestId("diff-lines")).not.toContainText("retries=99");
  await expect(review.getByRole("button", { name: "历史", exact: true })).toHaveCount(0);
  await screenshot(app, "studio", "file-menu-review-selected", review, "review");
  await review.getByRole("button", { name: "左右对照", exact: true }).click();
  await expect(review.locator(".gr-cell.new.add").filter({ hasText: "retries=3" }).first()).toBeVisible();
  await review.getByTestId("diff-cell-new").filter({ hasText: "retries=3" }).first().getByTestId("add-comment").click();
  await review.getByTestId("comment-draft").getByRole("textbox").fill("检查这一轮的重试次数");
  await review.getByTestId("comment-draft").getByRole("button", { name: "保存", exact: true }).click();
  await expect(review.getByTestId("review-comment")).toContainText("检查这一轮的重试次数");
  await review.getByRole("button", { name: "单栏", exact: true }).click();
  await expect(review.getByTestId("review-comment")).toContainText("检查这一轮的重试次数");
  // The card header and R both reopen the same recorded turn window.
  await changes.getByTestId("turn-changes-review").click();
  await row.click({ button: "right" });
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("r");
  await expect(page.getByTestId("file-menu")).toHaveCount(0);
  await expect(review.getByTestId("review-file-head")).toContainText(DEMO_FILE);
  expect(app.windows().filter((w) => w.url().includes("#review"))).toHaveLength(1);
  // The explicit Git action continues to open the repository's current changes in its own window.
  const reference = page.getByTestId("msg-user").getByTestId("msg-file");
  await reference.scrollIntoViewIfNeeded();
  await settlePaint(page);
  await reference.click({ button: "right" });
  await expect(page.getByTestId("file-menu").getByRole("menuitem", { name: "查看未提交的改动" })).toBeEnabled();
  const gitReview = await nextWindow(app, () => page.keyboard.press("d"));
  await expect(gitReview.getByTestId("toast")).toHaveText(/这个文件没有未提交的改动/);
  await expect(gitReview.getByTestId("review-file-head")).toContainText("aaa-other.txt");
  await expect(review.getByTestId("turn-review")).toBeVisible();

  // The default dark skin, with the turn's diff open again.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await row.click();
  await expect(diff).toBeVisible();
  await screenshot(app, "stage-12", "S12-C-turn-changes-dark", page);
});

test("会话改动汇总多轮文件记录，并随当前会话切换", async () => {
  const first = "添加导入器";
  const second = "再修改导入次数并补一份说明";
  const patches: Record<string, string[]> = {
    [first]: [`*** Add File: ${DEMO_FILE}`, "+def fetch(url, retries=3):", "+    pass"],
    [second]: [`*** Update File: ${DEMO_FILE}`, "@@", "-def fetch(url, retries=3):", "+def fetch(url, retries=5):", "     pass",
      "*** Add File: retry-notes.md", "+Retries are now set to five."],
  };
  studio = await launchStudio({ transcriptView: "standard", mockScript: (req) => {
    const patch = patches[req.lastUserText];
    if (!patch) return defaultScript(req);
    if (req.afterToolOutput) return { kind: "text", text: `已完成：${req.lastUserText}` };
    return { kind: "custom_tool_call", name: "apply_patch", input: ["*** Begin Patch", ...patch, "*** End Patch"].join("\n") };
  } });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, "aaa-other.txt"), "before\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  writeFileSync(join(dir, "aaa-other.txt"), "after\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  const { task, session } = await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", {
    title: "导入重试",
    workspaceId: ws.id,
    firstSession: { profileId: "codex-mock", text: first },
  });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, `已完成：${first}`);

  const sessionChanges = page.getByTestId("task-session-changes");
  await expect(page.getByTestId("task-review").locator("xpath=following-sibling::button[1]")).toHaveText("会话改动");
  await screenshot(app, "studio", "task-session-changes", page);
  const turnReview = await nextWindow(app, () => page.getByTestId("turn-changes-review").click());
  await expect(turnReview.getByTestId("review-scope")).toHaveText("本轮改动");

  await page.getByTestId("sidebar-collapse").click();
  const rail = page.locator(".sidebar-rail");
  const railChanges = rail.getByRole("button", { name: "会话改动", exact: true });
  await expect(rail.getByTestId("task-review").locator("xpath=following-sibling::button[1]")).toHaveAccessibleName("会话改动");
  await expect(railChanges.locator("xpath=following-sibling::button[1]")).toHaveAccessibleName("书签");
  await screenshot(app, "studio", "task-session-changes-collapsed", page);
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await screenshot(app, "studio", "task-session-changes-collapsed-dark", page);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

  // Both sidebar states open the same session window, refreshed when opened again.
  const sessionReview = await nextWindow(app, () => railChanges.click());
  await expect(sessionReview.getByTestId("review-scope")).toHaveText("会话改动");
  await expect(sessionReview.getByTestId("review-file")).toHaveCount(1);
  await expect(sessionReview.getByTestId("diff-lines")).toContainText("retries=3");
  await page.getByTestId("sidebar-expand").click();

  await studio.api("POST", `/api/sessions/${session.id}/messages`, { text: second });
  await approveUntilAnswered(page, `已完成：${second}`);
  await expect(page.getByTestId("turn").last().getByTestId("turn-changes")).toContainText("改动了 2 个文件");
  await studio.api("POST", `/api/sessions/${session.id}/messages`, { text: "只解释，不改文件" });
  await expect(page.getByTestId("msg-agent").last()).toContainText("MOCK: 只解释，不改文件");
  await expect(page.getByTestId("turn").last().getByTestId("turn-changes")).toHaveCount(0);
  await sessionChanges.click();
  await expect(sessionReview.getByTestId("review-file")).toHaveCount(2);
  const sessionDiff = sessionReview.getByTestId("diff-lines");
  // Default Git net diff merges repeated edits to DEMO_FILE and still excludes unrelated repo changes (aaa-other.txt).
  await expect(sessionReview.getByTestId("review-file-head")).toContainText("已合并 2 次编辑");
  await expect(sessionReview.getByTestId("review-file-head")).toContainText("+2");
  await expect(sessionDiff).toContainText("retries=5");
  await expect(sessionDiff).not.toContainText("retries=3");
  await screenshot(app, "studio", "session-changes-review", sessionReview, "review");

  // Switching to 编辑过程 still shows per-edit history in order.
  await sessionReview.getByRole("button", { name: "编辑过程", exact: true }).click();
  await expect(sessionReview.getByTestId("review-file-head")).toContainText("记录了 2 次改动");
  await expect(sessionReview.getByTestId("review-file-head")).toContainText("+3");
  await expect(sessionDiff.getByTestId("diff-hunk").first()).toContainText("第 1 次改动");
  await expect(sessionDiff).toContainText("retries=3");
  await expect(sessionDiff).toContainText("retries=5");
  await sessionReview.getByRole("button", { name: "Git 差异", exact: true }).click();

  await sessionReview.getByTestId("review-file").filter({ hasText: "retry-notes.md" }).click();
  await expect(sessionDiff).toContainText("Retries are now set to five.");
  await expect(sessionReview.getByTestId("review-file-head")).toContainText("+1");
  await expect(sessionReview.getByTestId("review-file").filter({ hasText: "aaa-other.txt" })).toHaveCount(0);
  await expect(turnReview.getByTestId("diff-lines")).toContainText("retries=3");
  await expect(turnReview.getByTestId("diff-lines")).not.toContainText("retries=5");
  expect(app.windows().filter((w) => w.url().includes("turnItem="))).toHaveLength(1);
  expect(app.windows().filter((w) => w.url().includes("sessionChanges="))).toHaveLength(1);

  const shell = `node -e "require('node:fs').writeFileSync('script-edited.txt', 'shell change')"`;
  await studio.api("POST", `/api/tasks/${task.id}/sessions`, { profileId: "codex-mock", text: `脚本写入文件 [[shell: ${shell}]]` });
  await page.getByTestId("session-row").filter({ hasText: "脚本写入文件" }).click();
  await approveUntilAnswered(page, "MOCK-DONE");
  await expect(page.getByTestId("turn-changes")).toContainText("script-edited.txt");
  await expect(page.getByTestId("turn-changes")).toContainText("改动了 1 个文件");
  await expect(sessionChanges).toBeEnabled();
  const scriptReview = await nextWindow(app, () => sessionChanges.click());
  await expect(scriptReview.getByTestId("review-scope")).toHaveText("会话改动");
  await expect(scriptReview.getByTestId("review-file")).toHaveText([/script-edited\.txt.*\+1/]);
  await expect(scriptReview.getByTestId("diff-lines")).toContainText("shell change");
  await expect(scriptReview.getByTestId("script-evidence")).toHaveCount(0);
  await scriptReview.locator("summary").click();
  await expect(scriptReview.locator("details pre")).toContainText("writeFileSync");
  await screenshot(app, "studio", "session-changes-script", scriptReview, "review");

  // Switching scope to 整个任务 aggregates files from both sessions of this task, still excluding aaa-other.txt.
  await scriptReview.getByTestId("session-scope-switch").getByRole("button", { name: /整个任务/ }).click();
  await expect(scriptReview.getByTestId("review-scope")).toHaveText("任务改动");
  await expect(scriptReview.getByTestId("review-file")).toHaveCount(3);
  await expect(scriptReview.getByTestId("review-file").filter({ hasText: "aaa-other.txt" })).toHaveCount(0);
  await screenshot(app, "studio", "session-changes-task-scope", scriptReview, "review");

  // Comments stay isolated per scope and stale comments do not revive when switching files (P1-G).
  await scriptReview.getByTestId("review-file").filter({ hasText: DEMO_FILE }).click();
  await scriptReview.locator(".gr-line.add").first().hover();
  await scriptReview.locator(".gr-line.add").first().getByTestId("add-comment").click();
  const commentDraft = scriptReview.getByTestId("comment-draft");
  await commentDraft.getByRole("textbox").fill("任务范围批注");
  await commentDraft.getByRole("button", { name: "保存" }).click();
  await expect(scriptReview.getByTestId("review-draft-count")).toHaveText("草稿批注 1 条");
  // Modify the commented line on disk and refresh: comment becomes stale and stays non-sendable even after switching to another file.
  writeFileSync(join(dir, DEMO_FILE), "def fetch(url, retries=9):\n    pass\n");
  await scriptReview.getByTestId("session-review-refresh").click();
  await expect(scriptReview.getByTestId("review-draft-count")).toHaveText("草稿批注 0 条");
  await scriptReview.getByTestId("review-file").filter({ hasText: "retry-notes.md" }).click();
  await expect(scriptReview.getByTestId("review-draft-count")).toHaveText("草稿批注 0 条");
  // Restore DEMO_FILE back to retries=5 and verify comment becomes valid again in task scope, while staying 0 in 当前会话.
  writeFileSync(join(dir, DEMO_FILE), "def fetch(url, retries=5):\n    pass\n");
  await scriptReview.getByTestId("session-review-refresh").click();
  await expect(scriptReview.getByTestId("review-draft-count")).toHaveText("草稿批注 1 条");
  await scriptReview.getByTestId("session-scope-switch").getByRole("button", { name: "当前会话" }).click();
  await expect(scriptReview.getByTestId("review-draft-count")).toHaveText("草稿批注 0 条");

  // Committing mid-task moves files to 无净改动 under 未提交, and 自开始至今 restores their net diff.
  git(dir, "add", "script-edited.txt");
  git(dir, "commit", "-q", "-m", "commit script change");
  await scriptReview.getByTestId("session-review-refresh").click();
  await expect(scriptReview.getByTestId("session-file-clean")).toBeVisible();
  await scriptReview.getByTestId("session-git-range").getByRole("button", { name: "自开始至今" }).click();
  await expect(scriptReview.getByTestId("diff-lines")).toContainText("shell change");
  await scriptReview.getByTestId("session-git-range").getByRole("button", { name: "未提交" }).click();

  // A later writer in the shared folder changes Git working diff, while 编辑过程 preserves this session's recorded patch.
  writeFileSync(join(dir, "script-edited.txt"), "later unrelated change\n");
  const worktreeReview = await nextWindow(app, () => page.getByTestId("task-review").click());
  const working = worktreeReview.getByRole("button", { name: "工作区改动", exact: true });
  await expect(working).toHaveAttribute("aria-pressed", "true");
  const shellFile = worktreeReview.getByTestId("review-file").filter({ hasText: "script-edited.txt" });
  await shellFile.click();
  await expect(worktreeReview.getByTestId("diff-lines")).toContainText("later unrelated change");
  await worktreeReview.getByRole("button", { name: "本分支全部", exact: true }).click();
  await expect(working).toHaveAttribute("aria-pressed", "false");
  await scriptReview.close();
  await page.getByTestId("sidebar-collapse").click();
  const railReview = await nextWindow(app, () => railChanges.click());
  await expect(railReview.getByTestId("review-file")).toHaveText([/script-edited\.txt/]);
  await railReview.getByRole("button", { name: "编辑过程", exact: true }).click();
  await expect(railReview.getByTestId("review-file")).toHaveText([/script-edited\.txt.*\+1/]);
  await expect(railReview.getByTestId("diff-lines")).toContainText("shell change");
  await expect(railReview.getByTestId("diff-lines")).not.toContainText("later unrelated change");
  await expect(working).toHaveAttribute("aria-pressed", "false");
  await expect(sessionReview.getByTestId("review-file")).toHaveCount(2);
});

test("explains a changed code file on request and reuses its local summary until the content changes", async () => {
  const explanation = "这个文件负责发出导入请求，并在网络不稳定时重试。导入流程通过它取得后续要处理的数据。";
  // The task comes first and the file after it as JSON (purpose.ts: a channel once ignored a task given only in the
  // system prompt); 这次改动做了什么 sends the turn's diff as `change`.
  const isPurpose = (text: string) => text.includes(`{"path":"${DEMO_FILE}","source":`);
  const isChange = (text: string) => text.includes(`{"path":"${DEMO_FILE}","change":`);
  const changeExplanation = "给导入器加上了失败重试。\n- 导入请求：网络不稳定时自动再试几次，不再一次失败就报错";
  studio = await launchStudio({ transcriptView: "standard", mockScript: (req) => {
    if (!isPurpose(req.lastUserText)) return defaultScript(req);
    if (req.lastUserText.includes("# New source version") && !req.afterToolOutput && req.tools.includes("collaboration.spawn_agent")) {
      return { kind: "function_call", namespace: "collaboration", name: "spawn_agent", arguments: { task_name: "unexpected", message: "This auxiliary summary must stay a single turn." } };
    }
    return { kind: "text", text: explanation };
  }, claudeMockScript: (req) => {
    // Short answers: the Host keeps no summary over 250 characters (the default echoes the whole request).
    if (isChange(req.lastUserText)) return { kind: "text", text: changeExplanation };
    if (isPurpose(req.lastUserText)) return { kind: "text", text: req.lastUserText.includes("Claude summary source") ? "Claude summary source：导入器的重试逻辑。" : "导入器的重试逻辑。" };
    return defaultClaudeScript(req);
  } });
  const { page, app, mock, claudeMock } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, DEMO_FILE), DEMO_FILE_TEXT);
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", { title: "导入重试", workspaceId: ws.id, firstSession: { profileId: "codex-mock", text: "[[demo]] 给导入器加上重试" } });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, "retries");

  const requests = () => mock!.requests.filter((r) => isPurpose(r.lastUserText) && !r.afterToolOutput);
  const button = page.getByRole("button", { name: `查看 ${DEMO_FILE} 的用途` });
  const details = page.getByTestId("turn-change-purpose-details");
  await expect(button).toBeVisible();
  expect(requests()).toHaveLength(0);

  await button.click();
  await expect(details).toContainText(explanation);
  await expect(details).toContainText("AI 总结");
  await expect(page.getByTestId("file-preview")).toHaveCount(0);
  expect(requests()).toHaveLength(1);
  expect(requests()[0]!.lastUserText).toContain("retries=3");
  expect(requests()[0]!.tools.filter((name) => /shell|exec_command|mcp|web_search|\bamo\b/.test(name))).toEqual([]);
  await screenshot(app, "studio", "changed-file-purpose", page);

  await button.click();
  await button.click();
  await expect(details).toContainText("本地缓存");
  expect(requests()).toHaveLength(1);

  appendFileSync(join(dir, DEMO_FILE), "\n# New source version\n");
  await button.click();
  await button.click();
  await expect(details).toContainText("AI 总结");
  expect(requests()).toHaveLength(2);
  expect(mock!.requests.some((r) => r.agentTask === "unexpected")).toBe(false);

  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置" });
  await selectSettingsPage(settings, "模型与渠道");
  await settings.getByRole("button", { name: "文件简介", exact: true }).click();
  const section = settings.getByRole("region", { name: "文件简介模型" });
  await expect(section.getByLabel("文件简介的模型渠道")).toHaveValue("");
  await section.getByLabel("文件简介的模型渠道").selectOption("claude-mock");
  await section.getByLabel("文件简介的型号").selectOption("mock-claude-b");
  await section.getByRole("button", { name: "保存", exact: true }).click();
  await expect(section.getByText("已保存文件简介模型")).toBeVisible();
  await settings.getByRole("button", { name: "快速选择", exact: true }).click();
  await settings.getByRole("button", { name: "文件简介", exact: true }).click();
  await expect(section.getByLabel("文件简介的型号")).toHaveValue("mock-claude-b");
  await screenshot(app, "studio", "file-purpose-model-settings", page);
  await settings.getByRole("button", { name: "关闭设置" }).click();

  await button.click();
  await button.click();
  await expect(details).toContainText("本地缓存");
  expect(claudeMock!.requests.some((r) => isPurpose(r.lastUserText))).toBe(false);

  appendFileSync(join(dir, DEMO_FILE), "\n# Claude summary source\n");
  await button.click();
  await button.click();
  await expect(details).toContainText("Claude summary source", { timeout: 30_000 });
  expect(claudeMock!.requests.find((r) => isPurpose(r.lastUserText))?.body.model).toBe("mock-claude-b");
  expect(requests()).toHaveLength(2);
  const state = await studio.api<{ sessions: Session[] }>("GET", "/api/state");
  expect(state.sessions).toHaveLength(1);
  expect(state.sessions[0]?.profileId).toBe("codex-mock");

  await page.getByTestId("turn-change").click();
  await expect(page.getByTestId("file-preview-diff")).toContainText("retries=3");

  // 这次改动做了什么 (2026-11-30): the ? beside 本轮改动 explains the turn's change in a floating box, kept in the Host's
  // memory. Read beside the code: a press on the diff leaves it open, its head moves it, its × closes it.
  const changeRequests = () => claudeMock!.requests.filter((r) => isChange(r.lastUserText));
  await page.getByTestId("fp-change-purpose").click();
  const dialog = page.getByRole("dialog", { name: "这次改动做了什么" });
  await expect(dialog.getByTestId("change-purpose-text")).toContainText("导入请求：网络不稳定时自动再试几次");
  await expect(dialog).toContainText("AI 总结");
  expect(changeRequests()).toHaveLength(1);
  expect(changeRequests()[0]!.lastUserText).toContain("retries=3");
  await page.getByTestId("file-preview-name").click();
  await expect(dialog).toBeVisible();
  const before = (await dialog.boundingBox())!;
  const head = (await dialog.getByTestId("change-purpose-drag").boundingBox())!;
  await page.mouse.move(head.x + 60, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + 20, head.y + head.height / 2 + 120, { steps: 5 });
  await page.mouse.up();
  const after = (await dialog.boundingBox())!;
  expect(Math.round(after.y - before.y)).toBe(120);
  expect(Math.round(after.x - before.x)).toBe(-40);
  await screenshot(app, "studio", "change-purpose-dialog", page);
  await dialog.getByTestId("change-purpose-close").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("file-preview")).toBeVisible();
  await page.getByTestId("fp-change-purpose").click();
  await expect(dialog).toContainText("本次运行中生成过");
  expect(changeRequests()).toHaveLength(1);
  await dialog.getByTestId("change-purpose-refresh").click();
  await expect(dialog).toContainText("AI 总结");
  expect(changeRequests()).toHaveLength(2);
  await dialog.getByTestId("change-purpose-text").click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("file-preview")).toBeVisible();
});

test("Git Review's file head explains the file and the diff in front (文件简介 / 改动说明)", async () => {
  // 2026-11-30: the conversation's ? and 这次改动做了什么 in Review too, beside the file's +N −M. No model is set for
  // 文件简介 here: the session that opened Review answers (codex-mock).
  const isPurpose = (text: string) => text.includes(`{"path":"${DEMO_FILE}","source":`);
  const isChange = (text: string) => text.includes(`{"path":"${DEMO_FILE}","change":`);
  studio = await launchStudio({ transcriptView: "standard", mockScript: (req) => {
    if (isPurpose(req.lastUserText)) return { kind: "text", text: "导入模块里负责请求数据的部分，网络不稳时会重试。" };
    if (isChange(req.lastUserText)) return { kind: "text", text: "给导入请求加上了重试。\n- 请求函数：失败后按间隔再试几次" };
    return defaultScript(req);
  } });
  const { page, app, mock } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, DEMO_FILE), DEMO_FILE_TEXT);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", { title: "导入重试", workspaceId: ws.id, firstSession: { profileId: "codex-mock", text: "[[demo]] 给导入器加上重试" } });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, "retries");

  const review = await nextWindow(app, () => page.getByTestId("task-review").click());
  const head = review.getByTestId("review-file-head");
  await expect(head).toContainText(DEMO_FILE);
  const purposeAsks = () => mock!.requests.filter((r) => isPurpose(r.lastUserText) && !r.afterToolOutput);
  const changeAsks = () => mock!.requests.filter((r) => isChange(r.lastUserText) && !r.afterToolOutput);

  await head.getByTestId("review-file-purpose").click();
  const purpose = review.getByRole("dialog", { name: "文件简介" });
  await expect(purpose.getByTestId("review-purpose-text")).toContainText("负责请求数据");
  await expect(purpose).toContainText("AI 总结");
  expect(purposeAsks()).toHaveLength(1);
  await head.getByTestId("review-change-purpose").click();
  const change = review.getByRole("dialog", { name: "改动说明" });
  await expect(change.getByTestId("review-change-text")).toContainText("失败后按间隔再试几次");
  expect(changeAsks()).toHaveLength(1);
  // The diff Review shows, read again by the Host: unified text with the added lines.
  expect(changeAsks()[0]!.lastUserText).toContain("+def fetch(url, retries=3, backoff=0.5):");
  // Both at the window's right, below the head; the diff stays in sight and a press on it leaves them open.
  const box = (await change.boundingBox())!;
  const width = await review.evaluate(() => window.innerWidth);
  expect(box.x + box.width).toBeGreaterThan(width - 60);
  // Opened second, below the first rather than over it.
  const first = (await purpose.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(first.y + first.height);
  await review.locator(".gr-line.add").first().click();
  await expect(change).toBeVisible();
  await screenshot(app, "studio", "review-file-explain", review, "review");

  // Closed and opened again: the file's summary from the project's cache, the change's from the Host's memory.
  await purpose.getByTestId("review-purpose-close").click();
  await change.getByTestId("review-change-close").click();
  await expect(purpose).toHaveCount(0);
  await expect(change).toHaveCount(0);
  await head.getByTestId("review-file-purpose").click();
  await expect(purpose).toContainText("本地缓存");
  await head.getByTestId("review-change-purpose").click();
  await expect(change).toContainText("本次运行中生成过");
  expect(purposeAsks()).toHaveLength(1);
  expect(changeAsks()).toHaveLength(1);
  // 重新生成 asks the model again.
  await change.getByTestId("review-change-refresh").click();
  await expect(change).toContainText("AI 总结");
  expect(changeAsks()).toHaveLength(2);
  // The conversation's ? finds Review's summary in the same cache.
  await page.getByRole("button", { name: `查看 ${DEMO_FILE} 的用途` }).click();
  await expect(page.getByTestId("turn-change-purpose-details")).toContainText("本地缓存");
  expect(purposeAsks()).toHaveLength(1);
});

test("Review opened from a conversation lists the files it edited; 全部 shows the rest", async () => {
  // 2026-12-11, the user: 只显示本对话修改的文件，保留全部，默认只显示本对话.
  studio = await launchStudio({ transcriptView: "standard" });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  writeFileSync(join(dir, DEMO_FILE), DEMO_FILE_TEXT);
  writeFileSync(join(dir, "notes.md"), "# 笔记\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  // Changed by someone else, not this conversation.
  appendFileSync(join(dir, "notes.md"), "别人改的一行\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  const { task, session } = await studio.api<{ task: Task; session: Session }>("POST", "/api/tasks", { title: "导入重试", workspaceId: ws.id, firstSession: { profileId: "codex-mock", text: "[[demo]] 给导入器加上重试" } });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, "retries");

  const review = await nextWindow(app, () => page.getByTestId("task-review").click());
  const scope = review.getByTestId("review-scope");
  const files = review.getByTestId("review-file");
  await expect(scope.getByRole("button", { name: "本会话 1" })).toHaveAttribute("aria-pressed", "true");
  await expect(scope.getByRole("button", { name: "全部 2" })).toHaveAttribute("aria-pressed", "false");
  await expect(files).toHaveCount(1);
  await expect(files.first()).toContainText(DEMO_FILE);
  await expect(review.getByTestId("review-file-head")).toContainText(DEMO_FILE);
  await expect(review.getByTestId("diff-lines")).toContainText("retries=3");
  await screenshot(app, "studio", "review-session-files", review, "review");

  // 全部: the other change too, the file in front kept.
  await scope.getByRole("button", { name: "全部 2" }).click();
  await expect(files).toHaveCount(2);
  await expect(review.getByTestId("review-file-head")).toContainText(DEMO_FILE);
  await scope.getByRole("button", { name: "本会话 1" }).click();
  await expect(files).toHaveCount(1);

  // 2026-12-14, the user: 切到其他的对话没有这个功能. Another conversation of the task, Review from the task page: the
  // same window follows it. That one changed nothing: 本会话 0 says so (2026-12-14: Review 要保证能看到变更文件), a
  // way to the rest beside it.
  await studio.api<Session>("POST", `/api/tasks/${task.id}/sessions`, { profileId: "codex-mock", text: "第二个对话" });
  const rows = page.getByTestId("session-row");
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: "第二个对话" }).first().click();
  await expect(page.locator('[data-testid="session-row"][aria-current="true"]')).toContainText("第二个对话");
  await page.getByTestId("task-review").click();
  await expect(scope.getByRole("button", { name: "本会话 0" })).toHaveAttribute("aria-pressed", "true");
  await expect(files).toHaveCount(0);
  await expect(review.getByTestId("review-session-none")).toContainText("这个对话没有改过文件");
  await scope.getByRole("button", { name: "全部 2" }).click();
  await expect(files).toHaveCount(2);
  // Back in the first one: its file only again.
  await rows.filter({ hasText: "给导入器加上重试" }).first().click();
  await page.getByTestId("task-review").click();
  await expect(scope.getByRole("button", { name: "本会话 1" })).toHaveAttribute("aria-pressed", "true");
  await expect(files).toHaveCount(1);

  // The session's change committed, then 刷新: nothing of its left, a way to the rest.
  git(dir, "add", DEMO_FILE);
  git(dir, "commit", "-q", "-m", "retries");
  await review.locator("body").press("r");
  await expect(scope.getByRole("button", { name: "本会话 0" })).toBeVisible();
  const none = review.getByTestId("review-session-none");
  await expect(none).toContainText("这个对话改过的文件在这个范围里都没有改动");
  await expect(files).toHaveCount(0);
  await page.evaluate((target) => (window as unknown as { amo: { openReview(t: unknown): Promise<void> } }).amo.openReview(target), { workspaceId: ws.id, sessionId: session.id, file: DEMO_FILE });
  await expect(review.getByText("这个文件没有未提交的改动")).toBeVisible();
  await expect(scope.getByRole("button", { name: "本会话 0" })).toHaveAttribute("aria-pressed", "true");
  await expect(files).toHaveCount(0);
  await none.getByRole("button", { name: "看全部改动（1）" }).click();
  await expect(files).toHaveCount(1);
  await expect(files.first()).toContainText("notes.md");
  await expect(review.getByTestId("review-file-head")).toContainText("notes.md");
});

test("files a command changed are in the turn's card (命令) and in Review's 本会话; ignored ones are not", async () => {
  // 2026-12-14, the user: Review 以及这里，都要保证能看到变更文件. The Host watches the project while a command runs.
  studio = await launchStudio({ transcriptView: "standard" });
  const { page, app } = studio;
  const dir = studio.workspace("alpha");
  // One script, so the command reads the same in whatever shell Codex runs it.
  writeFileSync(join(dir, "make.cmd"), "@echo off\r\necho made> gen.txt\r\necho log> build.log\r\ndel notes.md\r\n");
  writeFileSync(join(dir, "notes.md"), "# 笔记\n");
  writeFileSync(join(dir, "other.md"), "# 别的\n");
  writeFileSync(join(dir, ".gitignore"), "*.log\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  // Changed by someone else, not this conversation.
  appendFileSync(join(dir, "other.md"), "别人改的一行\n");
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", { title: "生成", workspaceId: ws.id, firstSession: { profileId: "codex-mock", text: "[[shell: cmd /c .\\make.cmd]]" } });
  await page.getByTestId("task-card").first().click();
  await approveUntilAnswered(page, "MOCK-DONE");

  const changes = page.getByTestId("turn").last().getByTestId("turn-changes");
  await expect(changes).toContainText("改动了 2 个文件");
  const rows = changes.getByTestId("turn-change");
  await expect(rows).toHaveCount(2);
  const made = rows.filter({ hasText: "gen.txt" });
  await expect(made).toContainText("新文件");
  await expect(made.getByTestId("turn-change-command")).toHaveText("命令");
  await expect(rows.filter({ hasText: "notes.md" })).toContainText("已删除");
  await expect(changes).not.toContainText("build.log");
  await screenshot(app, "studio", "turn-changes-command", page);

  // A click shows git's change of that file in Review, among the session's files.
  const review = await nextWindow(app, () => made.click());
  const scope = review.getByTestId("review-scope");
  const files = review.getByTestId("review-file");
  await expect(scope.getByRole("button", { name: "本会话 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(scope.getByRole("button", { name: "全部 3" })).toBeVisible();
  await expect(files).toHaveCount(2);
  await expect(review.getByTestId("review-file-head")).toContainText("gen.txt");
  await screenshot(app, "studio", "review-session-command-files", review, "review");
});
