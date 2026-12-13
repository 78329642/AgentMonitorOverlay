import { app, ipcMain, session, type BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { checkoutRepository, githubRepository, GITHUB_REPO } from "./github-releases.js";
import { readJsonFile } from "./json.js";
import { currentProgram, ToolUpdater, type BuildMode } from "./updater.js";
import { names, type ToolId, type UpdateAction } from "./updates.js";

interface Build { version: string; amoBuild: { tool: ToolId; mode: BuildMode; githubRepo?: string } }
const meta = () => app.isPackaged ? readJsonFile<Build>(join(app.getAppPath(), "package.json")) : null;

async function launch(file: string, args: string[], fresh = false) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (fresh) for (const key of Object.keys(env)) if (key.startsWith("AMO_STUDIO_")) delete env[key];
  await new Promise<void>((ok, fail) => {
    const child = spawn(file, args, { cwd: fresh ? dirname(file) : process.cwd(), env, stdio: "ignore", detached: true, windowsHide: true });
    child.once("error", fail);
    child.once("spawn", () => { child.unref(); ok(); });
  });
}

/** Before acquiring the single instance lock, honor a completed install launched from the original ZIP. */
export async function forwardEntry() {
  const build = meta();
  if (!build || build.amoBuild?.mode !== "standalone") return false;
  const { tool, githubRepo } = build.amoBuild;
  if (!githubRepository(githubRepo) || !Object.hasOwn(names, tool)) return false;
  try {
    const file = currentProgram(tool, build.version, githubRepo);
    if (!file || file.toLowerCase() === process.execPath.toLowerCase()) return false;
    await launch(file, process.argv.slice(1));
    app.exit(0);
    return true;
  } catch (error) {
    // A missing or damaged installed version must never make the original launcher unusable.
    console.warn("无法打开已安装版本，将运行当前程序", error);
    return false;
  }
}

export interface DesktopOptions {
  id: ToolId;
  version: string;
  sourceRoot?: string;
  test: boolean;
  beforeRestart?(): Promise<void>;
}

export function desktopUpdates(opts: DesktopOptions) {
  const build = meta()?.amoBuild;
  const mode = opts.sourceRoot ? "source" : build?.mode === "standalone" ? "standalone" : "portable";
  const repository = opts.sourceRoot ? checkoutRepository(opts.sourceRoot) : build?.githubRepo;
  const test = globalThis as { __amoUpdateFetch?: typeof fetch; __amoUpdateLaunch?: string };
  // Don't silently switch a fork with a missing/ambiguous origin to the upstream repository.
  const repo = githubRepository(repository) ? repository : !opts.sourceRoot && !build ? GITHUB_REPO : null;
  if (!repo || build?.tool && build.tool !== opts.id) return { mode, updater: null } as const;
  const updater = new ToolUpdater({
    id: opts.id, repository: repo, version: opts.version, mode, programDir: dirname(process.execPath),
    request: (url, init) => {
      if (opts.test) return test.__amoUpdateFetch?.(url, init) ?? Promise.resolve(Response.json([]));
      return session.defaultSession.fetch(url instanceof URL ? url.href : url, init);
    },
    launch: async (file, restart) => {
      if (opts.test) { test.__amoUpdateLaunch = file; return; }
      if (!restart) return launch(file, [], true);
      await opts.beforeRestart?.();
      app.relaunch({ execPath: file, args: [] });
      app.quit();
    },
  });
  const refresh = () => void updater.run({ action: "check" }).catch(() => { /* view() carries the reason */ });
  void app.whenReady().then(() => {
    refresh();
    if (!opts.test) setInterval(refresh, 30 * 60_000).unref();
  });
  return { mode, updater } as const;
}

/** Only trusted UI windows of an independent tool can invoke its own updater. */
export function auxiliaryUpdates(opts: DesktopOptions, windows: () => BrowserWindow[]) {
  const { updater, mode } = desktopUpdates(opts);
  const allowed = (event: Electron.IpcMainInvokeEvent) => {
    if (!windows().some(w => !w.isDestroyed() && w.webContents === event.sender && w.webContents.mainFrame === event.senderFrame))
      throw new Error("请在本工具的窗口中操作更新。");
  };
  ipcMain.handle("amo:tool-status", event => {
    allowed(event);
    return updater ? { mode, version: opts.version, updates: updater.view() } : null;
  });
  ipcMain.handle("amo:tool-update", (event, action: UpdateAction) => {
    allowed(event);
    if (!updater) throw new Error("当前工具随 Studio 更新。");
    return updater.run(action);
  });
  updater?.subscribe(() => {
    for (const w of windows()) if (!w.isDestroyed()) w.webContents.send("amo:tool-changed");
  });
}
