import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GITHUB_RELEASES, GITHUB_REPO } from "@amo-studio/account";
import { removeTempDir } from "@amo-studio/testkit";
import { GithubClient } from "../packages/platform/src/github.ts";
import { Platform } from "../packages/platform/src/platform.ts";
import { branchMismatch, githubAssets, githubPublish } from "./github-release.mjs";
import { failedAssertions, testFailureSummary } from "./release-test-report.mjs";

const sha = "a".repeat(40);
const request = { id: "studio", version: "1.0.12", sha, notes: "更新提示\n第二行" };
const checkout = (repository) => (command) => command === "remote" ? `https://github.com/${repository}.git` : command === "branch" ? "Lin/BaseBranch" : sha;
const git = checkout(GITHUB_REPO);
const access = (repository) => ({ full_name: repository, visibility: "public", private: false, permissions: { push: true } });
const mockGh = (reply, repository = GITHUB_REPO) => vi.fn((args) => args[3] === `repos/${repository}` ? JSON.stringify(access(repository)) : reply(args));
const release = (v, prerelease, tool = "studio") => {
  const tag = `amo-${tool}-v${v}`;
  return { tag_name: tag, prerelease, draft: false, body: "更新提示", assets: ["-win.zip", ".json"].map((suffix) => ({ name: tag + suffix, size: 1, state: "uploaded", digest: "sha256:" + sha + "a".repeat(24) })) };
};

describe("GitHub 公开发布", () => {
  it("keeps more than eight failures, multiple messages, stacks and suite-level errors", () => {
    const assertionResults = Array.from({ length: 13 }, (_, n) => ({
      status: "failed", fullName: `test ${n}`, failureMessages: [`failure ${n}\n    at ${"a".repeat(250)}`, "second assertion"],
    }));
    const result = failedAssertions({ testResults: [
      { name: join(tmpdir(), "many.test.ts"), assertionResults, status: "failed" },
      { name: join(tmpdir(), "broken.test.ts"), status: "failed", message: "module error\n    at module" },
    ] }, tmpdir());
    expect(result).toHaveLength(14);
    expect(testFailureSummary(result)).toContain("14 项失败，涉及 2 个文件。首个出错文件为 many.test.ts");
    expect(testFailureSummary([])).toContain("测试进程");
    expect(result[12]).toEqual({ label: "many.test.ts › test 12", message: assertionResults[12].failureMessages.join("\n") });
    expect(result[13]).toEqual({ label: "broken.test.ts", message: "module error\n    at module" });
  });
  it("explains ahead, behind, diverged and unknown remote histories without mutating refs", () => {
    const remote = "b".repeat(40);
    const mismatch = (counts) => branchMismatch("Lin/BaseBranch", sha, remote, (...args) => {
      expect(args).toEqual(["rev-list", "--left-right", "--count", `${sha}...${remote}`]);
      return counts;
    });
    expect(mismatch("1\t0")).toContain("还有 1 个本地提交未推送");
    expect(mismatch("0\t3")).toContain("本地落后 3 个提交");
    expect(mismatch("1\t2")).toContain("各有新提交");
    expect(mismatch("")).toContain("请先获取 origin");
    expect(mismatch("1\t0")).toContain("本地 aaaaaaaa · GitHub bbbbbbbb");
  });
  it("pins a pushed feature branch, sends the notes via stdin and publishes the two assets as a prerelease", async () => {
    const github = mockGh((args) => args[3]?.includes("git/ref/heads/") ? JSON.stringify({ object: { sha } }) : "[]");
    const build = vi.fn(async () => ["package.zip", "manifest.json"]);
    const url = await githubPublish(request, { git, github, build });
    expect(url).toBe(`${GITHUB_RELEASES}/tag/amo-studio-v1.0.12`);
    expect(github.mock.calls[1][0][3]).toBe(`repos/${GITHUB_REPO}/git/ref/heads/Lin%2FBaseBranch`);
    expect(github).toHaveBeenLastCalledWith(["release", "create", "amo-studio-v1.0.12", "package.zip", "manifest.json", "--repo", `github.com/${GITHUB_REPO}`, "--target", sha, "--title", "AMO Studio 1.0.12", "--prerelease", "--notes-file", "-"], request.notes);
  });

  it("pins a fork for both upload and promotion, even when upstream would also be writable", async () => {
    const fork = "someone/AgentMonitorOverlay";
    const github = mockGh((args) => {
      if (args[3]?.includes("/git/ref/")) return JSON.stringify({ object: { sha } });
      if (args[3]?.includes("/releases/tags/")) return JSON.stringify(release("1.0.12", true));
      return "[]";
    }, fork);
    const deps = { git: checkout(fork), github, build: async () => ["app.zip", "app.json"] };
    expect(await githubPublish({ ...request, expectedRepo: fork }, deps)).toContain(`github.com/${fork}/releases/`);
    await githubPublish({ ...request, promote: true }, deps);
    for (const [args] of github.mock.calls) {
      expect(args.join(" ")).not.toContain(GITHUB_REPO);
      if (args[0] === "release") expect(args[args.indexOf("--repo") + 1]).toBe("github.com/" + fork);
    }
    await expect(githubPublish({ ...request, expectedRepo: GITHUB_REPO }, deps)).rejects.toThrow("origin 已变化");
  });

  it("rejects denied writes, private, transferred and changed origins before publishing", async () => {
    for (const change of [{ permissions: { push: false } }, { private: true }, { full_name: "other/target" }, { archived: true }]) {
      const github = vi.fn(() => JSON.stringify({ ...access(GITHUB_REPO), ...change }));
      const build = vi.fn();
      await expect(githubPublish(request, { git, github, build })).rejects.toThrow();
      await expect(githubPublish({ ...request, promote: true }, { git, github, build })).rejects.toThrow();
      expect(build).not.toHaveBeenCalled();
      expect(github.mock.calls.every(([args]) => args[0] === "api")).toBe(true);
    }
    let repo = GITHUB_REPO;
    const github = mockGh((args) => args[3]?.includes("git/ref/heads") ? JSON.stringify({ object: { sha } }) : "[]");
    const deps = { git: (...args) => checkout(repo)(...args), github, build: async () => { repo = "other/fork"; return []; } };
    await expect(githubPublish(request, deps)).rejects.toThrow("origin 已变化");
    expect(github.mock.calls.every(([args]) => args[0] === "api")).toBe(true);
  });

  it("never builds or publishes unpushed, changed, duplicate, invalid or dry-run inputs", async () => {
    const head = JSON.stringify({ object: { sha } });
    const github = mockGh(vi.fn().mockReturnValueOnce('{"object":{"sha":"other"}}').mockReturnValueOnce(head).mockReturnValueOnce('[{"ref":"refs/tags/amo-studio-v1.0.12"}]').mockReturnValueOnce(head).mockReturnValueOnce("[]"));
    const build = vi.fn();
    const deps = { git, github, build };
    await expect(githubPublish(request, deps)).rejects.toThrow("同步分支");
    await expect(githubPublish({ ...request, sha: "9".repeat(40) }, deps)).rejects.toThrow("已改变");
    await expect(githubPublish(request, deps)).rejects.toThrow("已有标签");
    await expect(githubPublish({ ...request, id: "relay-service" }, deps)).rejects.toThrow();
    await githubPublish({ ...request, dryRun: true }, deps);
    expect(build).not.toHaveBeenCalled();
    expect(github.mock.calls.every(([args]) => args[0] === "api")).toBe(true);
  });

  it("promotes only a complete prerelease, without replacing assets or rebuilding", async () => {
    const github = mockGh(vi.fn().mockReturnValueOnce(JSON.stringify(release("1.0.12", false))).mockReturnValueOnce(JSON.stringify(release("1.0.12", true))));
    const build = vi.fn();
    const phases = [];
    const input = { ...request, promote: true, stage: (id) => phases.push(id) };
    await expect(githubPublish(input, { git, github, build })).rejects.toThrow("预发布版");
    expect(phases.splice(0)).toEqual(["verify", "assets"]);
    await githubPublish(input, { git, github, build });
    expect(phases).toEqual(["verify", "assets", "promote"]);
    expect(build).not.toHaveBeenCalled();
    expect(github).toHaveBeenLastCalledWith(["release", "edit", "amo-studio-v1.0.12", "--repo", `github.com/${GITHUB_REPO}`, "--prerelease=false"]);
  });
});

let root;
afterEach(() => { if (root) removeTempDir(root); root = undefined; });

describe("GitHub 版本检查与安装", () => {
  it("reads paginated releases without credentials and ignores unrelated, draft or incomplete assets", async () => {
    const get = vi.fn(async (url, init) => {
      expect(init.credentials).toBe("omit");
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      if (url.endsWith("page=1")) return Response.json([release("1.0.9", true), { ...release("2.0.0", false), draft: true }, { ...release("3.0.0", false), assets: [] }, { tag_name: "something-else" }], { headers: { link: '<https://example.invalid/>; rel="next"' } });
      expect(url).toBe(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100&page=2`);
      return Response.json([release("1.0.12", true), release("1.0.10", false), release("0.9.1", false, "team-tasks")]);
    });
    expect(await new GithubClient(get).channels()).toEqual({ test: { studio: "1.0.12" }, stable: { studio: "1.0.10", "team-tasks": "0.9.1" } });
  });

  it("installs actual release zips without login, rejects changed bytes, and keeps rollback available", async () => {
    root = mkdtempSync(join(tmpdir(), "amo-studio-test-gh-"));
    const fork = "fork-owner/AgentMonitorOverlay";
    const assets = new Map();
    const releases = [];
    const add = async (version, prerelease) => {
      const dir = join(root, "AMO Studio");
      mkdirSync(join(dir, "resources", "app"), { recursive: true });
      writeFileSync(join(dir, "resources", "app", "package.json"), JSON.stringify({ version, amoBuild: { mode: "platform" } }));
      writeFileSync(join(dir, "AMO Studio.exe"), "mock exe " + version);
      const files = await githubAssets("studio", version, "更新提示", dir, root, fork);
      const row = release(version, prerelease);
      row.assets = files.map((file) => {
        const bytes = readFileSync(file);
        assets.set(`https://github.com/${fork}/releases/download/${row.tag_name}/${basename(file)}`, bytes);
        return { name: basename(file), size: bytes.length, state: "uploaded", digest: "sha256:" + createHash("sha256").update(bytes).digest("hex") };
      });
      releases.push(row);
    };
    await add("1.0.9", false);
    let corrupt = false;
    const github = new GithubClient(async (url) => {
      if (url.startsWith(`https://api.github.com/repos/${fork}/releases?`)) return Response.json(releases);
      const bytes = assets.get(url);
      if (!bytes) throw new Error("unexpected asset " + url);
      return new Response(corrupt && url.endsWith(".zip") ? Buffer.alloc(bytes.length) : bytes);
    }, fork);
    const env = { AMO_HOME: join(root, "home"), AMO_LOCAL_HOME: join(root, "platform") };
    const platform = new Platform({ github, env, argv: [], version: "0.9.0", testMode: true, shell: {}, runningPaths: async () => [], rootDrive: async () => "local" });
    await platform.init();
    const row = () => platform.view().tools[0];
    expect(platform.view().account).toBeNull();
    await platform.install("studio");
    expect(row()).toMatchObject({ installed: "1.0.9", standing: "latest" });
    expect(JSON.parse(readFileSync(join(env.AMO_LOCAL_HOME, "apps", "studio", "current", "resources", "app", "package.json"), "utf8")).amoBuild.githubRepo).toBe(fork);
    await add("1.0.12", true);
    await platform.backgroundUpdate(["--hidden", "--amo-check=00000000-0000-0000-0000-000000000000", "--amo-select-channel=test", "--amo-update-source=somebody/other"]);
    expect(platform.channel()).toBe("stable");
    await platform.backgroundUpdate(["--hidden", "--amo-check=00000000-0000-0000-0000-000000000000", "--amo-select-channel=test", "--amo-update-source=" + fork]);
    expect(platform.channel()).toBe("test");
    expect(row()).toMatchObject({ available: "1.0.12", standing: "update" });
    const status = JSON.parse(readFileSync(join(env.AMO_HOME, "updates.json"), "utf8"));
    expect(status).toMatchObject({ source: "github", repository: fork, state: "online" });
    corrupt = true;
    await platform.install("studio");
    expect(row()).toMatchObject({ installed: "1.0.9", result: { tone: "error", text: expect.stringContaining("SHA-256") } });
    corrupt = false;
    const args = ["--hidden", "--amo-check=00000000-0000-0000-0000-000000000001", "--amo-install=studio@1.0.12", "--amo-update-channel=test"];
    await platform.backgroundUpdate([...args, "--amo-update-source=someone/fork"]);
    expect(row().installed).toBe("1.0.9");
    await platform.backgroundUpdate([...args, "--amo-update-source=" + fork]);
    expect(JSON.parse(readFileSync(join(env.AMO_HOME, "updates.json"), "utf8")).request.state).toBe("done");
    expect(row()).toMatchObject({ installed: "1.0.12", standing: "latest", rollbackTo: "1.0.9" });
    await platform.rollback("studio");
    expect(row().installed).toBe("1.0.9");
    expect(readdirSync(join(env.AMO_LOCAL_HOME, "apps", ".downloads"))).toEqual([]);
  });
});
