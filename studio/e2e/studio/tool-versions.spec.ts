import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { checkoutRepository, GITHUB_REPO } from "@amo-studio/account";
import { packedApp } from "../support/packed.js";
import { launchStudio, screenshot, studioRoot, type Studio } from "../support/studio.js";

let studio: Studio | undefined;
test.afterEach(async () => { await studio?.close(); studio = undefined; });

test("工具版本：便携版缺少平台时提供下载页，隐藏打包操作", async () => {
  const root = mkdtempSync(join(tmpdir(), "amo-studio-e2e-versions-"));
  writeFileSync(join(root, "amo-studio.json"), JSON.stringify({ dataDir: "data" }));
  mkdirSync(join(root, "amo-home"));
  writeFileSync(join(root, "amo-home", "platform.json"), JSON.stringify({ server: "127.0.0.1:47942" }));
  studio = await launchStudio({ root, portable: { dir: root, dataDir: join(root, "data") } });
  const { page, app } = studio;
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "环境与维护" }).click();
  await expect(page.getByRole("button", { name: "一键发布" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "工具版本" })).toHaveCount(0);
  const attempts = await page.evaluate(async () => {
    const versions = (window as unknown as { amo: { versions: Record<string, (arg?: unknown) => Promise<unknown>> } }).amo.versions;
    const results = await Promise.allSettled([versions.catalog!(), versions.prepare!({ action: "test", tool: "studio", version: "0.9.99" }), versions.start!("invalid")]);
    return results.map((r) => r.status);
  });
  expect(attempts).toEqual(["rejected", "rejected", "rejected"]);
  await expect(page.getByRole("button", { name: "复制平台下载地址" })).toBeVisible();
  await screenshot(app, "studio", "versions-portable", page);
});

test("工具版本：右下角同一版只提示一次，更新后清除，下一版再提醒", async () => {
  studio = await launchStudio();
  const { page, root, app } = studio;
  const home = join(root, "amo-home");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "platform.json"), JSON.stringify({ root: home }));
  writeFileSync(join(home, "AMO Platform.exe"), "never launched");
  const repository = checkoutRepository(studioRoot) ?? GITHUB_REPO;
  const publish = async (available: string, installed = "0.9.46") => {
    writeFileSync(join(home, "updates.json"), JSON.stringify({
      source: "github", repository, state: "online", channel: "test", checkedAt: Date.now(), tools: [
        { id: "studio", name: "AMO Studio", installed, available, standing: installed === available ? "latest" : "update", notes: "- 工具版本可查看改动说明。\n- 新版本支持右下角提醒。" },
        { id: "notes", name: "AMO 便签（独立版）", installed: null, available: "0.9.7", standing: "not-installed", notes: null },
        { id: "platform", name: "AMO 平台", installed: "0.9.26", available: "0.9.26", standing: "latest", notes: null },
      ],
    }));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  const notice = page.getByTestId("version-notice");
  await expect(page.getByRole("button", { name: "设置", exact: true })).toBeVisible();
  await publish("0.9.47");
  await expect(notice).toContainText("0.9.46 → 0.9.47");
  await screenshot(app, "studio", "versions-notice", page);
  await notice.getByRole("button", { name: "关闭更新提示" }).click();
  await page.reload();
  const dot = page.locator(".nav-settings .version-dot");
  await expect(dot).toBeVisible();
  await expect(notice).toHaveCount(0);
  await publish("0.9.48");
  await notice.getByRole("button", { name: "查看更新" }).click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await expect(dialog.getByRole("heading", { name: "环境与维护" })).toBeVisible();
  await expect(dialog.getByRole("region", { name: "当前版本" })).toContainText("Reviewer");
  const item = dialog.getByTestId("version-studio");
  await item.locator("summary").click();
  await expect(item).toContainText("新版本支持右下角提醒");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await dialog.locator(".settings-page-content").evaluate((node) => { node.scrollTop = 0; });
  await screenshot(app, "studio", packedApp ? "versions-packaged-dark" : "versions-dark", page);
  await item.getByRole("button", { name: "更新至 0.9.48" }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { __amoPlatformArgs?: string[] }).__amoPlatformArgs)).toEqual(["--hidden", expect.stringMatching(/^--amo-check=/), "--amo-install=studio@0.9.48", "--amo-update-channel=test", "--amo-update-source=" + repository]);
  await publish("0.9.48", "0.9.48");
  await expect(item).toContainText("已是最新");
  await dialog.getByRole("button", { name: "关闭设置" }).click();
  await expect(dot).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test("工具版本：分支尚未同步时停在第一步并保留发布说明", async () => {
  test.skip(!!packedApp, "打包仅在源码版提供");
  studio = await launchStudio({ env: { AMO_STUDIO_TEST_RELEASE_ERROR: "分支 Lin/BaseBranch · 本地 85f5f6d7 · GitHub 97fae94e。还有 1 个本地提交未推送。请将要发布的改动提交并推送到 origin 后重新核对。" } });
  const { page, app } = studio;
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "环境与维护" }).click();
  await page.getByRole("button", { name: "一键发布" }).click();
  const build = page.getByRole("region", { name: "打包与分发" });
  const notes = build.getByRole("textbox", { name: "公开说明" });
  await notes.fill("发布工具版本与更新提醒");
  await build.getByRole("button", { name: "确认仓库与版本" }).click();
  await expect(build.getByRole("alert")).toContainText("还有 1 个本地提交未推送");
  await expect(build.getByRole("button", { name: "确认公开发布" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "打包结果" })).toHaveCount(0);
  await screenshot(app, "studio", "versions-preflight", page);
  await build.getByRole("button", { name: "刷新分支状态" }).click();
  await expect(notes).toHaveValue("发布工具版本与更新提醒");
  await expect(build.getByRole("alert")).toHaveCount(0);
});

test("工具版本：源码打包与分发、版本校验、窄窗口和旧平台缺少状态", async () => {
  test.skip(!!packedApp, "打包仅在源码版提供");
  studio = await launchStudio();
  const { page, app } = studio;
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await dialog.getByLabel("搜索设置").fill("分发");
  await expect(dialog.getByRole("heading", { name: "环境与维护" })).toBeVisible();
  const version = JSON.parse(readFileSync(join(studioRoot, "packages", "app", "package.json"), "utf8")).version;
  await expect(dialog.getByRole("region", { name: "当前版本" })).toContainText(version);
  await expect(dialog).toContainText("还没有版本信息");
  await expect(dialog.getByTestId("maintenance-mode")).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "工具版本" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "一键发布" }).click();
  await expect(dialog.getByLabel("选择工具")).toHaveValue("studio");
  await expect(dialog.getByLabel("分发方式")).toHaveValue("test");
  await expect(dialog).toContainText("GitHub origin");
  const notes = dialog.getByRole("textbox", { name: "公开说明", exact: true });
  await notes.fill("新增右下角更新提醒，支持在设置中查看工具版本。");
  await dialog.getByLabel("版本号", { exact: true }).fill("0.9.47");
  await expect(notes).toHaveValue("新增右下角更新提醒，支持在设置中查看工具版本。");
  const build = dialog.getByRole("region", { name: "打包与分发" });
  await screenshot(app, "studio", "versions-release-light", page);
  const windowCount = app.windows().length;
  await build.getByRole("button", { name: "确认仓库与版本" }).click();
  await expect(build).toContainText("新增右下角更新提醒，支持在设置中查看工具版本。");
  const confirm = build.getByRole("button", { name: "确认公开发布" });
  await expect(confirm).toBeDisabled();
  await build.getByRole("button", { name: "返回修改" }).click();
  await expect(notes).toHaveValue("新增右下角更新提醒，支持在设置中查看工具版本。");
  await build.getByRole("button", { name: "确认仓库与版本" }).click();
  await build.getByRole("checkbox").check();
  await expect(confirm).toBeEnabled();
  await screenshot(app, "studio", "versions-confirm", page);
  await confirm.click();
  await expect.poll(() => app.evaluate(() => (globalThis as { __amoReleaseConfirmed?: boolean }).__amoReleaseConfirmed)).toBe(true);
  expect(app.windows().length).toBe(windowCount);
  await expect(dialog.getByRole("region", { name: "打包结果" })).toHaveCount(0);
  await dialog.getByLabel("分发方式").selectOption("zip");
  await dialog.getByLabel("版本号", { exact: true }).fill("../1.0.0");
  await dialog.getByRole("button", { name: "核对便携包" }).click();
  await expect(build.getByRole("alert")).toContainText("版本号请填写");
  await dialog.getByLabel("分发方式").selectOption("promote");
  await expect(build.getByRole("button", { name: "确认仓库与版本" })).toBeDisabled();
  await dialog.getByRole("button", { name: "关闭设置" }).click();
  await page.evaluate(() => localStorage.setItem("amo.settings.size", JSON.stringify({ w: 640, h: 460 })));
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await dialog.getByRole("button", { name: "环境与维护" }).click();
  await expect(dialog).toContainText("还没有版本信息");
  await screenshot(app, "studio", "versions-maintenance", page);
  await dialog.getByRole("button", { name: "一键发布" }).click();
  await dialog.getByRole("button", { name: "确认仓库与版本" }).scrollIntoViewIfNeeded();
  await screenshot(app, "studio", "versions-small", page);
  expect(await dialog.locator(".settings-page-content").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
