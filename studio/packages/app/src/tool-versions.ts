import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { compareVersions, githubRepository, platformFile, programsFile, readJsonFile, updatesFile, type Env, type PlatformUpdates, type ToolVersion } from "@amo-studio/account";
import type { PlatformAction, VersionView } from "./version-view.js";

const validId = /^[a-z][a-z0-9-]{0,31}$/;
const versionOrNull = (v: unknown) => v === null || typeof v === "string" && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(v);
function validTool(t: ToolVersion) {
  return t && typeof t.id === "string" && validId.test(t.id) && typeof t.name === "string"
    && versionOrNull(t.available) && versionOrNull(t.installed) && (t.notes === null || typeof t.notes === "string")
    && ["not-installed", "latest", "update", "ahead", "not-in-channel", "restart", "dev"].includes(t.standing);
}

export function readUpdates(env: Env): PlatformUpdates | null {
  const data = readJsonFile<PlatformUpdates>(updatesFile(env));
  if (!data || !["test", "stable"].includes(data.channel) || !["signed-out", "checking", "online", "offline"].includes(data.state)
    || !Number.isFinite(data.checkedAt) || !Array.isArray(data.tools) || !data.tools.every(validTool)) return null;
  if (data.repository !== undefined && !githubRepository(data.repository)) return null;
  if (data.request && (typeof data.request.key !== "string" || typeof data.request.message !== "string" || !["running", "done", "failed"].includes(data.request.state))) return null;
  return data;
}

// No network or installer in Studio. An unmanaged copy can still announce a newer version offered by the platform.
export function pendingUpdates(view: VersionView): ToolVersion[] {
  const snapshot = view.updates;
  if (!view.platformFound || !snapshot || snapshot.state !== "online") return [];
  return snapshot.tools.filter((t) => t.available && (t.installed
    ? t.standing === "update" && compareVersions(t.available, t.installed) > 0
    : t.id === "studio" && compareVersions(t.available, view.version) > 0));
}

/** The unpacked platform's entry also works before its first self-update (no programs.json entry yet). */
export function platformLaunch(env: Env, sourceRoot: string | null, install?: PlatformAction, repository?: string) {
  const root = readJsonFile<{ root?: string }>(platformFile(env))?.root;
  const installed = readJsonFile<{ tools?: { platform?: { dir?: string; exe?: string } } }>(programsFile(env))?.tools?.platform;
  const key = randomUUID();
  const args = ["--hidden", `--amo-check=${key}`];
  if (install && typeof install === "object" && "channel" in install) {
    const snapshot = readUpdates(env);
    if (!snapshot?.repository || snapshot.source !== "github" || snapshot.channelLocked || repository?.toLowerCase() !== snapshot.repository.toLowerCase() ||
      (install.channel !== "test" && install.channel !== "stable")) throw new Error("当前平台无法切换通道。");
    args.push(`--amo-select-channel=${install.channel}`, `--amo-update-source=${snapshot.repository}`);
  } else if (install) {
    const snapshot = readUpdates(env);
    const tool = snapshot?.tools.find((t) => t.id === install.id);
    if (!snapshot || snapshot.state !== "online" || !tool?.available || tool.available !== install.version || !["update", "not-installed"].includes(tool.standing)) throw new Error("版本状态已变化，请重新检查。");
    if (snapshot.source === "github" && !snapshot.repository) throw new Error("请先升级 AMO 平台以支持后台安装。");
    if (snapshot.repository && repository && snapshot.repository.toLowerCase() !== repository.toLowerCase()) throw new Error("平台与 Studio 的 GitHub 仓库不同，请使用相同仓库发布的平台。");
    args.push(`--amo-install=${tool.id}@${tool.available}`, `--amo-update-channel=${snapshot.channel}`, `--amo-update-source=${snapshot.repository ?? "team"}`);
  }
  for (const dir of [root, installed?.exe === "AMO Platform.exe" ? installed.dir : null]) {
    if (typeof dir !== "string" || !isAbsolute(dir)) continue;
    const file = join(dir, "AMO Platform.exe");
    if (existsSync(file)) return { file, args, key };
  }
  if (sourceRoot && existsSync(join(sourceRoot, "packages", "platform", "dist", "main.js"))) {
    return { file: process.execPath, args: [join(sourceRoot, "packages", "platform"), ...args], key };
  }
  return null;
}

export async function openPlatform(target: ReturnType<typeof platformLaunch>, testMode: boolean) {
  if (!target) throw new Error("未找到 AMO 平台。请从 GitHub Releases 下载平台，解压后打开 AMO Platform.exe。");
  if (testMode) {
    (globalThis as { __amoPlatformArgs?: string[] }).__amoPlatformArgs = target.args;
    return target.key;
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(target.file, target.args, { cwd: dirname(target.file), detached: true, windowsHide: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
  return target.key;
}
