import { DEFAULT_BOT_PREFERENCES, readOnlyBotPermission, supportsReadOnlyBotRuntime, type BotInput, type BotSkillRef, type ModelProfile, type StudioBot, type Task } from "@amo-studio/protocol";

/** Only IDs are saved in this browser. Names are resolved against the current Host, even after a rename. */
export type Lineage = { kind: "fusion" | "mentor"; from: string[]; to: string };
export function lineage(raw: unknown): Lineage[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Lineage => item && typeof item.to === "string" && item.to &&
    (item.kind === "fusion" || item.kind === "mentor") && Array.isArray(item.from) && item.from.length === (item.kind === "fusion" ? 2 : 1) &&
    item.from.every((value: unknown) => typeof value === "string" && value && value !== item.to) && new Set(item.from).size === item.from.length);
}

export function partnerships(tasks: readonly Pick<Task, "workspaceId" | "botParticipation" | "title" | "remote">[], id: string) {
  const shared = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.remote) continue;
    const members = new Set(task.botParticipation?.filter(row => row.workspaceId === task.workspaceId).map(row => row.id));
    if (!members.delete(id)) continue;
    for (const other of members) {
      const list = shared.get(other) ?? [];
      list.push(task.title || "未命名任务");
      shared.set(other, list);
    }
  }
  return [...shared].sort((a, b) => b[1].length - a[1].length);
}

export function newColleague(profile: ModelProfile, name: string, avatar: string, purpose: string, skills: BotSkillRef[]): BotInput {
  if (!supportsReadOnlyBotRuntime(profile.runtime) || profile.hidden || profile.unavailable) throw new Error("请选择可用的只读渠道。");
  // Do not clone a parent's credentials, workplace, routing, approvals or autonomous intake.
  return {
    profileId: profile.id, permission: readOnlyBotPermission(profile.runtime), workspaceId: null,
    name: name.trim(), avatar, purpose: purpose.trim(), memory: "", enabled: true, skills,
    preferences: { ...DEFAULT_BOT_PREFERENCES, allowGroupAsk: false, allowPlaneIntake: false, allowPeerCollaboration: false },
  };
}

export function learnedChanges(bot: StudioBot, purpose: string, memory: string, skills?: BotSkillRef[]) {
  const changes: Partial<BotInput> = {};
  const expectedFiles: Partial<Pick<BotInput, "purpose" | "memory">> = {};
  for (const [field, value] of [["purpose", purpose], ["memory", memory]] as const) {
    if (!value.trim()) continue;
    expectedFiles[field] = bot[field];
    changes[field] = [bot[field], value.trim()].filter(Boolean).join("\n\n");
  }
  const original = bot.skills ?? [];
  if (skills && (skills.length !== original.length || skills.some((skill, index) => {
    const saved = original[index];
    return !saved || saved.id !== skill.id || saved.name !== skill.name || saved.source !== skill.source || saved.label !== skill.label;
  }))) {
    changes.skills = skills;
    return { changes, expectedFiles, expectedSkills: { profileId: bot.profileId, workspaceId: bot.workspaceId, skills: original } };
  }
  return { changes, expectedFiles };
}
