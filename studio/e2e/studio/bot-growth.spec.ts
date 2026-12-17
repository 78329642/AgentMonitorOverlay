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
    const station = page.getByTestId("bot-action");
    await expect(station.getByRole("button", { name: "组队", exact: true })).toHaveAttribute("aria-pressed", "true");
    await station.getByRole("button", { name: "成长", exact: true }).click();
    await expect(panel.getByRole("button", { name: "装备", exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  const roster = () => studio.api<StudioBot[]>("GET", "/api/bots");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  return { page, panel, first, second, open, roster, button };
}

test("23–26 astrolabe drag auto-save, dormant standby, 3 skin editions, fusion, mentorship and family", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, first, second, open, roster, button } = await growthStudio(studio);
    await open();
    const sky = panel.getByTestId("bot-astrolabe-sky");
    const vault = panel.getByTestId("bot-astrolabe-vault");
    const card = vault.locator(".astro-vcard").filter({ hasText: "文档检索" });
    await expect(card).toBeVisible();

    // 1. 拖入星盘自动挂载生效（无需保存按钮）
    await card.dragTo(sky);
    const star = sky.locator(".astro-star").filter({ hasText: "文档检索" });
    await expect(star).toBeVisible();
    await expect(star).toHaveAttribute("data-state", "active");
    const vaultBox = await vault.boundingBox();
    if (vaultBox) await page.mouse.move(vaultBox.x + vaultBox.width / 2, vaultBox.y + 100);
    await expect.poll(async () => (await roster()).find(bot => bot.id === first.id)?.skills?.map(item => item.name) ?? []).toEqual(["文档检索"]);
    await screenshot(studio.app, "studio", "bot-astrolabe-eclipse-dark", page);

    // 2. 单击星核切换为「挂载休眠」：留在星盘但从 Host 生效列表中移除
    await star.click({ force: true });
    await expect(star).toHaveAttribute("data-state", "dormant");
    await expect.poll(async () => (await roster()).find(bot => bot.id === first.id)?.skills ?? []).toEqual([]);
    await screenshot(studio.app, "studio", "bot-astrolabe-dormant-dark", page);

    // 3. 再次单击星核唤醒生效
    await star.click({ force: true });
    await expect(star).toHaveAttribute("data-state", "active");
    await expect.poll(async () => (await roster()).find(bot => bot.id === first.id)?.skills?.map(item => item.name) ?? []).toEqual(["文档检索"]);

    // 4. 切换三套星盘皮肤预览并截图验证（自由星座 / 琉璃天文馆深浅主题）
    await page.evaluate(() => {
      const el = document.querySelector("[data-testid='bot-growth']");
      if (el) el.setAttribute("data-edition", "constellation");
    });
    await screenshot(studio.app, "studio", "bot-astrolabe-constellation-dark", page);
    await page.evaluate(() => {
      const el = document.querySelector("[data-testid='bot-growth']");
      if (el) el.setAttribute("data-edition", "prism");
      document.documentElement.dataset.theme = "light";
    });
    await screenshot(studio.app, "studio", "bot-astrolabe-prism-light", page);
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });

    // 5. 孵化 / 拜师 / 家谱流程保持完整可用
    await button("孵化").click();
    const skill = panel.getByRole("checkbox", { name: /文档检索/ });
    await panel.getByLabel("新机器人名称").fill("原型核查员");
    await skill.check();
    await expect(panel.getByLabel(/合并后的职责/)).toHaveValue(first.purpose + "\n\n" + second.purpose);
    await screenshot(studio.app, "studio", "bot-growth-fusion", page);
    expect(await roster()).toHaveLength(2);
    await button("创建新机器人").click();
    await expect(panel.getByRole("status")).toContainText("已创建");
    const child = (await roster()).find(bot => bot.name === "原型核查员");
    expect(child).toMatchObject({ memory: "", workspaceId: null, permission: "plan", preferences: { allowGroupAsk: false, allowPlaneIntake: false, allowPeerCollaboration: true } });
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

test("23 astrolabe mounted skill rotates with its ring and pauses on hover", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, open } = await growthStudio(studio);
    await open();
    const sky = panel.getByTestId("bot-astrolabe-sky");
    const vault = panel.getByTestId("bot-astrolabe-vault");
    await vault.getByRole("button", { name: /装备 文档检索/ }).click();
    const star = sky.locator(".astro-star").filter({ hasText: "文档检索" });
    await expect(star).toBeVisible();
    const center = async () => {
      const box = await star.boundingBox();
      if (!box) throw new Error("挂载技能星核没有可测量的位置");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const beforeOrbit = await center();
    await page.waitForTimeout(600);
    const afterOrbit = await center();
    expect(Math.hypot(afterOrbit.x - beforeOrbit.x, afterOrbit.y - beforeOrbit.y)).toBeGreaterThan(2);
    await page.mouse.move(afterOrbit.x, afterOrbit.y);
    await expect.poll(() => star.evaluate(node => node.matches(":hover"))).toBe(true);
    await page.waitForTimeout(100);
    const beforePause = await center();
    await page.waitForTimeout(300);
    const afterPause = await center();
    expect(Math.hypot(afterPause.x - beforePause.x, afterPause.y - beforePause.y)).toBeLessThan(1);
  } finally { await studio.close(); }
});

test("23 astrolabe keeps mounted skills still when reduced motion is requested", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, open, button } = await growthStudio(studio);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open();
    const sky = panel.getByTestId("bot-astrolabe-sky");
    await panel.getByTestId("bot-astrolabe-vault").getByRole("button", { name: /装备 文档检索/ }).click();
    const star = sky.locator(".astro-star").filter({ hasText: "文档检索" });
    await expect(star).toBeVisible();
    const center = async () => {
      const box = await star.boundingBox();
      if (!box) throw new Error("挂载技能星核没有可测量的位置");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const before = await center();
    await page.waitForTimeout(600);
    const after = await center();
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(1);
  } finally { await studio.close(); }
});

test("growth preserves a competing skill edit made while the auto-save is in flight", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, first, open, roster } = await growthStudio(studio);
    await open();
    const path = "/api/bots/" + first.id;
    const other = { id: "review", name: "复核", label: "本机", source: "global" };
    // A second client commits after any renderer-side read, before the original PUT reaches the Host.
    await page.route("**" + path, async route => {
      if (route.request().method() === "PUT") await studio.api("PUT", path, { changes: { skills: [other] }, expectedFiles: {} });
      await route.continue();
    });
    await panel.getByRole("button", { name: /装备 文档检索/ }).click();
    await expect(panel.getByRole("alert")).toContainText("技能已变化");
    await expect(panel.getByTestId("bot-astrolabe-sky").locator(".astro-star").filter({ hasText: "文档检索" })).toBeVisible();
    expect((await roster()).find(bot => bot.id === first.id)?.skills).toEqual([other]);
  } finally { await studio.close(); }
});

test("growth prevents stale memory writes and supports dragging stars out to unmount", async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { panel, first, open, roster, button } = await growthStudio(studio);
    await open();
    await panel.getByRole("button", { name: /预挂休眠 文档检索/ }).click();
    const star = panel.getByTestId("bot-astrolabe-sky").locator(".astro-star").filter({ hasText: "文档检索" });
    await expect(star).toHaveAttribute("data-state", "dormant");
    // 预挂休眠不会写入 Host 生效技能列表
    expect((await roster()).find(bot => bot.id === first.id)?.skills ?? []).toHaveLength(0);
    // 拖回右侧星库彻底卸下
    await star.hover({ force: true });
    await expect.poll(() => star.evaluate(node => node.matches(":hover"))).toBe(true);
    await star.dragTo(panel.getByTestId("bot-astrolabe-vault"), { force: true });
    await expect(star).toHaveCount(0);

    await button("拜师").click();
    await panel.getByLabel("追加经验").fill("本地编辑");
    await studio.api("PUT", "/api/bots/" + first.id, { changes: { memory: "外部修改" }, expectedFiles: { memory: first.memory } });
    await button("确认学习").click();
    await expect(panel.getByRole("alert")).toContainText("MEMORY.md");
    expect((await roster()).find(bot => bot.id === first.id)?.memory).toBe("外部修改");
    await expect(panel.getByLabel("追加经验")).toHaveValue("本地编辑");
  } finally { await studio.close(); }
});
