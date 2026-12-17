import { expect, it } from "vitest";
import { DEFAULT_BOT_PREFERENCES, type ModelProfile, type StudioBot } from "@amo-studio/protocol";
import { candidates, matchDuty, relayMessage } from "./labRouting.js";

const source: StudioBot = { id: "a", name: "薄荷", purpose: "设计", memory: "私有记忆", workspaceId: "w", enabled: true, profileId: "a", taskId: null, homeSessionId: null };
const profile: ModelProfile = { id: "a", label: "本地", runtime: "codex", provider: null, model: "alpha" };

it("67 matches literal Chinese pairs and Latin skill names, deduplicated and case insensitive", () => {
  expect(matchDuty("帮我做设计和设计，Unity", "Unity 设计")).toEqual(["设计", "unity"]);
  expect(matchDuty("Git", "界面设计")).toEqual([]);
});

it("71 ignores self, same effective model, unavailable profiles, paused bots and closed inboxes", () => {
  const profiles = [profile, { ...profile, id: "b" }, { ...profile, id: "c", unavailable: "缺少配置" }];
  const roster = [source, { ...source, id: "same", model: "alpha" }, { ...source, id: "new", profileId: "b" }, { ...source, id: "other", model: "beta" },
    { ...source, id: "off", model: "beta", enabled: false }, { ...source, id: "blocked", profileId: "c" },
    { ...source, id: "closed", model: "beta", preferences: { ...DEFAULT_BOT_PREFERENCES, receiveMessages: false } }];
  expect(candidates(source, roster, profiles, true).map(c => c.bot.id)).toEqual(["new", "other"]);
  expect(candidates(source, roster, profiles, false).map(c => c.bot.id)).toEqual(["same", "new", "other"]);
});

it("72 and 73 relay only the edited text and label, never auto-include the bot's memory", () => {
  for (const mode of [67, 71, 72, 73] as const) {
    const text = relayMessage(mode, source.name, "  审查界面  ");
    expect(text).toContain("不修改文件");
    expect(text.endsWith("审查界面")).toBe(true);
    expect(text).not.toContain(source.memory);
  }
});
