import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import type { PlaneBotJob, StudioBot } from "@amo-studio/protocol";
import { capture, createBot, project } from "../support/bot-lead-local.js";
import { launchStudio, type Studio } from "../support/studio.js";
import { gorillaWorkOrders } from "../support/gorilla-work-orders.js";

test("a Bot's auto-intake rules take the matching Gorilla card assigned to the robot", async ({}, info) => {
  test.setTimeout(120_000);
  const fixture = await gorillaWorkOrders([{ id: "cd_workordertwo", number: "DEMO-20", title: "修复侧栏搜索结果跳动" }]);
  let studio: Studio | undefined;
  try {
    studio = await launchStudio({ env: fixture.env });
    const own = studio, { page } = own;
    const workspace = await project(own, "AutoIntakeProject");
    execFileSync("git", ["branch", "release/demo"], { cwd: workspace.path, windowsHide: true });
    const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace.path, windowsHide: true, encoding: "utf8" }).trim();
    const base = git("rev-parse", "release/demo");
    git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Different HEAD");
    const original = git("rev-parse", "HEAD");
    expect(original).not.toBe(base);
    const bot = await createBot(own, workspace, "自动接单助手");
    await own.api("PUT", "/api/settings", { teamTasksEnabled: true });

    await page.getByRole("button", { name: "Bot 选项", exact: true }).click();
    await page.getByRole("menuitem", { name: "打开 Bots 工作台" }).click();
    await page.getByRole("button", { name: "管理 Bots", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "设置", exact: true }).getByTestId("studio-bots-settings");
    await settings.getByRole("group", { name: "Bot 列表" }).getByRole("button", { name: bot.name, exact: true }).click();
    const tabs = settings.getByRole("navigation", { name: "Bot 设置分区" });
    await tabs.getByRole("button", { name: "接收与接单", exact: true }).click();
    const auto = settings.getByRole("switch", { name: "自动接单", exact: true });
    await expect(auto).toBeEnabled();
    await expect(auto).not.toBeChecked();
    // Turned on before the robot key is connected, so nothing is taken while the empty rules are shown.
    await expect(auto).toHaveAccessibleDescription(/连接猩球机器人钥匙/);
    await auto.check();
    const rules = settings.getByRole("group", { name: "自动接单条件" });
    await expect(rules.getByRole("note")).toContainText("三项都没填");
    await rules.getByRole("note").scrollIntoViewIfNeeded();
    await capture(own, info, "bots-auto-intake-unlimited");
    // The keyword is saved before the key is connected, so no round ever sees rules that would take both cards.
    const keywords = rules.getByRole("textbox", { name: "标题关键词" });
    await keywords.fill("发布，  说明");
    await keywords.press("Enter");
    await expect(rules.getByRole("note")).toBeHidden();
    const saved = async () => (await own.api<StudioBot[]>("GET", "/api/bots")).find(({ id }) => id === bot.id)?.preferences?.autoIntake;
    await expect.poll(saved).toEqual({ enabled: true, projectIds: [], keywords: ["发布", "说明"], requesters: [] });

    const branch = rules.getByRole("combobox", { name: "起始分支" });
    await branch.selectOption("release/demo");
    await expect.poll(async () => (await saved())?.startBranch).toBe("release/demo");
    await rules.getByRole("switch", { name: "允许工单说明指定分支" }).check();
    await expect.poll(async () => (await saved())?.allowCardBranch).toBe(true);
    await own.api("POST", "/api/team-board/gorilla/connect", { key: fixture.token });
    // Reopening the tab reads the robot and its projects again.
    await tabs.getByRole("button", { name: "概览", exact: true }).click();
    await tabs.getByRole("button", { name: "接收与接单", exact: true }).click();
    await rules.getByRole("checkbox", { name: "验证项目" }).check();
    await expect.poll(saved).toEqual({ enabled: true, projectIds: ["pj_workorders"], keywords: ["发布", "说明"], requesters: [], startBranch: "release/demo", allowCardBranch: true });
    await expect(branch).toHaveValue("release/demo");
    await expect(keywords).toHaveValue("发布，说明");
    await rules.getByRole("textbox", { name: "提单人" }).scrollIntoViewIfNeeded();
    await capture(own, info, "bots-auto-intake");

    // The rule change pokes the shared poller, so the card is taken without waiting for the next 25-second tick.
    const job = (itemId: string) => own.api<PlaneBotJob | null>("GET", `/api/team-board/gorilla/cards/${itemId}/bot`);
    await expect.poll(async () => (await job(fixture.itemId))?.botId, { timeout: 30_000 }).toBe(bot.id);
    const taken = (await job(fixture.itemId))!;
    expect(taken.workspaceId).toBe(workspace.id);
    expect(taken.startBranch).toBe("release/demo");
    await expect(rules.getByRole("status")).toContainText("最近检查", { timeout: 12000 });
    await expect.poll(async () => (await job(fixture.itemId))?.baseCommit).toBe(base);
    expect(git("rev-parse", "HEAD")).toBe(original);
    await branch.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(branch).toBeInViewport({ ratio: 1 });
    await expect(rules.getByRole("switch", { name: "允许工单说明指定分支" })).toBeInViewport({ ratio: 1 });
    expect(await rules.evaluate((element) => [element, ...element.querySelectorAll("label, small, select")].filter((node) => node.scrollWidth > node.clientWidth + 1 && node.clientWidth).map((node) => node.textContent))).toEqual([]);
    await capture(own, info, "bots-auto-intake-branch");
    expect(taken.manualIntake).toBe(true);
    expect(await job("cd_workordertwo")).toBeNull();
    await expect.poll(() => fixture.starts).toEqual(["todo"]);
  } finally {
    await studio?.close();
    await fixture.close();
  }
});
