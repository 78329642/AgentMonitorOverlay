import { expect, test } from "@playwright/test";
import type { ModelChannel } from "@amo-studio/protocol";
import { selectSettingsPage } from "../support/settings.js";
import { launchStudio, screenshot } from "../support/studio.js";

test("第三方 Codex 渠道按型号设置思考档位和 Fast，并恢复自动识别", async () => {
  const studio = await launchStudio();
  try {
    const { page, app } = studio;
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "设置" });
    await selectSettingsPage(settings, "模型与渠道");
    await settings.getByTestId("channel-add-codex").click();
    const form = page.getByTestId("channel-dialog");
    await form.getByTestId("channel-label").fill("测试中转");
    await form.getByTestId("channel-url").fill(studio.mock!.baseUrl);
    await form.getByTestId("channel-key").fill("mock-key");
    await form.getByTestId("channel-model").fill("mock-model");
    const add = form.getByRole("button", { name: "添加型号设置" });
    await add.click();
    const row = (n: number) => form.getByRole("group", { name: `型号设置 ${n}`, exact: true });
    await expect(row(1).getByLabel("型号名称")).toHaveValue("mock-model");
    await row(1).getByTitle("xhigh", { exact: true }).click();
    await row(1).getByLabel("默认档位").selectOption("xhigh");
    await row(1).getByLabel("允许 Fast").check();
    await add.click();
    await row(2).getByLabel("型号名称").fill("other-model");
    await row(2).getByTitle("medium", { exact: true }).click();
    await expect(row(2).getByLabel("默认档位")).toHaveValue("low");
    const save = async () => {
      await form.getByTestId("channel-save").click();
      await expect(form).toHaveCount(0);
      return (await studio.api<ModelChannel[]>("GET", "/api/channels")).find(c => c.label === "测试中转")!;
    };
    expect((await save()).codexOverrides).toEqual([
      { model: "mock-model", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "xhigh", fast: true },
      { model: "other-model", efforts: ["low", "high"], defaultEffort: "low", fast: false },
    ]);
    await settings.getByTestId("channel-edit").click();
    await expect(row(1).getByLabel("默认档位")).toHaveValue("xhigh");
    await expect(row(1).getByLabel("允许 Fast")).toBeChecked();
    await row(2).getByRole("button", { name: "移除设置" }).click();
    await expect(row(2)).toHaveCount(0);
    await screenshot(app, "studio", "codex-overrides", page);
    await form.getByRole("button", { name: "恢复自动识别" }).click();
    await expect(row(1)).toHaveCount(0);
    expect((await save()).codexOverrides ?? []).toEqual([]);
  } finally { await studio.close(); }
});
