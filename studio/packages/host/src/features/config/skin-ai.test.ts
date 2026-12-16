import { describe, expect, it } from "vitest";
import type { ModelProfile } from "@amo-studio/protocol";
import { generateSkinConfig } from "./skin-ai.js";

const generator: ModelProfile = {
  id: "codex-1",
  label: "Codex",
  runtime: "codex",
  provider: null,
  model: "gpt-5.4",
};

describe("generateSkinConfig", () => {
  it("parses valid AI JSON (including fenced markdown) and returns skin + summary", async () => {
    const res = await generateSkinConfig({
      prompt: "午夜京都雨巷，深蓝紫主色配发光分段环",
      mode: "new",
      generator,
      replyOnly: async () => [
        "```json",
        JSON.stringify({
          name: "京都夜雨",
          mode: "dark",
          brand: "#6366f1",
          base: "cool",
          surfaceBg: "glow",
          panelStyle: "glass",
          linkConfig: { style: "split-badge", colors: { topic: "#aabbff" }, sessionMaxCh: 32, showIcon: false },
          botStatus: { style: "ring", glow: 65, colors: { working: "#22d3ee" } },
          summary: "深邃冷蓝配靛紫光晕与微发光分段环。",
        }),
        "```",
      ].join("\n"),
    });
    expect(res.skin.name).toBe("京都夜雨");
    expect(res.skin.mode).toBe("dark");
    expect(res.skin.brand).toBe("#6366f1");
    expect(res.skin.linkConfig).toEqual({ style: "split-badge", colors: { topic: "#aabbff" }, sessionMaxCh: 32, showIcon: false });
    expect(res.summary).toContain("光晕");
    expect(res.generatedBy.profileId).toBe("codex-1");
  });

  it("rejects invalid hex colors or non-JSON replies", async () => {
    await expect(generateSkinConfig({
      prompt: "test",
      mode: "new",
      generator,
      replyOnly: async () => "not json at all",
    })).rejects.toThrow("回复不是有效的 JSON");

    await expect(generateSkinConfig({
      prompt: "test",
      mode: "new",
      generator,
      replyOnly: async () => JSON.stringify({ name: "坏色", mode: "dark", brand: "red", base: "black" }),
    })).rejects.toThrow("不符合格式");
  });
});
