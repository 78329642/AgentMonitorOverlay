import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { StudioBot } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function growthStudio(studio: Studio) {
  const { page } = studio;
  const skills = join(studio.dataDir, "test-skill-home", ".agents", "skills", "文档检索");
  mkdirSync(skills, { recursive: true });
  writeFileSync(join(skills, "SKILL.md"), "---\nname: 文档检索\ndescription: 查找项目资料。\n---\n核对引用原文。\n", "utf8");
  const data = { profileId: "claude-mock", workspaceId: null, enabled: true };
  const first = await studio.api<StudioBot>("POST", "/api/bots", { ...data, name: "薄荷", avatar: "mascot:A1", memory: "原有经验", purpose: "复核项目风险。" });
  const second = await studio.api<StudioBot>("POST", "/api/bots", { ...data, name: "小紫", avatar: "mascot:B1", memory: "核对截图比例。\n\n不分享的项目细节。", purpose: "设计交互原型。" });
  const row = (name: string) => page.getByTestId("bots-nav").getByRole("button", { name, exact: true });
  const panel = page.getByTestId("bot-growth");
  async function open() {
    await row(first.name).dragTo(row(second.name));
    await page.getByTestId("bot-action").getByRole("button", { name: "成长工坊", exact: true }).click();
    await expect(panel.getByRole("button", { name: "装备", exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  const roster = () => studio.api<StudioBot[]>("GET", "/api/bots");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  return { page, panel, first, second, open, roster, button };
}

test("23–26 skill drag, read-only fusion, selective mentorship and local family never dispatch a message", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, first, second, open, roster, button } = await growthStudio(studio);
    await open();
    const skill = panel.getByRole("checkbox", { name: /文档检索/ });
    await expect(skill).not.toBeChecked();
    await panel.locator(".growth-check").filter({ hasText: "文档检索" }).dragTo(panel.locator(".growth-slot"));
    await expect(skill).toBeChecked();
    expect((await roster())[0]?.skills ?? []).toEqual([]);
    await button("保存装备").click();
    await expect(panel.getByRole("status")).toContainText("已为");
    expect((await roster()).find(bot => bot.id === first.id)?.skills?.map(item => item.name)).toEqual(["文档检索"]);
    await button("孵化").click();
    await panel.getByLabel("新机器人名称").fill("原型核查员");
    await skill.check();
    await expect(panel.getByLabel(/合并后的职责/)).toHaveValue(first.purpose + "\n\n" + second.purpose);
    await screenshot(studio.app, "studio", "bot-growth-fusion", page);
    expect(await roster()).toHaveLength(2);
    await button("创建新机器人").click();
    await expect(panel.getByRole("status")).toContainText("已创建");
    const child = (await roster()).find(bot => bot.name === "原型核查员");
    expect(child).toMatchObject({ memory: "", workspaceId: null, permission: "plan", preferences: { allowGroupAsk: false, allowPlaneIntake: false, allowPeerCollaboration: false } });
    expect(child?.skills?.map(row => row.name)).toEqual(["文档检索"]);
    await button("拜师").click();
    await expect(panel.getByLabel("选择搭档")).toHaveValue(second.id);
    await panel.getByRole("checkbox", { name: /学习.*职责/ }).check();
    await panel.getByText("挑选经验片段").click();
    await button("核对截图比例。").click();
    await expect(panel.getByLabel("追加经验")).toHaveValue("核对截图比例。");
    await button("确认学习").click();
    await expect(panel.getByRole("status")).toContainText("已为");
    const all = await roster();
    expect(all.find(bot => bot.id === first.id)).toMatchObject({ purpose: first.purpose + "\n\n" + second.purpose, memory: "原有经验\n\n核对截图比例。", permission: first.permission });
    expect(all.find(bot => bot.id === second.id)).toEqual(second);
    await button("完成").click();
    await open();
    await button("家谱").click();
    await expect(panel.locator(".growth-line")).toHaveCount(2);
    await expect(panel).toContainText("原型核查员");
    await expect(panel).toContainText("传授给");
    expect(await studio.api("GET", "/api/bot-requests")).toEqual([]);
  } finally { await studio.close(); }
});

test("growth preserves a competing skill edit made while the save is in flight", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, first, open, roster, button } = await growthStudio(studio);
    await open();
    const skill = panel.getByRole("checkbox", { name: /文档检索/ });
    await skill.check();
    const path = "/api/bots/" + first.id;
    const other = { id: "review", name: "复核", label: "本机", source: "global" };
    // A second client commits after any renderer-side read, before the original PUT reaches the Host.
    await page.route("**" + path, async route => {
      if (route.request().method() === "PUT") await studio.api("PUT", path, { changes: { skills: [other] }, expectedFiles: {} });
      await route.continue();
    });
    await button("保存装备").click();
    await expect(panel.getByRole("alert")).toContainText("技能已变化");
    await expect(skill).toBeChecked();
    expect((await roster()).find(bot => bot.id === first.id)?.skills).toEqual([other]);
  } finally { await studio.close(); }
});

test("growth prevents stale memory writes and discards unconfirmed configuration", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, first, open, roster, button } = await growthStudio(studio);
    await open();
    await panel.getByRole("checkbox", { name: /文档检索/ }).check();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    expect((await roster()).find(bot => bot.id === first.id)?.skills ?? []).toHaveLength(0);
    await open();
    await button("拜师").click();
    await panel.getByLabel("追加经验").fill("本地编辑");
    await studio.api("PUT", "/api/bots/" + first.id, { changes: { memory: "外部修改" }, expectedFiles: { memory: first.memory } });
    await button("确认学习").click();
    await expect(panel.getByRole("alert")).toContainText("MEMORY.md");
    expect((await roster()).find(bot => bot.id === first.id)?.memory).toBe("外部修改");
    await expect(panel.getByLabel("追加经验")).toHaveValue("本地编辑");
  } finally { await studio.close(); }
});
