import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { githubReleases, githubTag, originRepository, releaseVersion } from "@amo-studio/account";
import type { ReleaseCatalog, ReleaseJob, ReleasePreview, ReleaseRequest } from "./version-view.js";

// The scripts are deliberately absent in a packaged Studio. Read the very same tool list used by release.mjs.
export async function releaseCatalog(root: string): Promise<ReleaseCatalog> {
  const { TOOLS, toolVersion } = await import(pathToFileURL(join(root, "scripts", "amo-tools.mjs")).href) as {
    TOOLS: Record<string, { platform: boolean; description: string }>;
    toolVersion(id: string): string;
  };
  const git = (...args: string[]) => promisify(execFile)("git", args, { cwd: root, windowsHide: true }).then((r) => r.stdout.trim() || null, () => null);
  const [branch, commit, fetch, push] = await Promise.all([git("branch", "--show-current"), git("rev-parse", "HEAD"), git("remote", "get-url", "--all", "origin"), git("remote", "get-url", "--push", "--all", "origin")]);
  const [ahead, changed] = await Promise.all([
    branch ? git("rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`) : null,
    git("status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "--", "."),
  ]);
  const tools = Object.entries(TOOLS).filter(([, t]) => t.platform).map(([id, t]) => ({ id, name: t.description, version: toolVersion(id), portable: id !== "relay" }));
  return { tools, branch, commit, ahead: Number(ahead) || 0, changes: changed?.split(/\r?\n/).length ?? 0, repository: originRepository(fetch ?? "", push ?? "") };
}

export function releasePlan(catalog: ReleaseCatalog, request: ReleaseRequest) {
  const tool = catalog.tools.find((t) => t.id === request?.tool);
  if (!tool) throw new Error("没有这个工具");
  const { action, version } = request;
  if (!releaseVersion(version)) throw new Error("版本号请填写 X.Y.Z，每段为 0 到 65535 的整数。");
  if (action === "zip" && tool.portable) return { title: `生成 ${tool.name} ${version} 便携包`, detail: "将从当前工作区构建，包含未提交的源码改动。只在本机生成 ZIP，不修改源码版本或上传。", args: null };
  const repository = catalog.repository;
  if (!repository) throw new Error("发布需要唯一的 GitHub origin，且拉取和推送地址必须指向同一仓库。");
  const releaseUrl = `${githubReleases(repository)}/tag/${githubTag(tool.id, version)}`;
  if (action === "test") {
    if (!catalog.branch || !catalog.commit) throw new Error("请先检出要发布的 Git 分支。");
    if (request.notes !== undefined && (typeof request.notes !== "string" || request.notes.length > 4000)) throw new Error("公开说明最多 4000 字。");
    return { title: `公开发布 ${tool.name} ${version} 测试版`, detail: `GitHub · ${repository}\n${catalog.branch} · ${catalog.commit.slice(0, 10)}\n\n将测试、打包并上传 ZIP 和校验清单。任何人都能下载。只使用已推送的提交。\n\n公开说明\n${request.notes?.trim() || tool.name + " " + version}`, args: ["github", tool.id, version, catalog.commit, "--expected-repo", repository], releaseUrl };
  }
  if (action === "promote") return { title: `将 ${tool.name} ${version} 转为正式版`, detail: `将把 ${repository} 上的公开预发布版标为正式版，稳定通道用户可收到更新。请确认已经通过验收。\n${releaseUrl}`, args: ["github-promote", tool.id, version, "--expected-repo", repository], releaseUrl };
  throw new Error("不支持这项打包操作");
}

type Run = (root: string, args: string[], output: (text: string) => void, input?: string) => Promise<void>;
const run: Run = (root, args, output, input) => new Promise((resolve, reject) => {
  // Only the fixed npm build needs cmd on Windows. Tool ids and versions are always literal Node arguments.
  const build = args.length === 0;
  const child = spawn(build ? "npm" : "node", build ? ["run", "build"] : args, {
    cwd: root, windowsHide: true, shell: build && process.platform === "win32", stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => { /* Early script exit: reported by close. */ });
  child.stdin.end(input ?? "");
  if (child.pid) {
    try { setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Process may already have exited. */ }
  }
  child.stdout.setEncoding("utf8").on("data", output);
  child.stderr.setEncoding("utf8").on("data", output);
  child.once("error", reject);
  child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`命令退出码 ${code ?? "未知"}`)));
});

function failureReason(output: string, err: unknown): string {
  const marker = "发布停下了：";
  const at = output.lastIndexOf(marker);
  return at >= 0 ? output.slice(at + marker.length).trim().slice(0, 700) : err instanceof Error ? err.message : String(err);
}

// Use the same checks as the actual upload. The cached tracking ref can lag a push from a different machine.
export async function checkRelease(root: string, catalog: ReleaseCatalog, request: ReleaseRequest, execute: Run = run) {
  const plan = releasePlan(catalog, request);
  if (!plan.args) return;
  let output = "";
  try {
    await execute(root, ["scripts/release.mjs", ...plan.args, "--dry-run"], (text) => { output = (output + text).slice(-3000); });
  } catch (err) {
    throw new Error(failureReason(output, err));
  }
}

/** Owned by the shell, so navigating away or reloading the page neither loses nor repeats an operation. */
export class VersionJobs {
  current: ReleaseJob | null = null;
  private pending?: { preview: ReleasePreview; request: ReleaseRequest; catalog: ReleaseCatalog; until: number };
  constructor(private readonly root: string, private readonly execute: Run = run) {}

  prepare(catalog: ReleaseCatalog, request: ReleaseRequest): ReleasePreview {
    if (this.current?.state === "running") throw new Error("已有打包或发布任务在进行。");
    this.pending = undefined;
    const { title, detail } = releasePlan(catalog, request);
    const preview = { token: randomUUID(), title, detail, action: request.action };
    this.pending = { preview, request: { ...request }, catalog, until: Date.now() + 5 * 60_000 };
    return preview;
  }

  cancel(token: string) {
    if (this.pending?.preview.token === token) this.pending = undefined;
  }

  // The final click consumes a single preview. The renderer cannot substitute a different repository or payload.
  start(catalog: ReleaseCatalog, token: string) {
    const saved = this.pending;
    if (!saved || token !== saved.preview.token) throw new Error("请先确认版本和发布目标。");
    this.pending = undefined;
    if (Date.now() > saved.until || catalog.repository !== saved.catalog.repository || catalog.commit !== saved.catalog.commit || catalog.branch !== saved.catalog.branch) {
      throw new Error("确认已过期，或仓库、分支、提交已变化，请重新核对。");
    }
    const request = saved.request;
    const plan = releasePlan(catalog, request);
    const job: ReleaseJob = { state: "running", text: plan.title, output: "" };
    this.current = job;
    const output = (s: string) => { job.output = (job.output + s).slice(-6000); };
    const work = async () => {
      if (plan.args) {
        await this.execute(this.root, ["scripts/release.mjs", ...plan.args, ...(request.action === "test" ? ["--notes-stdin"] : [])], output, request.action === "test" ? request.notes?.trim() : undefined);
        job.releaseUrl = plan.releaseUrl;
        if (request.action === "test") job.prerelease = { tool: request.tool, version: request.version };
      } else {
        job.text = `正在构建 · ${plan.title}`;
        await this.execute(this.root, [], output);
        job.text = `正在打包 · ${plan.title}`;
        // Never replace a zip already shared, even if its version was chosen again.
        const parent = join(this.root, "release", "share");
        mkdirSync(parent, { recursive: true });
        const dir = mkdtempSync(join(parent, `${request.tool}-`));
        await this.execute(this.root, ["scripts/package-portable.mjs", dir, "--zip", "--only", request.tool, "--portable-version", request.version], output);
        const zip = readdirSync(dir).find((name) => name.endsWith(`-${request.version}-portable.zip`));
        if (!zip || !existsSync(join(dir, zip))) throw new Error("打包结束，但没有找到生成的 ZIP。");
        job.archive = join(dir, zip);
      }
    };
    void work().then(() => {
      job.state = "done";
      job.text = `已完成 · ${plan.title}`;
    }, (err) => {
      job.state = "failed";
      job.text = `${plan.title}失败 · ${failureReason(job.output, err)}`;
    });
  }
}
