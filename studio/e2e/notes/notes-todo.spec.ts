import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { removeTempDir } from "@amo-studio/testkit";
import { programLaunch } from "../support/packed.js";
import { screenshot, studioRoot } from "../support/studio.js";

const MAIN = join(studioRoot, "packages", "notes", "dist", "main.js");

const DESK = "local";

let app: ElectronApplication | undefined;
let root = "";

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  if (root) removeTempDir(root);
});

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|ANTHROPIC_|AMO_)/.test(k)) env[k] = v;
  return { ...env, AMO_NOTES_TEST: "1", AMO_NOTES_HOME: join(root, "notes"), AMO_HOME: join(root, "amo-home") };
}

async function windowAt(a: ElectronApplication, hash: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const w = a.windows().find((p) => p.url().endsWith(hash));
    if (w) return w;
    if (Date.now() > deadline) throw new Error(`no window at ${hash}`);
    await a.waitForEvent("window", { timeout: 2000 }).catch(() => undefined);
  }
}

const todoVisible = (a: ElectronApplication) => a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("#todo"))?.isVisible() ?? false);

function setUp() {
  root = mkdtempSync(join(tmpdir(), "amo-notes-todo-e2e-"));
  const env = { AMO_HOME: join(root, "amo-home") };
  mkdirSync(env.AMO_HOME, { recursive: true });
}
async function launch(): Promise<{ app: ElectronApplication; todo: Page; notesApi: (method: string, path: string, body?: unknown) => Promise<unknown> }> {
  const launched = programLaunch("notes", MAIN);
  app = await _electron.launch({ executablePath: launched.executablePath, args: [...launched.args, "--hidden"], env: cleanEnv() });
  await app.evaluate(async () => {
    for (let i = 0; i < 100 && !(globalThis as { __notesShowTodo?: () => void }).__notesShowTodo; i++) await new Promise((r) => setTimeout(r, 100));
    (globalThis as { __notesShowTodo?: () => void }).__notesShowTodo!();
  });
  const todo = await windowAt(app, "#todo");
  await expect(todo.locator(".todo-root")).toBeVisible();
  const running = () => JSON.parse(readFileSync(join(root, "notes", "running.json"), "utf8")) as { url: string; token: string };
  const notesApi = async (method: string, path: string, body?: unknown) => {
    const { url, token } = running();
    return (await fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json();
  };
  return { app, todo, notesApi };
}

test("待办: local lists, completion and editing without signing in", async () => {
  setUp();
  const { app, todo, notesApi } = await launch();
  await expect(todo.getByTestId("todo-status")).toContainText("0 项未完成 · 已保存到本机");
  await expect(todo.locator(".todo-none")).toContainText("这张表还是空的");
  await screenshot(app, "notes", "T1-todo-empty", todo, "scratchpad");

  // Local changes and changes arriving from another window share the same list.
  const add = todo.getByLabel("添加待办");
  await add.fill("看问题页 #41 的截图");
  await add.press("Enter");
  await add.fill("Studio 0.9.23 发测试包");
  await add.press("Enter");
  await expect(todo.getByTestId("todo-item")).toHaveText(["Studio 0.9.23 发测试包", "看问题页 #41 的截图"].map((t) => new RegExp(t.replace(/[.#]/g, "\\$&"))));
  const changed = await notesApi("POST", "/api/todo/ops", { ops: [
    { op: "put", id: "t_p00000000000001", list: `device:${DESK}`, text: "回复策划：掉落表按权重", order: 5 },
    { op: "put", id: "t_p00000000000002", list: "shared", text: "周五发版前过一遍 CHANGELOG", order: 0 },
    { op: "put", id: "t_p00000000000003", list: "shared", text: "买显示器支架", order: 1 },
  ] });
  expect(changed).toMatchObject({ status: "local", items: expect.arrayContaining([expect.objectContaining({ text: "回复策划：掉落表按权重" })]) });
  await expect(todo.getByTestId("todo-item")).toHaveCount(3);
  await expect(todo.getByRole("button", { name: /收藏/ })).toContainText("2");

  // Ticked items appear in 已完成.
  await todo.getByRole("checkbox", { name: "标成做完了" }).last().click();
  await expect(todo.getByTestId("todo-done-toggle")).toHaveText(/已完成 1/);
  await todo.getByTestId("todo-done-toggle").click();
  await expect(todo.locator(".todo-item[data-done]")).toHaveCount(1);
  await screenshot(app, "notes", "T2-todo-list", todo, "scratchpad");

  // 收藏 (Alt+2): who added each shows on hover.
  await todo.locator(".todo-root").press("Alt+2");
  await expect(todo.getByRole("button", { name: /收藏/ })).toHaveAttribute("aria-pressed", "true");
  await expect(todo.getByTestId("todo-item")).toHaveCount(2);
  await todo.getByTestId("todo-item").first().hover();
  await expect(todo.locator(".todo-from").first()).toHaveText("本机");
  await screenshot(app, "notes", "T3-todo-shared", todo, "scratchpad");

  await todo.locator(".todo-root").press("Alt+1");
  // Edit (double-click), Esc hides the window.
  await todo.getByTestId("todo-item").first().dblclick();
  await todo.getByLabel("改这条待办").fill("Studio 0.9.23 发测试包（含待办）");
  await todo.getByLabel("改这条待办").press("Enter");
  await todo.locator(".todo-root").press("Escape");
  await expect.poll(() => todoVisible(app)).toBe(false);
});

test("待办: local preferences persist without an account", async () => {
  setUp();
  const { app, todo, notesApi } = await launch();
  await expect(todo.getByTestId("todo-status")).toContainText("已保存到本机");
  // The tray menu has 显示待办 while it is on.
  await app.evaluate(() => (globalThis as { __notesTrayMenu?: () => void }).__notesTrayMenu?.());
  const menu = await windowAt(app, "#notes-tray-menu");
  await expect(menu.getByTestId("tm-todo")).toBeVisible();
  await screenshot(app, "notes", "T9-tray-menu", menu, "scratchpad");

  // The settings contain an independent updater and local retention preferences.
  await app.evaluate(() => (globalThis as { __notesOpenSettings?: () => void }).__notesOpenSettings?.());
  const settings = await windowAt(app, "#notes-settings");
  await expect(settings.getByTestId("version-notes")).toBeVisible();
  await settings.getByTestId("version-notes").scrollIntoViewIfNeeded();
  await settings.screenshot({ path: join(studioRoot, "screenshots", "notes", "standalone-update.png") });
  await expect(settings.getByTestId("ns-version")).toContainText(/版本 \d+\.\d+\.\d+/);
  await expect(settings.getByTestId("ns-keep-30")).toHaveAttribute("aria-checked", "true");
  await screenshot(app, "notes", "T10-settings-todo", settings, "scratchpad");
  await settings.getByTestId("ns-keep-90").click();
  await expect(settings.getByTestId("ns-keep-90")).toHaveAttribute("aria-checked", "true");

  // 使用待办 off: the window goes, the tray item goes, 显示待办 opens the settings instead.
  // The box turns once the 便签 program has saved it (uncheck() / check() look at once after the click).
  await settings.getByTestId("ns-use-todo").click();
  await expect(settings.getByTestId("ns-use-todo")).not.toBeChecked();
  await expect.poll(() => todoVisible(app)).toBe(false);
  await expect(settings.getByLabel("待办").locator(".ns-hint").first()).toContainText("只保存在这台电脑");
  await screenshot(app, "notes", "T11-settings-todo-off", settings, "scratchpad");
  await app.evaluate(() => (globalThis as { __notesTrayMenu?: () => void }).__notesTrayMenu?.());
  await menu.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(menu.getByTestId("tm-todo")).toHaveCount(0);
  expect(await notesApi("GET", "/api/todo")).toMatchObject({ status: "off" });
  await settings.getByTestId("ns-use-todo").click();
  await expect(settings.getByTestId("ns-use-todo")).toBeChecked();
  await expect.poll(async () => ((await notesApi("GET", "/api/todo")) as { status: string }).status).toBe("local");
});

test("待办 bound to a Studio task (问题 #10): its tag, Studio away and there (its socket gets studio.open), 解除绑定", async () => {
  setUp();
  const { app, todo, notesApi } = await launch();
  await notesApi("POST", "/api/todo/ops", { ops: [
    { op: "put", id: "t_l00000000000001", list: `device:${DESK}`, text: "按问题 #10 改待办绑定", order: 0 },
    { op: "put", id: "t_l00000000000002", list: `device:${DESK}`, text: "看一眼测试包", order: 1 },
  ] });
  await expect(todo.getByTestId("todo-item")).toHaveCount(2);
  // Bound as Studio binds it (its task's ⋯ → 绑定到待办…, e2e/studio/todo-bind.spec.ts).
  await notesApi("POST", "/api/todo/link", { id: "t_l00000000000001", link: { taskId: "task-x", taskTitle: "日常维护", sessionId: "s-x", sessionTitle: "值守", boundAt: 1 } });
  const tag = todo.getByTestId("todo-item").first().getByTestId("todo-link");
  await expect(tag).toHaveText("日常维护 · 值守");
  await expect(todo.getByTestId("todo-item").last().getByTestId("todo-link")).toHaveCount(0);

  // No Studio linked: the tag says how to get there.
  await expect(tag).toHaveAttribute("data-off", "");
  await tag.click();
  await expect(todo.getByTestId("todo-toast")).toHaveText("打开 Studio 才能跳过去");

  // Studio linked (its socket): the tag asks it to open the task and session.
  const { url, token } = JSON.parse(readFileSync(join(root, "notes", "running.json"), "utf8")) as { url: string; token: string };
  const got: unknown[] = [];
  const ws = new WebSocket(`${url.replace(/^http/, "ws")}/api/events?client=studio&token=${token}`);
  ws.addEventListener("message", (e) => got.push(JSON.parse(String(e.data))));
  await expect(tag).not.toHaveAttribute("data-off", "");
  await screenshot(app, "notes", "T12-todo-bound", todo, "scratchpad");
  await tag.click();
  await expect.poll(() => got).toEqual([{ type: "studio.open", id: "t_l00000000000001", taskId: "task-x", sessionId: "s-x" }]);
  // Studio said the task is gone: the tag greys, a click says so.
  await notesApi("POST", "/api/todo/link", { id: "t_l00000000000001", link: { taskId: "task-x", taskTitle: "日常维护", sessionId: "s-x", sessionTitle: "值守", boundAt: 1, gone: true } });
  await expect(tag).toHaveAttribute("data-gone", "");
  await tag.click();
  await expect(todo.getByTestId("todo-toast")).toContainText("已经不在了");
  expect(got).toHaveLength(1);
  ws.close();

  // ⋯ → 解除绑定.
  await todo.getByTestId("todo-item").first().locator(".todo-more").click();
  await todo.getByTestId("todo-unbind").click();
  await expect(tag).toHaveCount(0);
  expect(((await notesApi("GET", "/api/todo")) as { links: object }).links).toEqual({});
});
