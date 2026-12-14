import { BOT_AUTO_INTAKE_LIMITS, GORILLA_PROJECT_ID_PATTERN, type BotAutoIntake } from "@amo-studio/protocol";
import { HostError } from "../../core/shared.js";

export function autoIntakeRules(value: unknown): { autoIntake?: BotAutoIntake } {
  if (value === undefined || value === null) return {};
  const data = value as Partial<BotAutoIntake>;
  const words = (list: unknown, max: number, label: string, pattern?: RegExp): string[] => {
    if (!Array.isArray(list) || list.length > max) throw new HostError("bad_request", `自动接单的${label}最多 ${max} 项。`);
    const cleaned = [...new Set(list.map((entry) => typeof entry === "string" ? entry.trim() : ""))];
    if (cleaned.some((entry) => !entry || entry.length > BOT_AUTO_INTAKE_LIMITS.length || /[\u0000-\u001f]/u.test(entry) || (pattern && !pattern.test(entry)))) {
      throw new HostError("bad_request", `自动接单的${label}格式无效。`);
    }
    return cleaned;
  };
  if (typeof data !== "object" || typeof data.enabled !== "boolean") throw new HostError("bad_request", "请检查自动接单设置。");
  if (data.startBranch !== undefined && (typeof data.startBranch !== "string" || !data.startBranch.trim() || data.startBranch.startsWith("amo/review/") || /\s/u.test(data.startBranch))) {
    throw new HostError("bad_request", "自动接单的起始分支无效。");
  }
  return { autoIntake: {
    enabled: data.enabled,
    ...(data.startBranch ? { startBranch: data.startBranch } : {}),
    ...(data.allowCardBranch === true ? { allowCardBranch: true } : {}),
    projectIds: words(data.projectIds, BOT_AUTO_INTAKE_LIMITS.projects, "项目", GORILLA_PROJECT_ID_PATTERN),
    keywords: words(data.keywords, BOT_AUTO_INTAKE_LIMITS.keywords, "关键词"),
    requesters: words(data.requesters, BOT_AUTO_INTAKE_LIMITS.requesters, "提单人"),
  } };
}
