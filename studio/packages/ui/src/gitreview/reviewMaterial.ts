import type { GitChangedFile, Workspace } from "@amo-studio/protocol";
import type { BotMaterial } from "../bots/botSurface.js";
import { excerpt } from "../chat/materials.js";
import { fileName } from "../files/paths.js";
import { STATUS_NAME } from "./logic.js";

export interface ReviewSnapshot {
  workspace: Pick<Workspace, "name" | "path">;
  scope: string;
  files: readonly GitChangedFile[];
  truncated?: boolean;
  selected: string | null;
  // Only read the review's actual data on release. The visible DOM may contain a virtualised
  // subset of rows, both halves of a split view, unrelated comments or a private draft.
  diff(file: GitChangedFile): string | Promise<string>;
}

export type ReviewHit = { kind: "review" } | { kind: "file" | "diff"; path: string };

export function reviewHint(hit: ReviewHit, count: number) {
  if (hit.kind === "review") return "松手检查整个 Review · " + count + " 个文件";
  return (hit.kind === "file" ? "松手检查文件 · " : "松手检查差异 · ") + excerpt(fileName(hit.path), 50);
}

function describe(file: GitChangedFile) {
  return [STATUS_NAME[file.status], file.oldPath ? file.oldPath + " → " + file.path : file.path,
    file.binary ? "二进制文件" : "+" + file.additions + " −" + file.deletions].join(" · ");
}

function absolute(root: string, path: string) {
  if (/^(?:[a-z]:[\\/]|[\\/])/i.test(path)) return path;
  const sep = root.includes("\\") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + path.replace(/\//g, sep);
}

export async function reviewContent(data: ReviewSnapshot, hit: ReviewHit): Promise<BotMaterial & { kind: "file" } | null> {
  const { files, workspace, scope } = data;
  const hint = reviewHint(hit, files.length);
  const header = "Git Review · " + workspace.name + " · " + scope;
  if (hit.kind === "review") {
    const title = "Git Review · " + files.length + " 个文件";
    const summary = "改动清单 · " + files.length + " 个文件" + (data.truncated ? "（仅列出 Review 已加载的部分）" : "");
    const text = [workspace.path, header, summary, ...files.map(describe)].join("\n");
    return { kind: "file", title, hint, text: excerpt(text, 16000) };
  }
  const file = files.find(f => f.path === hit.path);
  if (!file || (hit.kind === "diff" && file.path !== data.selected)) return null;
  const title = (hit.kind === "diff" ? "文件差异 · " : "文件 · ") + fileName(file.path);
  const lines = [absolute(workspace.path, file.path), header, describe(file)];
  if (!file.binary) {
    try { lines.push(await data.diff(file) || "没有可显示的文字差异。"); }
    catch { lines.push("无法读取差异，仅引用文件路径和改动统计。"); }
  }
  return { kind: "file", title: excerpt(title, 300), hint, text: excerpt(lines.join("\n"), 16000) };
}
