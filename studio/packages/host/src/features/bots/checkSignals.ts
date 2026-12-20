import { createHash } from "node:crypto";
import { existsSync, openSync, readSync, closeSync } from "node:fs";
import { basename } from "node:path";
import { activeWorkSession, type CheckLine, type SessionItem, type Task, type TaskRehearsal, type TaskResult, type WorkCheck } from "@amo-studio/protocol";
import type { FeatureHost } from "../../core/feature.js";

export const fingerprint = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export type Signal = Pick<WorkCheck, "key" | "resultId" | "at" | "lines" | "related">;
const short = (value: string) => value.replace(/\s+/gu, " ").trim().slice(0, 500);

export function deliverySignal(result: TaskResult): Signal {
  const lines = result.acceptanceChecks?.map<CheckLine>(c => ({
    title: c.criterion, detail: c.detail.trim() || "未提供对应依据",
    state: c.status === "failed" ? "有问题" : c.status === "verified" && c.detail.trim() ? "通过" : "未验证",
  })) ?? [];
  if (!lines.length) lines.push({ title: "缺少逐项完成标准", detail: short(result.verification) || "未提供验证说明", state: "未验证" });
  return { key: "result:" + result.id, at: result.updatedAt, resultId: result.id, lines };
}

// Read only the header of a frozen delivery attachment. A file name alone cannot establish pixel dimensions.
function pngSize(path: string) {
  const fd = openSync(path, "r");
  try {
    const b = Buffer.alloc(24);
    if (readSync(fd, b, 0, 24, 0) === 24 && b.toString("hex", 0, 8) === "89504e470d0a1a0a")
      return b.readUInt32BE(16) + "×" + b.readUInt32BE(20);
  } finally { closeSync(fd); }
}

export function screenSignal(host: FeatureHost<"attachments">, task: Task, result: TaskResult): Signal | undefined {
  const ui = /界面|页面|截图|布局|弹窗|按钮|视口|屏幕|面板|\bUI\b|\d+\s*[x×]\s*\d+/iu;
  const lines: CheckLine[] = [];
  const criteria = (result.acceptanceChecks ?? []).filter(c => ui.test(c.criterion + " " + c.detail));
  if (!criteria.length && ui.test(task.title + " " + result.summary + " " + result.verification))
    criteria.push({ criterion: "本次界面改动", detail: result.verification, status: "unverified" });
  if (!criteria.length) return;
  const snapshots: { path: string; size?: string }[] = [];
  for (const v of JSON.parse(host.store.getKv("outcomes:" + task.id)?.value ?? "[]")) {
    if (v.removed || v.workspaceId !== task.workspaceId || v.resultId !== result.id || v.kind !== "image" || !v.blob) continue;
    try {
      const file = host.attachments.get(v.blob);
      if (existsSync(file.path)) snapshots.push({ path: basename(v.path), size: pngSize(file.path) });
    } catch { /* Missing snapshots remain unverified. */ }
  }
  for (const c of criteria) {
    const text = c.criterion + " " + c.detail;
    const dimensions = [...text.matchAll(/(\d+)\s*[xX×]\s*(\d+)/g)].map(m => m[1] + "×" + m[2]);
    const states = text.match(/浅色|深色|暗色|亮色|展开|收起|空态|加载中|悬停|选中|禁用|错误态/g) ?? [];
    const missing: string[] = [];
    for (const d of new Set(dimensions.length ? dimensions : [""])) for (const state of new Set(states.length ? states : [""])) {
      if (!snapshots.some(s => (!d || s.size === d) && (!state || s.path.includes(state)) && (text.includes(s.path) || !!state)))
        missing.push([d, state].filter(Boolean).join(" ") || "对应截图");
    }
    if (missing.length) lines.push({ title: c.criterion, state: "未验证", detail: "本版缺少可对应的截图 · " + missing.join("、") +
      (snapshots.length ? "。已附 " + snapshots.map(s => s.path + " " + (s.size ?? "尺寸待核对")).join("、") : "") });
  }
  return lines.length ? { key: "result:" + result.id, resultId: result.id, at: result.updatedAt, lines } : undefined;
}

export function repeatedFailure(items: SessionItem[]): Signal | undefined {
  const attempts: { id: string; step: string; error: string; at?: string; last: string }[] = [];
  let recent = "";
  for (const i of items) {
    if (i.type === "tool") {
      recent = short(i.summary);
      if (i.status === "failed") attempts.push({ id: i.id, step: i.name + " " + recent, error: short(i.detail || i.summary), at: i.createdAt, last: recent });
      else if (i.status === "completed" && attempts.at(-1)?.step === i.name + " " + recent) attempts.length = 0;
    }
    if (i.type === "turn" && i.state === "failed" && i.error) attempts.push({ id: i.id, step: short(i.error), error: short(i.error), at: i.endedAt, last: recent || short(i.error) });
    if (i.type === "turn" && i.state === "completed") attempts.length = 0;
  }
  const last = attempts.at(-1);
  if (!last) return;
  let n = attempts.length - 1;
  while (n > 0 && attempts[n - 1]!.step === last.step) n--;
  const first = attempts[n]!;
  if (first === last) return;
  return { key: "failure:" + first.id, at: first.at, lines: [
    { title: "首个错误", state: "有问题", detail: first.error },
    { title: "最近尝试 · 连续 " + (attempts.length - n) + " 次", state: "有问题", detail: last.last + " · " + last.error },
    { title: "下一步", state: "未验证", detail: "先核对失败步骤的输入、环境和权限，修正原因后再决定是否重试。" },
  ] };
}

export function failureSignal(host: FeatureHost<"attachments">, task: Task) {
  const session = host.store.listSessions({ taskId: task.id }).filter(s => activeWorkSession(s) && s.kind === "main")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!session) return;
  // Avoid loading an entire long-running transcript (including unrelated messages and images).
  const turns = host.store.findItems(session.id, "turn", {}, { newest: true, limit: 64 });
  const tools = host.store.findItems(session.id, "tool", {}, { newest: true, limit: 128 });
  return repeatedFailure([...turns, ...tools].sort((a, b) => a.seq - b.seq));
}

export function parallelSignal(taskId: string, report: TaskRehearsal): Signal | undefined {
  const paths = new Set(report.parts.filter(p => p.status === "record").map(p => p.path));
  const affected = report.parts.filter(p => paths.has(p.path) && (p.status === "other" || p.status === "overlap" ||
    p.status === "stale" && p.sources.some(s => s.taskId === taskId)));
  if (report.unchanged && !affected.length) return;
  const related = [...new Map(affected.flatMap(p => p.sources.map(s => [s.taskId, { taskId: s.taskId, title: s.title }] as const))).values()];
  const lines: CheckLine[] = affected.slice(0, 30).map(p => ({
    title: (p.status === "other" ? "同文件不同片段" : p.status === "overlap" ? "片段重叠" : "记录已过期") + " · " + p.path + " 行 " + p.line,
    state: p.status === "overlap" ? "有问题" : "未验证", detail: p.sources.map(s => s.title).join("、") + "\n" + p.patch.slice(0, 600),
  }));
  if (!report.unchanged) lines.push({ title: "预演已过期", state: "未验证", detail: "核对时工作区已变化，请重新预演。" });
  return { key: "git:" + fingerprint([report.root, report.head, report.unchanged, affected.map(p => [p.path, p.line, p.patch, p.sources.map(s => s.taskId).sort()])]), related, lines };
}
