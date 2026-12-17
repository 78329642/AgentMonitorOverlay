import { BOT_SKILL_LIMIT, DUTY_MIN_EVERY, botMascotId, supportsBotRuntime, type BotSkillChoice, type BotSkillRef, type DutyItem, type DutySchedule, type StudioBot } from "@amo-studio/protocol";

export const SHARE_PREFIX = "amo-bot://share/";
const maxBytes = 1_048_576;
export const maxLinkLength = SHARE_PREFIX.length + Math.ceil(maxBytes * 4 / 3);

type Skill = Pick<BotSkillRef, "name" | "source">;
export interface SharedPatrol { title: string; schedule: DutySchedule; prompt: string }
export interface BotSharePackage {
  format: "amo-bot";
  version: 1;
  name: string;
  avatar: string | null;
  purpose: string;
  memory?: string;
  skills: Skill[];
  model?: { runtime: string; model: string | null; effort: string | null; fast: boolean | null };
  patrols: SharedPatrol[];
}

export function botPatrols(bot: StudioBot, jobs: readonly DutyItem[]): SharedPatrol[] {
  return jobs.flatMap(({ title, schedule, action }) =>
    action.kind === "bot" && action.botId === bot.id && !action.job ? [{ title, schedule, prompt: action.prompt }] : []);
}

// Construct the portable fields explicitly in both directions. Skill IDs can contain absolute paths.
export function createBotSharePackage(bot: StudioBot, runtime: string | undefined, withMemory: boolean, patrols: SharedPatrol[]): BotSharePackage {
  return {
    format: "amo-bot", version: 1, name: bot.name, avatar: bot.avatar ?? null, purpose: bot.purpose,
    ...(withMemory && bot.memory.trim() ? { memory: bot.memory } : {}),
    skills: (bot.skills ?? []).map(({ name, source }) => ({ name, source })),
    ...(runtime && supportsBotRuntime(runtime) ? { model: { runtime, model: bot.model ?? null, effort: bot.effort ?? null, fast: bot.fast ?? null } } : {}),
    patrols: patrols.map(({ title, schedule, prompt }) => ({ title, schedule: readSchedule(schedule), prompt })),
  };
}

function invalid(): never { throw new Error("分享包内容无效，请让对方重新导出。"); }
function checkSize(size: number) {
  if (size > maxBytes) throw new Error("分享包超过 1 MB，请减少巡视指令或记忆内容。");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function field(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) invalid();
  return value;
}
function readSchedule(value: unknown): DutySchedule {
  const { daily, every } = record(value);
  if (typeof daily === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(daily)) return { daily };
  if (typeof every === "number" && Number.isSafeInteger(every) && every >= DUTY_MIN_EVERY) return { every };
  return invalid();
}
function readAvatar(value: unknown) {
  if (value === null) return null;
  const avatar = field(value, 96_000);
  if (botMascotId(avatar)) return avatar;
  const prefix = "data:image/png;base64,";
  if (!avatar.startsWith(prefix)) invalid();
  const bytes = decode64(avatar.slice(prefix.length));
  const view = new DataView(bytes.buffer);
  if (bytes.length < 45 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 || view.getUint32(16) !== view.getUint32(20) ||
      view.getUint32(16) < 1 || view.getUint32(16) > 128) invalid();
  return avatar;
}
function readModel(value: unknown) {
  const { runtime, model, effort, fast } = record(value);
  if (typeof runtime !== "string" || !supportsBotRuntime(runtime) || (fast !== null && typeof fast !== "boolean")) invalid();
  return { runtime, model: model === null ? null : field(model, 256), effort: effort === null ? null : field(effort, 50), fast };
}

export function parseBotShare(text: string): BotSharePackage {
  checkSize(new TextEncoder().encode(text).length);
  let value: unknown;
  try { value = JSON.parse(text); } catch { invalid(); }
  const data = record(value);
  if (data.format !== "amo-bot") throw new Error("请选择 AMO 机器人分享包（.amo-bot.json）。");
  if (data.version !== 1) throw new Error("不支持这个分享包版本，请检查 AMO Studio 更新。");
  const name = field(data.name, 40).trim();
  if (/[\r\n@\u0000]/u.test(name) || !Array.isArray(data.skills) || data.skills.length > BOT_SKILL_LIMIT ||
      !Array.isArray(data.patrols) || data.patrols.length > 20) invalid();
  return {
    format: "amo-bot", version: 1, name, avatar: readAvatar(data.avatar), purpose: field(data.purpose, 8000),
    ...(data.memory !== undefined ? { memory: field(data.memory, 32_000) } : {}),
    ...(data.model !== undefined ? { model: readModel(data.model) } : {}),
    skills: data.skills.map((item): Skill => {
      const { name, source } = record(item);
      if (source !== "global" && source !== "plugin" && source !== "project") invalid();
      return { name: field(name, 400), source };
    }),
    patrols: data.patrols.map((item) => {
      const { title, schedule, prompt } = record(item);
      return { title: field(title, 80), schedule: readSchedule(schedule), prompt: field(prompt, 20_000) };
    }),
  };
}

export async function readBotSharePackage(file: File) {
  checkSize(file.size);
  return parseBotShare(await file.text());
}

export function shareText(data: BotSharePackage) {
  if (data.patrols.length > 20) throw new Error("一个分享包最多可带 20 项巡视。");
  const text = JSON.stringify(data);
  parseBotShare(text);
  return text;
}

export function shareLink(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return SHARE_PREFIX + btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode64(raw: string) {
  try { return Uint8Array.from(atob(raw), c => c.charCodeAt(0)); } catch { return invalid(); }
}

export function parseShareLink(link: string) {
  if (link.length > maxLinkLength || !link.startsWith(SHARE_PREFIX)) invalid();
  const payload = link.slice(SHARE_PREFIX.length);
  if (!/^[a-zA-Z0-9_-]+$/.test(payload)) invalid();
  const bytes = decode64(payload.replaceAll("-", "+").replaceAll("_", "/"));
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { invalid(); }
  return parseBotShare(text);
}

export function matchSharedSkills(skills: Skill[], catalog: BotSkillChoice[]) {
  const matched: BotSkillRef[] = [], missing: string[] = [];
  for (const skill of skills) {
    const choices = catalog.filter(s => !s.unavailable && s.name === skill.name && s.source === skill.source);
    const found = choices[0];
    if (!found || choices.length !== 1) missing.push(skill.name);
    else if (!matched.some(s => s.id === found.id)) {
      const { name, source, label, id } = found;
      matched.push({ name, source, label, id });
    }
  }
  return { matched, missing };
}

export function copyName(name: string, bots: readonly StudioBot[]) {
  const used = new Set(bots.map(b => b.name.normalize("NFKC").toLowerCase()));
  let candidate = name;
  for (let i = 2; used.has(candidate.normalize("NFKC").toLowerCase()); i++) {
    const suffix = " (" + i + ")";
    candidate = name.slice(0, 40 - suffix.length).replace(/[\uD800-\uDBFF]$/, "") + suffix;
  }
  return candidate;
}

export function botSharePackageFileName(name: string) {
  const safe = name.normalize("NFKC").replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_").trim().slice(0, 40) || "机器人";
  return "Bot-" + safe + ".amo-bot.json";
}
