export type LeadFileMode = "readonly" | "autowrite";
export interface LeadFilePolicy {
  defaultMode: LeadFileMode;
  overrides: { projectId: string; enabled: boolean; mode: LeadFileMode }[];
  botDefault: "project" | LeadFileMode;
  botOverrides: Partial<Record<string, LeadFileMode>>;
}

export function defaultLeadFilePolicy(): LeadFilePolicy {
  return { defaultMode: "readonly", overrides: [], botDefault: "project", botOverrides: {} };
}

/** Resolve only the configured preference. Host checks authority and checkout availability on every turn. */
export function leadFileRule(policy: LeadFilePolicy, projectId: string, botId?: string) {
  if (botId) {
    const mode = Object.hasOwn(policy.botOverrides, botId) && policy.botOverrides[botId];
    if (mode) return { mode, source: "bot" as const };
    if (policy.botDefault !== "project") return { mode: policy.botDefault, source: "bots" as const };
  }
  const pinned = policy.overrides.find(o => o.projectId === projectId && o.enabled);
  return pinned ? { mode: pinned.mode, source: "project" as const } : { mode: policy.defaultMode, source: "default" as const };
}
