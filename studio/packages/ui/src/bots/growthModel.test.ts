import { expect, it } from "vitest";
import type { BotSkillRef, ModelProfile, StudioBot } from "@amo-studio/protocol";
import { learnedChanges, lineage, newColleague, partnerships } from "./growthModel.js";

const skill: BotSkillRef = { id: "test", name: "测试", label: "本机", source: "global" };
const bot: StudioBot = { name: "甲", id: "a", purpose: "原职责", memory: "原记忆", workspaceId: "w", taskId: null, homeSessionId: null, enabled: true, profileId: "claude-mock" };
const profile: ModelProfile = { id: "claude-mock", label: "Claude", runtime: "claude", provider: null, model: null };

it("creates an independent read-only bot without copying a parent's workplace, memory, routing or peer access", () => {
  const child = newColleague(profile, " 小甲 ", "mascot:A1", " 核查 ", [skill]);
  expect(child).toMatchObject({ name: "小甲", purpose: "核查", profileId: profile.id, workspaceId: null, permission: "plan", memory: "", skills: [skill],
    preferences: { allowGroupAsk: false, allowPeerCollaboration: false, allowPlaneIntake: false } });
  expect(child.routingGroupId).toBeUndefined();
  expect(newColleague({ ...profile, runtime: "codex" }, "乙", "mascot:A1", "测试", []).permission).toBe("read-only");
  for (const altered of [{ ...profile, hidden: true }, { ...profile, unavailable: "暂不可用" }, { ...profile, runtime: "pi" as const }]) {
    expect(() => newColleague(altered, "乙", "mascot:A1", "测试", [])).toThrow("只读");
  }
});

it("patches only selected fields and retains the original content for Host conflict checks", () => {
  expect(learnedChanges(bot, "", " ", [])).toEqual({ changes: {}, expectedFiles: {} });
  expect(learnedChanges(bot, "", "", [skill])).toEqual({
    changes: { skills: [skill] }, expectedFiles: {}, expectedSkills: { profileId: bot.profileId, workspaceId: bot.workspaceId, skills: [] },
  });
  expect(learnedChanges(bot, " 核对 ", " 记录 ")).toEqual({
    changes: { purpose: "原职责\n\n核对", memory: "原记忆\n\n记录" }, expectedFiles: { purpose: "原职责", memory: "原记忆" },
  });
  expect(learnedChanges({ ...bot, memory: "" }, "", "分段\n说明").changes).toEqual({ memory: "分段\n说明" });
});

it("sends the frozen skill scope for removals and leaves memory-only edits independent of skill changes", () => {
  const equipped = { ...bot, workspaceId: null, skills: [skill] };
  expect(learnedChanges(equipped, "", "记录", [])).toEqual({
    changes: { skills: [], memory: "原记忆\n\n记录" }, expectedFiles: { memory: bot.memory },
    expectedSkills: { profileId: bot.profileId, workspaceId: null, skills: [skill] },
  });
  const reselected = { name: skill.name, id: skill.id, source: skill.source, label: skill.label };
  expect(learnedChanges(equipped, "", "记录", [reselected])).toEqual({
    changes: { memory: "原记忆\n\n记录" }, expectedFiles: { memory: bot.memory },
  });
});

it("only counts recorded participation in the same project and deduplicates within a card", () => {
  const row = (id: string, workspaceId = "w") => ({ id, workspaceId, name: id, sessionId: "s" });
  const card = { title: "第一张", workspaceId: "w", botParticipation: [row("a"), row("b"), row("b"), row("c", "other")] };
  expect(partnerships([card, { ...card, title: "第二张", botParticipation: [row("a"), row("c"), row("b")] }, { ...card, botParticipation: [row("b")] }], "a"))
    .toEqual([["b", ["第一张", "第二张"]], ["c", ["第二张"]]]);
});

it("ignores invalid local family records", () => {
  const relation = { kind: "fusion", from: ["a", "b"], to: "c" };
  expect(lineage(null)).toEqual([]);
  expect(lineage([relation, { ...relation, from: ["a", "a"] }, { ...relation, to: "a" }, null, {}, { ...relation, kind: "mentor" }])).toEqual([relation]);
});
