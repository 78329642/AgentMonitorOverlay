import { recordedFileEdits, type BotSuggestion, type SessionItem } from "@amo-studio/protocol";

export function groupWishes(rows: BotSuggestion[]) {
  const groups = new Map<string, BotSuggestion[]>();
  for (const row of rows) {
    if (row.status !== "open") continue;
    const key = row.title.trim().replace(/\s+/g, " ").toLowerCase();
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

export function readWishes(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((s): s is string => typeof s === "string" && !!s.trim()))] : [];
}

export function editMap(items: SessionItem[]) {
  const dirs = new Map<string, Map<string, number>>();
  for (const item of items) for (const file of recordedFileEdits(item)) {
    const path = file.path.replaceAll("\\", "/");
    const split = path.lastIndexOf("/");
    const dir = split < 0 ? "根目录" : path.slice(0, split + 1);
    const name = path.slice(split + 1);
    const files = dirs.get(dir) ?? new Map<string, number>();
    files.set(name, (files.get(name) ?? 0) + 1);
    dirs.set(dir, files);
  }
  return [...dirs].map(([dir, files]) => ({ dir, files: [...files] }));
}
