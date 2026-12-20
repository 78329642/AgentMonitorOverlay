import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import type { Workspace } from "@amo-studio/protocol";
import { TINY_PNG_BASE64 } from "@amo-studio/testkit";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function prepare(studio: Studio, dir: string, text: string, profileId = "codex-mock") {
  const { page } = studio;
  await studio.api("POST", "/api/bots", { name: "薄荷", purpose: "检查", memory: "", profileId: "codex-mock", workspaceId: null, enabled: true });
  const ws = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
  await studio.api("POST", "/api/tasks", { title: "材料评审", workspaceId: ws.id, firstSession: { profileId, text } });
  await page.getByTestId("task-card").filter({ hasText: "材料评审" }).first().click();
  await expect(page.getByTestId("msg-user").first()).toBeVisible();
  const source = page.getByTestId("bots-nav").getByRole("button", { name: "薄荷", exact: true });
  const panel = page.getByTestId("bot-action");
  async function drag(target: Locator, number: string, hint: string) {
    await target.scrollIntoViewIfNeeded();
    await source.hover();
    await page.mouse.down();
    await target.hover();
    const label = page.locator(".bot-drag-preview small").last();
    await expect(label).toHaveAttribute("data-number", number);
    await expect(label).toContainText(hint);
    await expect(page.locator(".bot-flight-frame[data-bot-over]")).toBeVisible();
  }
  async function drop(target: Locator, number: string, hint: string) {
    await drag(target, number, hint);
    await page.mouse.up();
    await expect(panel).toBeVisible();
    const summary = panel.locator(".bot-brief-doc summary");
    await expect(summary).toHaveCount(1);
    await expect(panel).toHaveClass(new RegExp("brief-" + (["06", "07", "08", "09"].includes(number) ? "pro" : "quick")));
    await summary.click();
    const text = await panel.getByLabel("引用内容 1").inputValue();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    return text;
  }
  return { drag, drop };
}

test("message surfaces prefer inline files, commit references and images to their parent bubble", async () => {
  const markdown = "建议先加一条回归测试。\n\n核对 `README.md:2` 和提交 `ba751cd3`。";
  const studio = await launchStudio({ taskSidebar: false, mockScript: () => ({ kind: "text", text: markdown }) });
  const { page } = studio;
  try {
    const dir = studio.workspace("materials");
    writeFileSync(join(dir, "README.md"), "# 检查\n只传路径，不传这段文件内容。\n");
    const { drag, drop } = await prepare(studio, dir, "帮我看看新方案");
    const reply = page.locator('.msg-agent[data-bot-surface]').first();
    await expect(reply).toContainText("回归测试", { timeout: 45_000 });
    const line = reply.getByText("建议先加一条回归测试。", { exact: true });
    await drag(line, "04", "点评回复");
    await screenshot(studio.app, "studio", "bot-materials-reply", page);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.getByTestId("bot-action")).toBeHidden();
    expect(await drop(line, "04", "点评回复")).toBe(markdown);
    await line.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    });
    expect(await drop(line, "05", "只讨论选中内容")).toBe("建议先加一条回归测试。");
    expect(await drop(page.getByTestId("msg-user").first().locator(".msg-text"), "05", "讨论这段文字")).toBe("帮我看看新方案");
    const file = await drop(reply.getByTestId("file-link"), "07", "引用文件路径");
    expect(file).toBe(join(dir, "README.md") + ":2");
    expect(await drop(reply.getByText("ba751cd3", { exact: true }), "09", "审查这次提交")).toContain("ba751cd3");
    const input = page.getByLabel("输入消息");
    await input.fill("检查这张图片");
    await input.evaluate((el, png) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "原型.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, TINY_PNG_BASE64);
    await expect(input.locator(".resource-image")).toHaveAttribute("data-state", "ready");
    await input.press("Enter");
    await expect(page.locator(".msg-agent[data-bot-surface]")).toHaveCount(2, { timeout: 30_000 });
    const image = page.getByTestId("msg-images").last().locator("img");
    await expect(image).toBeVisible();
    await drag(image, "08", "请我看图");
    await page.mouse.up();
    const panel = page.getByTestId("bot-action");
    await panel.locator(".bot-brief-doc summary").click();
    const thumbnail = panel.getByRole("img", { name: "原型.png" });
    await expect(thumbnail).toBeVisible();
    // Compare in the renderer so a failing assertion never prints a signed URL.
    expect(await thumbnail.evaluate(el => el.getAttribute("src") === document.querySelector('.msg-images img')?.getAttribute("src"))).toBe(true);
    expect(await studio.api("GET", "/api/bot-requests")).toEqual([]);
    expect(studio.app.windows().filter(w => /#(viewer|review)/.test(w.url()))).toHaveLength(0);
    await panel.getByRole("button", { name: "开始分析" }).click();
    await expect.poll(() => studio.mock!.requests.find(req => req.lastUserText.includes("分析画面层次"))?.images, { timeout: 45_000 }).toBe(1);
  } finally { await studio.close(); }
});

test("an actual failed model turn can be dropped into a diagnostic draft", async () => {
  const studio = await launchStudio({ dsh: true, taskSidebar: false });
  try {
    const { drop } = await prepare(studio, studio.workspace("failure"), "[[fail]]", "dsh-mock");
    const failure = studio.page.getByTestId("msg-error").first();
    await expect(failure).toBeVisible({ timeout: 30_000 });
    const message = await failure.locator(".msg-error-text").innerText();
    expect(await drop(failure, "06", "诊断这条报错")).toBe(message);
  } finally { await studio.close(); }
});

test("recorded file changes and a local Git commit stay distinct from the open file", async () => {
  const studio = await launchStudio({ taskSidebar: false, transcriptView: "standard", mockScript: req => req.afterToolOutput
    ? { kind: "text", text: "改动已记录。" }
    : { kind: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Add File: test.md\n+新改动\n*** End Patch" } });
  const { page } = studio;
  try {
    const dir = studio.workspace("history");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=AMO Test", "-c", "user.email=amo@test.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", windowsHide: true });
    writeFileSync(join(dir, "README.md"), "# 功能说明\n");
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "补充说明");
    const sha = git("rev-parse", "HEAD").trim();
    const { drop } = await prepare(studio, dir, "写一条测试记录");
    const row = page.getByTestId("turn-change");
    await expect.poll(async () => {
      const approval = page.getByTestId("approval").getByRole("button", { name: "批准" }).first();
      if (await approval.isVisible()) await approval.click();
      return row.isVisible();
    }, { timeout: 45_000 }).toBe(true);
    expect(await drop(row, "07", "检查这处改动")).toContain("新改动");
    await row.click();
    expect(await drop(page.getByTestId("file-preview-diff"), "07", "检查这处改动")).toContain("新改动");
    await page.getByRole("button", { name: "关闭预览" }).click();
    await page.getByTestId("turn-changes").getByRole("button", { name: "最近提交" }).click();
    const commit = page.getByTestId("recent-commit");
    await expect(commit).toContainText("补充说明");
    const item = await drop(commit, "09", "审查这次提交");
    expect(item).toContain(sha);
    expect(item).toContain("补充说明");
    expect(item).not.toContain("新改动");
    expect(studio.app.windows().filter(w => w.url().includes("#review"))).toHaveLength(0);
  } finally { await studio.close(); }
});
