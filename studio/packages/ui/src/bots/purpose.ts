export function isLongPurpose(purpose: string): boolean {
  const trimmed = purpose.trim();
  return trimmed.length > 90 || /\n/.test(trimmed) || /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|\|)/.test(trimmed);
}

/** 职责文件常以角色名为标题，摘要优先用标题后的第一段说明。 */
export function summarizePurpose(purpose: string, botName: string): string {
  const lines = purpose
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^\|?[-:\s|]+\|?$/.test(line));
  const first = lines.find((line) => !/^#{1,6}\s/.test(line) && line !== botName) ?? lines[0] ?? "";
  const cleaned = first
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.startsWith(`${botName} `) ? cleaned.slice(botName.length + 1).trim() : cleaned;
}
