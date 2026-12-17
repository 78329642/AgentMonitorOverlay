import { describe, expect, it } from "vitest";
import type { StudioBot } from "@amo-studio/protocol";
import { botPatrols, botSharePackageFileName, copyName, createBotSharePackage, matchSharedSkills, parseBotShare, parseShareLink, shareLink, shareText } from "./sharePackage.js";

const bot: StudioBot = {
  id: "bot-1", taskId: null, homeSessionId: null, name: "审查员", avatar: "mascot:A1", purpose: "复核发布。",
  memory: "只检查用户允许分享的长期记忆。", profileId: "local-channel-id", model: "model-id", effort: "high", fast: true,
  permission: "machine-permission", routingGroupId: "local-routing-id", workspaceId: "local-project-id", enabled: false,
  skills: [{ id: "C:/Users/example/.agents/skills/review", name: "review", source: "global", label: "本机全局" }],
  preferences: { allowGroupAsk: true, allowPeerCollaboration: true, allowPlaneIntake: true, inactiveDays: 14, notifications: { approval: true, completed: true, failed: true } },
};

describe("Bot sharing package", () => {
  it("shares opt-in memory, avatar, model hint and skill names without local credentials, paths, identity, or permissions", () => {
    const data = createBotSharePackage(bot, "codex", true, []);
    expect(data.memory).toBe(bot.memory);
    expect(data.avatar).toBe("mascot:A1");
    expect(data.model).toEqual({ runtime: "codex", model: "model-id", effort: "high", fast: true });
    expect(data.skills).toEqual([{ name: "review", source: "global" }]);
    const text = shareText(data);
    expect(text).not.toContain("local-channel-id");
    expect(text).not.toContain("C:/Users");
    expect(text).not.toContain("local-routing-id");
    expect(text).not.toContain("local-project-id");
    expect(text).not.toContain("machine-permission");
    expect(JSON.stringify(data)).not.toContain("preferences");
    expect(parseBotShare(text)).toEqual(data);
  });

  it("leaves memory out unless the sender explicitly includes it", () => {
    expect(createBotSharePackage(bot, "codex", false, [])).not.toHaveProperty("memory");
  });

  it("round trips offline links containing Chinese text", () => {
    const data = createBotSharePackage(bot, "codex", true, []);
    expect(parseShareLink(shareLink(shareText(data)))).toEqual(data);
  });

  it("rejects tampered packages and malformed schedules", () => {
    const data = createBotSharePackage(bot, "codex", true, []);
    expect(() => parseBotShare(JSON.stringify({ ...data, format: "other" }))).toThrow("AMO");
    expect(() => parseBotShare(JSON.stringify({ ...data, patrols: [{ title: "巡视", prompt: "运行", schedule: { every: 1 } }] }))).toThrow();
    expect(() => parseBotShare(JSON.stringify({ ...data, avatar: "https://example.org/pixel.png" }))).toThrow();
    expect(() => parseBotShare(JSON.stringify({ ...data, version: 2 }))).toThrow("版本");
    expect(() => parseShareLink("amo-bot://share/no!")).toThrow();
    expect(() => parseBotShare(" ".repeat(1_048_577))).toThrow("1 MB");
  });

  it("drops extra settings and nested actions from imported JSON", () => {
    const data = createBotSharePackage(bot, "codex", false, []);
    const parsed = parseBotShare(JSON.stringify({ ...data, enabled: true, permission: "full-access", preferences: bot.preferences,
      skills: bot.skills, patrols: [{ title: "复核", prompt: "核对结果", schedule: { daily: "12:00", id: "old" }, enabled: true, action: { kind: "command" } }] }));
    expect(parsed).toEqual({ ...data, patrols: [{ title: "复核", prompt: "核对结果", schedule: { daily: "12:00" } }] });
  });

  it("skips ambiguous, unavailable and differently scoped skills", () => {
    const choice = { id: "a", name: "review", source: "global" as const, label: "本机", description: "", path: "SKILL.md" };
    for (const list of [[choice, { ...choice, id: "b" }], [{ ...choice, unavailable: "不可用" }], [{ ...choice, source: "project" as const }]]) {
      expect(matchSharedSkills([choice], list)).toEqual({ matched: [], missing: ["review"] });
    }
  });

  it("maps only a unique local skill with matching name and source", () => {
    const result = matchSharedSkills([{ name: "review", source: "global" }, { name: "missing", source: "project" }], [
      { id: "local", name: "review", source: "global", label: "本机全局", path: "C:/safe/SKILL.md", description: "" },
    ]);
    expect(result.matched.map(skill => skill.id)).toEqual(["local"]);
    expect(result.missing).toEqual(["missing"]);
  });

  it("keeps duties inert in the package and creates collision-safe names", () => {
    const patrols = botPatrols(bot, [
      { id: "one", title: "巡视", schedule: { every: 14400 }, action: { kind: "bot", botId: bot.id, prompt: "检查。" }, enabled: true, createdAt: "", updatedAt: "" },
      { id: "memory", title: "整理", schedule: { every: 14400 }, action: { kind: "bot", botId: bot.id, job: "memory", prompt: "整理" }, enabled: true, createdAt: "", updatedAt: "" },
      { id: "other", title: "别的", schedule: { every: 14400 }, action: { kind: "bot", botId: "else", prompt: "检查。" }, enabled: true, createdAt: "", updatedAt: "" },
    ]);
    expect(patrols.map(item => item.title)).toEqual(["巡视"]);
    expect(copyName("审查员", [bot])).toBe("审查员 (2)");
    expect(botSharePackageFileName("审查/发布")).toBe("Bot-审查_发布.amo-bot.json");
  });
});
