import { open } from "node:fs/promises";
import { isAbsolute, sep } from "node:path";
import { CHANGE_PURPOSE_INSTRUCTIONS, FILE_PURPOSE_INSTRUCTIONS, REVIEW_CHANGE_PURPOSE_INSTRUCTIONS, type FileDiff, type GitFileDiff } from "@amo-studio/protocol";
import { HostError } from "../../core/shared.js";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_PROMPT_CHARS = 16_000;

export function isProjectFile(relativePath: string): boolean {
  return !!relativePath && relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath) &&
    !relativePath.toLowerCase().split(sep).includes(".git") && !(process.platform === "win32" && relativePath.includes(":"));
}

/** Reads a bounded snapshot. Hashing that same text lets an ordinary file change invalidate the cached explanation. */
export async function readPurposeText(file: string): Promise<string> {
  const handle = await open(file, "r").catch(() => null);
  if (!handle) throw new HostError("not_found", "当前项目里找不到这个文件");
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new HostError("bad_request", "只有文本代码文件可以生成说明");
    if (info.size > MAX_FILE_BYTES) throw new HostError("bad_request", "这个代码文件超过 1 MB，无法生成说明");
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read({ buffer: bytes, position: 0 });
    if (bytesRead !== info.size) throw new HostError("conflict", "读取时文件发生了变化，请重试");
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(0, bytesRead));
      if (!text.includes("\0")) return text;
    } catch {
      // Unrecognised text encoding or binary bytes.
    }
    throw new HostError("bad_request", "这个文件是二进制或编码无法识别，不能生成代码说明");
  } finally {
    await handle.close();
  }
}

/**
 * The request repeats the task before the data (2026-11-30): with the task only in the system prompt, a relay channel
 * once answered a clipped StoryWorkbook.cs with "你没有说明具体需求" and a code review, which was then cached.
 * It is the system prompt's own text (the person, same day): a shorter second wording had already lost 看不出来的就直说
 * and 不要标题和列表, and on a channel that drops the system prompt it was the only one read.
 */
export function purposeInput(path: string, text: string, deleted: boolean): { input: string; partial: boolean } {
  const clipped = text.length > MAX_PROMPT_CHARS;
  const code = clipped ? `${text.slice(0, 12_000)}\n\n〔中间代码省略〕\n\n${text.slice(-4_000)}` : text;
  const source = deleted ? "删除时留下的代码片段，可能不完整" : clipped ? "当前文件的开头和结尾" : "当前文件";
  const task = `任务：给下面这份文件写简介。${FILE_PURPOSE_INSTRUCTIONS}${partialNote(clipped, deleted)}下面 JSON 里的 code 是待分析的源码。`;
  return { input: `${task}\n\n${JSON.stringify({ path, source, code })}`, partial: clipped || deleted };
}

function partialNote(clipped: boolean, deleted: boolean): string {
  if (deleted) return "代码是删除时留下的片段，按已有部分说明即可。";
  return clipped ? "文件较长，只给了开头和结尾，中间省略是正常的，按已有部分说明即可，不要要求补充。" : "";
}

/**
 * Longest reply kept as a file explanation. The prompt asks for at most 120 characters (2026-11-30: a summary is for a
 * person's quick look); the margin keeps a slightly long one from failing, a list of every name used does not fit.
 */
const MAX_PURPOSE_CHARS = 250;

/** Why a model reply is not a short explanation (a review, a list, an essay), or null when it may be shown and cached. */
export function purposeReplyProblem(reply: string): string | null {
  if (!reply) return "模型没有返回文件说明，请重试";
  if (reply.length > MAX_PURPOSE_CHARS) return "模型返回的不是简短的文件说明（内容过长），没有保存，请重试";
  if (/^\s*(#{1,6}\s|\d+[.)、]\s*|[-*]\s)/m.test(reply)) return "模型返回的不是简短的文件说明（出现了标题或列表），没有保存，请重试";
  return null;
}

/** How much of a turn's diff, and of the file beside it, the model is given for 这次改动做了什么. */
const MAX_CHANGE_DIFF_CHARS = 14_000;
const MAX_CHANGE_FILE_CHARS = 6_000;

/**
 * The request for 这次改动做了什么 (2026-11-30): the turn's diff of the file is what is explained; the start of the file
 * as it is now (absent for a deleted one) only tells the model what the changed places belong to. A file the turn made
 * is said to be new and comes without `file` (pass null): its change is its text already, and unsaid the model
 * explained a "change" to a file that was not there before.
 */
export function changeInput(path: string, diff: string, fileText: string | null, kind: FileDiff["change"], scope: "turn" | "git" = "turn"): { input: string; partial: boolean } {
  const diffClipped = diff.length > MAX_CHANGE_DIFF_CHARS;
  const fileClipped = fileText !== null && fileText.length > MAX_CHANGE_FILE_CHARS;
  const change = diffClipped ? `${diff.slice(0, 10_000)}\n\n〔中间的改动省略〕\n\n${diff.slice(-4_000)}` : diff;
  // Git Review (2026-11-30): one git diff of the file, not a turn's edits joined.
  const git = scope === "git";
  const about = kind === "delete" ? `这个文件在${git ? "这段改动里" : "这一轮"}被删除了，没有文件内容可参考。`
    : kind === "add" ? (git ? "这个文件是新建的，改动里就是它的内容：说明新建了什么、各部分起什么作用。" : "这个文件是这一轮新建的，改动里就是它的内容（新建后又改过的，后面接着那几次修改）：说明新建了什么、各部分起什么作用。")
    : fileText === null ? "没有文件内容可参考，只按改动说明。" : "";
  const notes = `${diffClipped ? "改动较长，只给了开头和结尾，中间省略是正常的，按已有部分说明即可，不要要求补充。" : ""}${about}`;
  const task = git
    ? `任务：给下面这个文件在这段 Git 改动里的改动写说明。${REVIEW_CHANGE_PURPOSE_INSTRUCTIONS}${notes}下面 JSON 里的 change 是要说明的改动（统一 diff 格式）${fileText !== null ? "，file 是改动后的文件，只是帮你看懂改动所在位置的背景" : ""}。`
    : `任务：给这一轮在下面这个文件里的改动写说明。${CHANGE_PURPOSE_INSTRUCTIONS}${notes}下面 JSON 里的 change 是要说明的改动${fileText !== null ? "，file 只是帮你看懂改动所在位置的背景" : ""}。`;
  const data = { path, change, ...(fileText !== null ? { file: fileClipped ? fileText.slice(0, MAX_CHANGE_FILE_CHARS) : fileText } : {}) };
  return { input: `${task}\n\n${JSON.stringify(data)}`, partial: diffClipped || fileClipped };
}

/** Longest reply shown as a change explanation; the prompt asks for at most 250 characters. */
const MAX_CHANGE_CHARS = 600;

/** Why a reply is not a short change explanation (an essay, headings, a code block), or null when it may be shown. */
export function changeReplyProblem(reply: string): string | null {
  if (!reply) return "模型没有返回改动说明，请重试";
  if (reply.length > MAX_CHANGE_CHARS) return "模型返回的改动说明太长，请重试";
  if (/^\s*#{1,6}\s/m.test(reply) || reply.includes("```")) return "模型返回的不是简短的改动说明（出现了标题或代码块），请重试";
  return null;
}

/**
 * A Git Review diff as the model reads it (2026-11-30): unified diff text of its hunks, and the file after the change
 * (its unchanged and added lines; the whole new file is in `lines`, so a commit's file needs no second git call).
 */
export function gitDiffText(diff: GitFileDiff): { diff: string; after: string } {
  const sign = { context: " ", add: "+", del: "-" } as const;
  const parts = diff.hunks.map((h) => [`@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@`, ...diff.lines.slice(h.start, h.end).map((l) => sign[l.kind] + l.text)].join("\n"));
  return { diff: parts.join("\n"), after: diff.lines.filter((l) => l.kind !== "del").map((l) => l.text).join("\n") };
}
