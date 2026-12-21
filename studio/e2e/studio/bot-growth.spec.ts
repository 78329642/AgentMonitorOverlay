import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import type { StudioBot } from "@amo-studio/protocol";
import { launchStudio, screenshot, type Studio } from "../support/studio.js";

async function changeEdition(panel: Locator, edition: "eclipse" | "constellation" | "prism") {
  // 走皮肤更新事件。只改 data-edition 会换掉配色，但 Canvas 和技能布局仍是上一套。
  await panel.evaluate((_, astrolabeStyle) => {
    const skin = { id: "test-orbits", base: "black", brand: "#5b7cfa", mode: astrolabeStyle === "prism" ? "light" : "dark", botStatus: { astrolabeStyle } };
    localStorage.setItem("amo.skin.custom", JSON.stringify([skin]));
    localStorage.setItem("amo.skin.active", skin.id);
    window.dispatchEvent(new StorageEvent("storage", { key: "amo.skin.active" }));
  }, edition);
  await expect(panel).toHaveAttribute("data-edition", edition);
}

// Playwright 的 locator.click() 会一直等待公转中的按钮停止移动。按当前屏幕坐标点击，保留真实命中检测。
async function clickMoving(button: Locator) {
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  await button.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

function starPositions(sky: Locator) {
  return sky.locator(".astro-star-layer").evaluate(layer => {
    const area = layer.getBoundingClientRect();
    return Array.from(layer.querySelectorAll(".astro-gem"), gem => {
      const box = gem.getBoundingClientRect();
      const x = box.x + box.width / 2 - area.x - area.width / 2;
      const y = box.y + box.height / 2 - area.y - area.height / 2;
      return { x, y, radius: Math.hypot(x, y) / Math.min(area.width, area.height) };
    });
  });
}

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
    await expect(station.getByRole("button", { name: "分别发消息", exact: true })).toHaveAttribute("aria-pressed", "true");
    await station.getByRole("button", { name: "档案", exact: true }).click();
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
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open();
    const sky = panel.getByTestId("bot-astrolabe-sky");
    const vault = panel.getByTestId("bot-astrolabe-vault");
    const card = vault.locator(".astro-vcard").filter({ hasText: "文档检索" });
    await expect(card).toBeVisible();
    await card.hover();
    await expect(sky.locator(".astro-insp-info p")).toHaveText("查找项目资料。");
    await card.getByRole("button", { name: "查看技能 文档检索" }).click();
    const detail = panel.getByRole("region", { name: "技能详情" });
    await expect(detail).toContainText("核对引用原文。");
    await expect(vault.locator(".astro-fp").first()).toBeHidden();
    await detail.getByText("技能配置").click();
    await expect(detail.locator("pre")).toContainText("description: 查找项目资料。");
    await page.keyboard.press("Escape");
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
    await clickMoving(star.locator(".astro-star-label"));
    await expect(detail).toContainText("核对引用原文。");
    await expect(star).toHaveAttribute("data-state", "active");
    await screenshot(studio.app, "studio", "bot-astrolabe-detail", page);
    await detail.getByText("← 返回").click();
    const gem = star.locator(".astro-gem");
    const radius = async () => (await starPositions(sky))[0]?.radius;
    await clickMoving(gem);
    await expect(star).toHaveAttribute("data-state", "dormant");
    await expect.poll(async () => (await roster()).find(bot => bot.id === first.id)?.skills ?? []).toEqual([]);
    await expect.poll(radius).toBeCloseTo(228 / 600, 2);
    await screenshot(studio.app, "studio", "bot-astrolabe-dormant-dark", page);

    // 3. 再次单击星核唤醒生效
    await clickMoving(gem);
    await expect(star).toHaveAttribute("data-state", "active");
    await expect.poll(radius).toBeCloseTo(144 / 600, 2);
    await expect.poll(async () => (await roster()).find(bot => bot.id === first.id)?.skills?.map(item => item.name) ?? []).toEqual(["文档检索"]);

    // 4. 切换三套星盘皮肤预览并截图验证（自由星座 / 琉璃天文馆深浅主题）
    await changeEdition(panel, "constellation");
    await page.waitForTimeout(700);
    await screenshot(studio.app, "studio", "bot-astrolabe-constellation-dark", page);
    await changeEdition(panel, "prism");
    await page.waitForTimeout(700);
    await screenshot(studio.app, "studio", "bot-astrolabe-prism-light", page);
    await changeEdition(panel, "eclipse");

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

for (const reducedMotion of ["no-preference", "reduce"] as const) test(`23 astrolabe orbits, floating and reduced motion ${reducedMotion}`, async () => {
  const studio = await launchStudio({ taskSidebar: false });
  try {
    const { page, panel, open, first } = await growthStudio(studio);
    await page.emulateMedia({ reducedMotion });
    // 琉璃第九颗星进入外轨。三组各有多个槽位，能在同一帧观察不同相位的浮动。
    await page.evaluate(id => {
      const skills = Array.from({ length: 8 }, (_, i) => ({
        id: "test-" + i, name: "技能 " + (i + 1), source: ["project", "plugin", "global"][i % 3], label: "测试",
      }));
      localStorage.setItem("amo.bot.astrolabe.dormant.v1." + id, JSON.stringify(skills));
    }, first.id);
    await open();
    const sky = panel.getByTestId("bot-astrolabe-sky");
    await panel.getByTestId("bot-astrolabe-vault").getByRole("button", { name: /装备 文档检索/ }).click();
    const star = sky.locator(".astro-star").filter({ hasText: "文档检索" });
    await expect(star).toBeVisible();
    const mountedSearch = panel.getByRole("searchbox", { name: "筛选已挂载技能" });
    await mountedSearch.fill("文档");
    await expect(panel.locator(".astro-vcard")).toHaveCount(1);
    await mountedSearch.fill("");
    await expect(panel.locator(".astro-vcard")).toHaveCount(9);
    if (reducedMotion === "no-preference") {
      await panel.getByRole("button", { name: "暂停旋转" }).click();
      await expect(panel.getByRole("button", { name: "继续旋转" })).toBeVisible();
      // 刚装备的星核有独立的缩放动画，直接核对每颗星所在轨道的平移量。
      const transforms = () => sky.locator(".astro-star").evaluateAll(stars => stars.map(el => (el as HTMLElement).style.transform));
      const frozen = await transforms();
      expect(frozen).toHaveLength(9);
      await page.waitForTimeout(300);
      expect(await transforms()).toEqual(frozen);
      await panel.getByRole("button", { name: "继续旋转" }).click();
    } else await expect(panel.getByRole("button", { name: "暂停旋转" })).toBeHidden();
    const canvasFrame = () => sky.locator("canvas.astro-canvas").evaluate(node => (node as HTMLCanvasElement).toDataURL());
    for (const edition of ["eclipse", "prism", "constellation"] as const) {
      await changeEdition(panel, edition);
      await page.waitForTimeout(850);
      await screenshot(studio.app, "studio", `bot-astrolabe-${edition}-${reducedMotion}`, page);
      const before = await starPositions(sky);
      const frame = await canvasFrame();
      await page.waitForTimeout(650);
      const after = await starPositions(sky);
      expect(before).toHaveLength(9);
      expect(await canvasFrame() !== frame).toBe(reducedMotion === "no-preference");
      if (reducedMotion === "reduce") {
        expect(after).toEqual(before);
      } else if (edition === "constellation") {
        expect(after.every((p, i) => Math.abs(p.x - before[i]!.x) < 0.5)).toBe(true);
        expect(after.some((p, i) => Math.abs(p.y - before[i]!.y) > 1)).toBe(true);
      } else {
        expect(before.filter(p => p.radius < 0.32)).toHaveLength(edition === "eclipse" ? 1 : 8);
        before.forEach((p, i) => {
          const q = after[i]!;
          const inner = p.radius < 0.32;
          expect(q.radius).toBeCloseTo(inner ? (edition === "eclipse" ? 144 : 158) / 600 : 228 / 600, 2);
          const angle = Math.atan2(p.x * q.y - p.y * q.x, p.x * q.x + p.y * q.y);
          expect(inner ? angle : -angle).toBeGreaterThan(0.02);
        });
      }
    }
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
