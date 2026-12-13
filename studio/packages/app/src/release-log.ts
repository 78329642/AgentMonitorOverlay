import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { readJsonFile, writeJsonFile } from "@amo-studio/updates";
import type { ReleaseCatalog, ReleaseJob, ReleaseLogPart, ReleaseRequest, ReleaseStep } from "./version-view.js";

const phases = {
  test: [["verify", "仓库校验"], ["install", "安装依赖"], ["types", "类型检查"], ["tests", "自动化测试"], ["package", "构建打包"], ["upload", "上传发布"]],
  promote: [["verify", "仓库校验"], ["assets", "检查附件"], ["promote", "转正式版"]],
  zip: [["build", "本地构建"], ["archive", "打包 ZIP"], ["files", "校验文件"]],
};

// Redact complete lines, after decoding the child streams and before writing or exposing them to the renderer.
const secrets = [...new Set(Object.entries(process.env)
  .filter(([key, value]) => /(?:TOKEN|PASSW(?:OR)?D|SECRET|API_?KEY|AUTHORIZATION|PRIVATE_KEY)$/i.test(key) && value && value.length >= 8)
  .map(([, value]) => value!))];

export function cleanReleaseText(text: string): string {
  let safe = stripVTControlCharacters(text)
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[已隐藏]@")
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s]+/gi, "$1?[已隐藏]")
    .replace(/\b(?:github_pat_|gh[pousr]_|npm_|sk-)[\w-]{10,}\b/g, "[已隐藏]")
    .replace(/(\b(?:authorization|password|passwd|api[-_]?key|[\w-]{0,80}(?:token|secret))["']?\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?|\bbearer\s+)[^\s"']+/gi, "$1[已隐藏]");
  for (const secret of secrets) safe = safe.replaceAll(secret, "[已隐藏]");
  return safe;
}

const validId = (id: string) => typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const partSize = 256 * 1024;

/** One log per operation. Status polling sends only the byte count, never the whole build transcript. */
export class ReleaseLogs {
  private readonly handles = new Map<string, number>();
  private readonly memory = new Map<string, Buffer[]>();
  private readonly records = new Map<string, ReleaseJob>();
  constructor(private readonly dir: string) {}

  private path(id: string) { return join(this.dir, id + ".log"); }

  start(catalog: ReleaseCatalog, request: ReleaseRequest, text: string, preflight = false): ReleaseJob {
    const now = Date.now();
    const steps: ReleaseStep[] = (preflight ? [["check", "发布预检"]] : phases[request.action]).map(([id, label]) => ({ id: id!, label: label!, state: "pending" }));
    const job: ReleaseJob = {
      id: randomUUID(), tool: request.tool, name: catalog.tools.find((t) => t.id === request.tool)!.name, version: request.version,
      action: request.action, branch: catalog.branch, repository: catalog.repository, commit: catalog.commit, preflight,
      startedAt: now, lastOutputAt: now, state: "running", text, steps, logBytes: 0,
    };
    this.records.set(job.id, job);
    try {
      mkdirSync(this.dir, { recursive: true });
      // Reuse the descriptor for the whole run. Reopening the file for every Vitest line can stall the shell.
      this.handles.set(job.id, openSync(this.path(job.id), "ax", 0o600));
      job.logPath = this.path(job.id);
    } catch { this.fallback(job); }
    this.append(job, [text, catalog.repository, catalog.branch, catalog.commit].filter(Boolean).join(" · "));
    this.step(job, steps[0]!.id);
    return job;
  }

  private fallback(job: ReleaseJob) {
    job.logError = "日志目录写入失败，完整日志仅在本次运行期间可用，请复制保存。";
    delete job.logPath;
    this.memory.set(job.id, []);
  }

  private save(job: ReleaseJob) {
    try { writeJsonFile(join(this.dir, job.id + ".json"), job); }
    catch { job.logError = "无法保存发布记录，请复制日志后再退出。"; }
  }

  append(job: ReleaseJob, text: string, stream = "发布") {
    const now = new Date();
    const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
    const data = Buffer.from(`[${stamp}] [${stream}] ${cleanReleaseText(text)}${text.endsWith("\n") ? "" : "\n"}`, "utf8");
    if (!this.memory.has(job.id)) {
      try { appendFileSync(this.handles.get(job.id)!, data); }
      catch { this.fallback(job); }
    }
    this.memory.get(job.id)?.push(data);
    job.logBytes += data.length;
    job.lastOutputAt = now.getTime();
  }

  step(job: ReleaseJob, id: string) {
    const curr = job.steps.find((s) => s.state === "running");
    const next = job.steps.find((s) => s.state === "pending");
    if (job.state !== "running" || next?.id !== id) return;
    const now = Date.now();
    if (curr) { curr.state = "done"; curr.finishedAt = now; }
    next.state = "running";
    next.startedAt = now;
    this.append(job, `开始 · ${next.label}`);
    this.save(job);
  }

  finish(job: ReleaseJob, state: "done" | "failed", text: string) {
    job.state = state;
    job.finishedAt = Date.now();
    job.text = cleanReleaseText(text);
    const step = job.steps.find((s) => s.state === "running");
    if (step) { step.state = state; step.finishedAt = job.finishedAt; }
    this.append(job, job.text);
    const handle = this.handles.get(job.id);
    if (handle !== undefined) {
      this.handles.delete(job.id);
      try { closeSync(handle); } catch { job.logError = "日志文件关闭失败，请核对文件内容。"; }
    }
    this.save(job);
  }

  history(): ReleaseJob[] {
    let files: string[] = [];
    try { files = readdirSync(this.dir); } catch { /* No persisted releases yet. */ }
    for (const file of files) {
      const id = file.replace(/\.json$/, "");
      if (!file.endsWith(".json") || !validId(id) || this.records.has(id)) continue;
      const job = readJsonFile<ReleaseJob>(join(this.dir, file));
      if (!job || job.id !== id || !Array.isArray(job.steps) || !job.steps.length || !job.steps.every((step) => step && typeof step.label === "string")) continue;
      if (job.logPath) {
        job.logPath = this.path(id);
        try { job.logBytes = statSync(job.logPath).size; } catch { job.logError = "未找到对应日志文件。"; }
      } else job.logError = "上次运行未能将完整日志写入磁盘。";
      if (job.state === "running") {
        job.state = "failed";
        job.text = "上次退出时未收到结束状态，请先核对发布结果。";
        for (const step of job.steps) if (step.state === "running") step.state = "failed";
      }
      this.records.set(id, job);
    }
    return [...this.records.values()].filter((job) => job.state !== "running").sort((a, b) => b.startedAt - a.startedAt);
  }

  async read(id: string, offset: number): Promise<ReleaseLogPart> {
    if (!validId(id) || !this.records.has(id) || !Number.isSafeInteger(offset) || offset < 0) throw new Error("无效的发布记录或读取位置。");
    const chunks = this.memory.get(id);
    const extra = chunks ? Buffer.concat(chunks) : null;
    let file;
    try { file = await open(this.path(id), "r"); } catch (err) { if (!extra) throw err; }
    try {
      const size = file ? (await file.stat()).size : 0;
      const total = size + (extra?.length ?? 0);
      if (offset >= total) return { total, bytes: new Uint8Array() };
      if (file && offset < size) {
        const bytes = new Uint8Array(Math.min(partSize, size - offset));
        const result = await file.read(bytes, 0, bytes.length, offset);
        return { total, bytes: bytes.subarray(0, result.bytesRead) };
      }
      return { total, bytes: new Uint8Array(extra!.subarray(offset - size, offset - size + partSize)) };
    } finally { await file?.close(); }
  }
}
