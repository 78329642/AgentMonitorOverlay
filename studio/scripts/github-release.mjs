// Invoked by release.mjs. Build an archive of the confirmed Git commit, never the Studio currently running.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { githubRelease, githubReleases, githubTag, originRepository, releaseVersion } from "../packages/updates/src/github-releases.ts";
import { ANDROID, TOOLS, studio } from "./amo-tools.mjs";
import { androidAssets, androidCode, androidEnvironment, androidManifest } from "./android-release.mjs";
import { buildManifest, builtFor, builtVersion } from "./release-manifest.mjs";

const git = (...args) => execFileSync("git", args, { cwd: dirname(studio), encoding: "utf8", windowsHide: true,
  ...(args[0] === "rev-list" ? { env: { ...process.env, GIT_NO_LAZY_FETCH: "1" }, stdio: "pipe" } : {}) }).trim();

export function branchMismatch(branch, sha, remote, local = git) {
  if (!/^[a-f0-9]{40}$/.test(remote ?? "")) return `无法读取 GitHub 上的 ${branch}，请先同步分支。`;
  const refs = `分支 ${branch} · 本地 ${sha.slice(0, 8)} · GitHub ${remote.slice(0, 8)}。`;
  let counts;
  try {
    counts = /^(\d+)\s+(\d+)$/.exec(local("rev-list", "--left-right", "--count", `${sha}...${remote}`));
  } catch { /* A newer GitHub commit may not be present locally. Do not fetch or change the working tree here. */ }
  if (!counts) return `${refs} 请先获取 origin 的最新提交并同步分支，再重新核对。`;
  const ahead = Number(counts[1]);
  const behind = Number(counts[2]);
  if (ahead && !behind) return `${refs} 还有 ${ahead} 个本地提交未推送。请将要发布的改动提交并推送到 origin 后重新核对。`;
  if (!ahead && behind) return `${refs} 本地落后 ${behind} 个提交，请先同步分支再重新核对。`;
  return `${refs} 本地和远端各有新提交，请先合并或变基并推送，再重新核对。`;
}
function github(args, input) {
  try {
    // Only API JSON needs parsing. Forward release output and all diagnostics directly to the shell's log.
    const result = execFileSync("gh", args, { cwd: studio, windowsHide: true, encoding: "utf8", input,
      stdio: ["pipe", args[0] === "api" ? "pipe" : "inherit", "inherit"], env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
    return result?.trim() ?? "";
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("未找到 GitHub CLI，请安装 gh 并运行 gh auth login。");
    const diagnostics = [err.message, err.stdout, err.stderr].filter(Boolean).join("\n");
    throw new Error(`GitHub 操作失败，请确认 gh 已登录并有仓库写入权限。\n${diagnostics}`);
  }
}

export async function githubAssets(id, version, notes, dir, output, repository) {
  if (builtFor(dir)?.mode !== "standalone" || builtVersion(dir) !== version) throw new Error("独立包的构建模式或版本号与发布目标不符。");
  // A fork's installed tool must keep reading its own releases. Stamp before hashing and zipping.
  const file = join(dir, "resources", "app", "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  pkg.amoBuild.githubRepo = repository;
  pkg.amoBuild.tool = id;
  writeFileSync(file, JSON.stringify(pkg, null, 2));
  const tag = githubTag(id, version);
  const { manifest } = await buildManifest(id, dir, { version, notes });
  const json = join(output, `${tag}-standalone.json`);
  const zip = join(output, `${tag}-standalone-win.zip`);
  writeFileSync(json, JSON.stringify(manifest));
  writeFileSync(join(dir, "amo-version.json"), JSON.stringify(manifest));
  execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-cf", zip, "-C", dirname(dir), basename(dir)], { windowsHide: true });
  return [zip, json];
}

async function build({ id, version, sha, notes, output, run, tests, repository, stage, signing }) {
  stage("install");
  const archive = join(output, "source.tar");
  git("archive", "--format=tar", "--output", archive, sha);
  const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  run(tar, ["-xf", archive, "-C", output], { shell: false });
  const cwd = join(output, "studio");
  run("npm", ["ci", "--prefer-offline", "--no-fund", "--no-audit"], { cwd });
  if (id === "android") {
    await tests(cwd, stage);
    stage("package");
    return androidAssets({ cwd, version, repository, output, run, signing });
  }
  const pkg = join(cwd, "packages", TOOLS[id].pkg, "package.json");
  const packageJson = JSON.parse(readFileSync(pkg, "utf8"));
  // This Electron package downloads its runtime on first use. Packaging reads dist directly, without launching it.
  run(process.execPath, ["node_modules/electron/install.js"], { cwd, shell: false });
  // The release version exists only in the archived build tree. The working checkout and lockfile stay untouched.
  writeFileSync(pkg, JSON.stringify({ ...packageJson, version }, null, 2));
  await tests(cwd, stage);
  stage("package");
  run("npm", ["run", "package:standalone", "--", "--only", id], { cwd });
  return githubAssets(id, version, notes, join(cwd, "release", "standalone", TOOLS[id].name), output, repository);
}

export async function githubPublish({ id, version, sha, promote, notes = "", dryRun = false, run, tests, expectedRepo, stage = () => {} }, deps = {}) {
  stage("verify");
  const android = id === "android";
  if ((!android && !Object.hasOwn(TOOLS, id)) || !releaseVersion(version)) throw new Error("请指定 AMO 工具和 X.Y.Z 版本号。");
  if (android) androidCode(version);
  if (notes.length > 4000) throw new Error("公开说明最多 4000 字。");
  const gh = deps.github ?? github;
  const local = deps.git ?? git;
  const origin = () => {
    try {
      return originRepository(local("remote", "get-url", "--all", "origin"), local("remote", "get-url", "--push", "--all", "origin"));
    } catch { return null; }
  };
  const repository = origin();
  if (!repository) throw new Error("只允许发布到当前项目的 GitHub origin，请检查拉取和推送地址是否一致。");
  const repo = `github.com/${repository}`;
  const api = (path = "") => JSON.parse(gh(["api", "--hostname", "github.com", `repos/${repository}${path ? "/" + path : ""}`]));
  const verifyTarget = () => {
    if ((expectedRepo !== undefined && expectedRepo !== repository) || origin() !== repository) throw new Error("origin 已变化，请重新核对发布仓库。");
    const info = api();
    if (info.full_name?.toLowerCase() !== repository.toLowerCase()) throw new Error("GitHub 实际仓库与 origin 不一致，请检查仓库是否已改名或转移。");
    if (info.private !== false || info.visibility !== "public" || info.archived || info.disabled) throw new Error("只支持发布到可用的公开 GitHub 仓库。");
    if (info.permissions?.push !== true) throw new Error(`当前 GitHub 账号没有 ${repository} 的写入权限。`);
  };
  verifyTarget();
  const tag = githubTag(id, version);
  const url = `${githubReleases(repository)}/tag/${tag}`;
  if (promote) {
    stage("assets");
    const release = githubRelease(api(`releases/tags/${tag}`));
    if (!release?.prerelease || release.tag !== tag) throw new Error(android ? "找不到包含完整 APK 和清单的公开预发布版。" : "找不到包含完整 ZIP 和清单的公开预发布版。");
    if (!dryRun) {
      stage("promote");
      verifyTarget();
      gh(["release", "edit", tag, "--repo", repo, "--prerelease=false", ...(android ? ["--latest=false"] : [])]);
    }
  } else {
    const branch = local("branch", "--show-current");
    if (!branch || !/^[a-f0-9]{40}$/.test(sha) || local("rev-parse", "HEAD") !== sha) throw new Error("当前分支或提交已改变，请重新确认版本。");
    const signing = android ? (deps.androidEnvironment ?? androidEnvironment)() : undefined;
    if (android) androidManifest(local("show", sha + ":studio/android-direct/AndroidManifest.xml"), version);
    // The ref endpoint stays small even for a very large commit and cannot resolve a same-named tag.
    const remote = api(`git/ref/heads/${encodeURIComponent(branch)}`).object?.sha;
    if (remote !== sha) throw new Error(branchMismatch(branch, sha, remote, local));
    const refs = api(`git/matching-refs/tags/${tag}`);
    if (!Array.isArray(refs) || refs.some((r) => r.ref === `refs/tags/${tag}`)) throw new Error(`GitHub 已有标签 ${tag}，请换一个版本号。`);
    if (!dryRun) {
      const base = resolve(tmpdir());
      const output = mkdtempSync(join(base, "amo-github-release-"));
      try {
        const title = `${android ? ANDROID.description : TOOLS[id].description} ${version}`;
        const body = notes.trim() || title;
        const assets = await (deps.build ?? build)({ id, version, sha, notes: body, output, run, tests, repository, stage, signing });
        stage("upload");
        verifyTarget();
        console.log(`正在上传到 GitHub · ${repository} · ${tag}`);
        gh(["release", "create", tag, ...assets, "--repo", repo, "--target", sha, "--title", title, "--prerelease", "--notes-file", "-"], body);
      } finally {
        try {
          if (dirname(resolve(output)) === base && basename(output).startsWith("amo-github-release-")) rmSync(output, { recursive: true, force: true, maxRetries: 3 });
        } catch (err) {
          console.warn("清理临时构建目录失败", err);
        }
      }
    }
  }
  console.log(`${dryRun ? "检查通过，未发布" : "已发布"} · ${url}`);
  return url;
}
