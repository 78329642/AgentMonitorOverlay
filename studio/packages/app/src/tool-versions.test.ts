import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { originRepository } from "@amo-studio/updates";
import { removeTempDir } from "@amo-studio/testkit";
import { pendingUpdates } from "./tool-versions.js";
import { checkRelease, releasePlan, VersionJobs } from "./version-jobs.js";
import { ReleaseLogs } from "./release-log.js";
import type { ReleaseCatalog, VersionView } from "./version-view.js";

let root = "";
afterEach(() => { if (root) removeTempDir(root); root = ""; });
const temp = () => root = mkdtempSync(join(tmpdir(), "amo-studio-test-versions-"));

describe("工具版本", () => {
  it("shows one notice for a newer Studio and clears it after installation or on failure", () => {
    const view: VersionView = { mode: "standalone", version: "0.9.9", bundled: [], job: null, updates: {
      id: "studio", repository: "test/repo", channel: "test", state: "online", checkedAt: 1, installed: "0.9.9", available: "0.9.10",
      notes: "", error: null, progress: null, rollback: null, restart: false,
    } };
    expect(pendingUpdates(view)).toEqual([{ id: "studio", name: "AMO Studio", installed: "0.9.9", available: "0.9.10" }]);
    view.updates!.restart = true;
    expect(pendingUpdates(view)).toEqual([]);
    view.updates!.restart = false;
    view.updates!.state = "offline";
    expect(pendingUpdates(view)).toEqual([]);
  });
});

const catalog: ReleaseCatalog = { branch: "Lin/BaseBranch", commit: "a".repeat(40), ahead: 0, changes: 0, repository: "mrLeelin/AgentMonitorOverlay", tools: [
  { id: "studio", name: "Studio", version: "0.9.46", portable: true },
] };
const zip = { tool: "studio", action: "zip", version: "0.9.47" } as const;

describe("打包与分发", () => {
  const mobile = { ...catalog, tools: [...catalog.tools, { id: "android", name: "AMO Android", version: "0.3.1", portable: false }] };
  const both = { ...zip, action: "test", androidVersion: "0.3.2" } as const;

  it("checks both tags before confirmation and records separate releases with a direct APK link", async () => {
    const dir = temp();
    const run = vi.fn(async (_root: string, _args: string[]) => {});
    await checkRelease(dir, mobile, both, run);
    expect(run.mock.calls.map(([, args]) => [args[2], args[3], args.at(-1)])).toEqual([["studio", "0.9.47", "--dry-run"], ["android", "0.3.2", "--dry-run"]]);
    const jobs = new VersionJobs(dir, run);
    const preview = jobs.prepare(mobile, both);
    expect(preview.title).toContain("AMO Android 0.3.2");
    jobs.start(mobile, preview.token);
    await vi.waitFor(() => expect(jobs.logs.history()).toHaveLength(2));
    expect(jobs.current).toMatchObject({ state: "done", tool: "android", apkUrl: "https://github.com/mrLeelin/AgentMonitorOverlay/releases/download/amo-android-v0.3.2/Studio-Remote-0.3.2.apk" });
    expect(() => jobs.prepare(mobile, { ...both, action: "zip" })).toThrow();
  });

  it("stops the batch after a failed first upload", async () => {
    const run = vi.fn(async () => { throw new Error("upload failed"); });
    const jobs = new VersionJobs(temp(), run);
    jobs.start(mobile, jobs.prepare(mobile, both).token);
    await vi.waitFor(() => expect(jobs.current?.state).toBe("failed"));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps the entire preflight log across shells with no token, even when it exceeds the old tail limit", async () => {
    const dir = temp();
    const logs = new ReleaseLogs(dir);
    const run = vi.fn(async (_root: string, _args: string[], output: (s: string) => void) => {
      output("first line");
      output("Authorization: Bearer demo-secret-value");
      output("中间完整输出".repeat(3000));
      output("发布停下了：没有写入权限");
      throw new Error("退出码 1");
    });
    await expect(checkRelease(dir, catalog, { ...zip, action: "test" }, run, logs)).rejects.toThrow("没有写入权限");
    const [job] = new ReleaseLogs(dir).history();
    expect(job).toMatchObject({ state: "failed", preflight: true });
    const data = readFileSync(job!.logPath!, "utf8");
    expect(data).toContain("first line");
    expect(data).toContain("中间完整输出".repeat(3000));
    expect(data).not.toContain("demo-secret-value");
    expect(data).toContain("没有写入权限");
  });

  it("receives real stage IPC, drains stdout and stderr, and reads an entire multi-part UTF-8 log after retry", async () => {
    const dir = temp();
    const logs = join(dir, "history");
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, "scripts", "release.mjs"), [
      'process.stdout.write("首行：编译诊断\\n");',
      'process.send({type:"release-stage",id:"install"});',
      'process.stdout.write("Authorization: Bearer demo-");',
      'process.stderr.write("错误流首行\\n");',
      'await new Promise(resolve=>setTimeout(resolve, 25));',
      'process.stdout.write("private-value\\n");',
      'process.send({type:"release-stage",id:"types"});',
      'process.send({type:"release-stage",id:"tests"});',
      'process.stdout.write("完整".repeat(60000)+"\\n");',
      'process.stderr.write("发布停下了：测试未通过\\n错误流末行");',
      'process.exitCode = 1;',
    ].join("\n"));
    const jobs = new VersionJobs(dir, undefined, logs);
    jobs.start(catalog, jobs.prepare(catalog, { ...zip, action: "test" }).token);
    await vi.waitFor(() => expect(jobs.current?.state).toBe("failed"), { timeout: 10000 });
    const job = jobs.current!;
    expect(job.steps.map((s) => s.state)).toEqual(["done", "done", "done", "failed", "pending", "pending"]);
    expect(job.text).toContain("测试未通过");
    expect(JSON.stringify(job).length).toBeLessThan(4000);
    const retry = new VersionJobs(dir, async (_root, _args, output) => {
      output("assets", "stage");
      output("promote", "stage");
      output("新的发布已完成");
    }, logs);
    retry.start(catalog, retry.prepare(catalog, { ...zip, action: "promote" }).token);
    await vi.waitFor(() => expect(retry.current?.state).toBe("done"));
    expect(retry.current?.steps.every((step) => step.state === "done")).toBe(true);
    const persisted = new ReleaseLogs(logs);
    expect(persisted.history().map((j) => j.state)).toEqual(["done", "failed"]);
    const parts: Uint8Array[] = [];
    for (let offset = 0; offset < job.logBytes;) {
      const part = await persisted.read(job.id, offset);
      expect(part.total).toBe(job.logBytes);
      expect(part.bytes.length).toBeGreaterThan(0);
      parts.push(part.bytes);
      offset += part.bytes.length;
    }
    expect(parts.length).toBeGreaterThan(1);
    const all = Buffer.concat(parts).toString("utf8");
    expect(all).toContain("[stdout] 首行：编译诊断");
    expect(all).toContain("[stderr] 错误流首行");
    expect(all).toContain("完整".repeat(60000));
    expect(all).toContain("错误流末行");
    expect(all).toContain("命令退出码 1");
    expect(all).not.toContain("demo-private-value");
    expect(all).not.toContain("新的发布已完成");
    await expect(persisted.read("../outside", 0)).rejects.toThrow("无效");
  }, 15000);

  it("runs a read-only preflight before confirming and surfaces the branch mismatch instead of exit code 1", async () => {
    const execute = vi.fn(async (_root: string, _args: string[], output: (text: string) => void) => {
      output("发布停下了：还有 1 个本地提交未推送。");
      throw new Error("命令退出码 1");
    });
    await checkRelease(temp(), catalog, zip, execute);
    expect(execute).not.toHaveBeenCalled();
    await expect(checkRelease(root, catalog, { ...zip, action: "test" }, execute)).rejects.toThrow("还有 1 个本地提交未推送。");
    expect(execute.mock.calls[0]?.[1]).toEqual(["scripts/release.mjs", "github", "studio", zip.version, catalog.commit, "--expected-repo", catalog.repository, "--dry-run"]);
  });
  it("only accepts matching GitHub origins, including SSH forks, with no fallback", () => {
    const fork = "https://github.com/another/AgentMonitorOverlay.git";
    expect(originRepository(fork, "git@github.com:another/AgentMonitorOverlay.git")).toBe("another/AgentMonitorOverlay");
    expect(originRepository(fork, "ssh://git@github.com/another/AgentMonitorOverlay")).toBe("another/AgentMonitorOverlay");
    for (const url of ["", "https://github.com/elsewhere/project.git", "https://github.com.evil.invalid/org/repo", "file:///local", fork + "\n" + fork, "https://user@github.com/a/b"]) {
      expect(originRepository(fork, url)).toBeNull();
    }
    for (const action of ["test", "promote"] as const) expect(() => releasePlan({ ...catalog, repository: null }, { ...zip, action })).toThrow("origin");
  });

  it("locks confirmations to the reviewed origin, branch, commit and version and rejects replay", () => {
    const jobs = new VersionJobs(temp(), vi.fn());
    const request = { ...zip, action: "test" as const };
    const preview = jobs.prepare(catalog, request);
    expect(() => jobs.start({ ...catalog, repository: "other/fork" }, preview.token)).toThrow("已变化");
    expect(() => jobs.start(catalog, preview.token)).toThrow("请先确认");
    const another = jobs.prepare(catalog, request);
    expect(() => jobs.start({ ...catalog, commit: "b".repeat(40) }, another.token)).toThrow("已变化");
    const cancelled = jobs.prepare(catalog, request);
    jobs.cancel(cancelled.token);
    expect(() => jobs.start(catalog, cancelled.token)).toThrow("请先确认");
    expect(jobs.current).toBeNull();
  });

  it("limits commands to catalog tools and strict version numbers, and pins the current branch SHA", () => {
    for (const version of ["", "-x", "1.2.3 && exit", "../1.2.3", "1.2.65536", "01.2.3"]) expect(() => releasePlan(catalog, { ...zip, version })).toThrow();
    for (const tool of ["relay", "relay-service", "auto", "ios", "studio --skip-tests"]) expect(() => releasePlan(catalog, { ...zip, tool })).toThrow();
    expect(() => releasePlan({ ...catalog, branch: null }, { ...zip, action: "test" })).toThrow("分支");
    expect(releasePlan(catalog, { ...zip, action: "test" }).args).toEqual(["github", "studio", "0.9.47", catalog.commit, "--expected-repo", catalog.repository]);
    expect(releasePlan(catalog, { ...zip, action: "promote" }).args).toEqual(["github-promote", "studio", "0.9.47", "--expected-repo", catalog.repository]);
  });

  it("cancels without spawning anything, serializes builds, and reveals only a produced archive", async () => {
    const calls: string[][] = [];
    let finish!: () => void;
    const jobs = new VersionJobs(temp(), async (_root, args, output) => {
      calls.push(args);
      if (!args.length) return new Promise<void>((resolve) => { finish = resolve; });
      output("done");
      writeFileSync(join(args[1]!, "AMO-Studio-0.9.47-portable.zip"), "zip");
    });
    jobs.cancel(jobs.prepare(catalog, zip).token);
    expect(calls).toEqual([]);
    jobs.start(catalog, jobs.prepare(catalog, zip).token);
    expect(() => jobs.prepare(catalog, zip)).toThrow("进行");
    finish();
    await vi.waitFor(() => expect(jobs.current?.state).toBe("done"));
    expect(calls[1]).toEqual(["scripts/package-portable.mjs", expect.stringContaining(join(root, "release", "share")), "--zip", "--only", "studio", "--portable-version", "0.9.47"]);
    expect(jobs.current?.archive).toContain("AMO-Studio-0.9.47-portable.zip");
  });

  it("returns a share link on success and never treats handwritten public notes as command arguments", async () => {
    const execute = vi.fn(async () => {});
    const jobs = new VersionJobs(temp(), execute);
    const notes = "选好版本后发布 & 测试";
    jobs.start(catalog, jobs.prepare(catalog, { ...zip, action: "test", notes }).token);
    await vi.waitFor(() => expect(jobs.current?.state).toBe("done"));
    expect(execute).toHaveBeenCalledWith(root, ["scripts/release.mjs", "github", "studio", "0.9.47", catalog.commit, "--expected-repo", catalog.repository, "--notes-stdin"], expect.any(Function), notes);
    expect(jobs.current?.releaseUrl).toBe("https://github.com/mrLeelin/AgentMonitorOverlay/releases/tag/amo-studio-v0.9.47");
    expect(jobs.current?.prerelease).toEqual({ tool: "studio", version: "0.9.47" });
  });

  it("runs the release script after confirmation and keeps failure details for retry", async () => {
    const execute = vi.fn(async () => { throw new Error("请先同步分支"); });
    const jobs = new VersionJobs(temp(), execute);
    jobs.start(catalog, jobs.prepare(catalog, { ...zip, action: "test" }).token);
    await vi.waitFor(() => expect(jobs.current?.state).toBe("failed"));
    expect(execute).toHaveBeenCalledWith(root, ["scripts/release.mjs", "github", "studio", "0.9.47", catalog.commit, "--expected-repo", catalog.repository, "--notes-stdin"], expect.any(Function), undefined);
    expect(jobs.current?.text).toContain("请先同步分支");
  });
});
