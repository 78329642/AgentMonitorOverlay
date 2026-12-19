import { expect, it } from "vitest";
import { DEFAULT_BOT_PREFERENCES, type ModelProfile, type StudioBot } from "@amo-studio/protocol";
import { candidates, relayMessage } from "./labRouting.js";

const source: StudioBot = { id: "a", name: "薄荷", purpose: "设计", memory: "私有记忆", workspaceId: "w", enabled: true, profileId: "a", taskId: null, homeSessionId: null };
const profile: ModelProfile = { id: "a", label: "本地", runtime: "codex", provider: null, model: "alpha" };

it("ignores self, unavailable profiles, paused bots and closed inboxes", () => {
  const profiles = [profile, { ...profile, id: "b" }, { ...profile, id: "c", unavailable: "缺少配置" }];
  const roster = [source, { ...source, id: "same", model: "alpha" }, { ...source, id: "new", profileId: "b" }, { ...source, id: "other", model: "beta" },
    { ...source, id: "off", model: "beta", enabled: false }, { ...source, id: "blocked", profileId: "c" },
    { ...source, id: "closed", model: "beta", preferences: { ...DEFAULT_BOT_PREFERENCES, receiveMessages: false } }];
  expect(candidates(source, roster, profiles).map(c => c.bot.id)).toEqual(["same", "new", "other"]);
});

it("only includes the confirmed task title and message, never private memory", () => {
  const text = relayMessage(source.name, "  审查界面  ", "核对按钮");
  expect(text).toContain("不修改文件");
  expect(text).toContain("关联工作：核对按钮");
  expect(text.endsWith("审查界面")).toBe(true);
  expect(text).not.toContain(source.memory);
});
