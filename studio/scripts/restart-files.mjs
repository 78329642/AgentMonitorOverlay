import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const desktop = ["app", "ui"];
const all = ["protocol", "locate", "host", "updates", "traymenu", "reviewer", "notes", ...desktop];
const output = (root, name) => join(root, "packages", name, "dist");

// Only ordinary restart snapshots participate. A failed restart must never evict an older recovery point.
export async function rotateRestartBackups(dataDir, newest) {
  const root = realpathSync(dataDir);
  const snapshots = readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^backup-before-restart-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(d.name))
    .map(d => join(root, d.name)).sort().reverse();
  if (snapshots.length <= 5 || snapshots[0] !== realpathSync(newest)) return;
  const files = dir => {
    if (dirname(dir) !== root || !lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) return;
    const entries = readdirSync(dir, { withFileTypes: true });
    if (!entries.some(e => e.name === "studio.db") || entries.some(e => !e.isFile() || !/^studio\.db(?:-wal|-shm|-journal)?$/.test(e.name))) return;
    return entries.map(e => join(dir, e.name));
  };
  const { DatabaseSync } = await import("node:sqlite");
  let kept = 0;
  for (const dir of snapshots) {
    if (!files(dir)) continue;
    if (kept < 5) {
      const db = new DatabaseSync(join(dir, "studio.db"), { readOnly: true });
      try {
        if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("数据库备份校验未通过");
        db.prepare("SELECT 1 FROM sessions LIMIT 1").get();
      } finally { db.close(); }
      kept++;
      continue;
    }
    for (const file of files(dir) ?? []) unlinkSync(file);
    rmdirSync(dir);
  }
}

export function createStage(root) {
  const builds = join(root, "build");
  mkdirSync(builds, { recursive: true });
  return mkdtempSync(join(builds, "restart-"));
}

// Only script-owned directories in this checkout can be removed or used for a swap.
function checkStage(root, stage) {
  if (dirname(resolve(stage)) !== join(root, "build") || !/^restart-[a-zA-Z0-9]{6}$/.test(basename(stage))) throw new Error("无效的重启构建目录。");
}

export function verifyStage(root, stage) {
  checkStage(root, stage);
  for (const name of all) {
    const files = name === "app" ? ["main.js", "preload.cjs"] : name === "ui" ? ["index.html", "notes.html", "reviewer.html"] :
      name === "host" ? ["bin.js", "restart-signature.js"] : name === "notes" ? ["main.js"] : ["index.js"];
    for (const file of files) if (!existsSync(join(output(stage, name), file))) throw new Error(`缺少构建产物 ${name}/${file}。`);
  }
}

// Stage and installed files are on the same volume. Record each successful rename, including
// the first half of a swap: a file held open by another program must not leave a mixed build.
export function activate(root, stage, desktopOnly, swapHost = false, business = []) {
  checkStage(root, stage);
  const undo = [];
  function move(from, to) {
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
    undo.push(() => renameSync(to, from));
  }
  function rollback() {
    while (undo.length) {
      undo.at(-1)();
      undo.pop();
    }
  }
  try {
    if (desktopOnly && swapHost) {
      const current = join(output(root, "host"), "desktop");
      const next = join(output(stage, "host"), "desktop");
      if (!existsSync(join(next, "host.js"))) throw new Error("构建中缺少工作台 Host 入口。");
      move(current, join(output(join(stage, "previous"), "host"), "desktop"));
      move(next, current);
      for (const module of business) {
        if (!/^features\/[a-z]+\/(routes|service)\.js$/.test(module)) throw new Error("无效的业务模块路径。");
        for (const file of [module, module + ".map"]) {
          const installed = join(output(root, "host"), file);
          const candidate = join(output(stage, "host"), file);
          if (file.endsWith(".map") && !existsSync(candidate)) continue;
          if (existsSync(installed)) move(installed, join(output(join(stage, "previous"), "host"), file));
          move(candidate, installed);
        }
      }
      const cache = join(dirname(output(root, "host")), "tsconfig.tsbuildinfo");
      if (existsSync(cache)) move(cache, join(stage, "previous/packages/host/tsconfig.tsbuildinfo"));
    }
    for (const name of desktopOnly ? desktop : all) {
      const previous = output(join(stage, "previous"), name);
      const current = output(root, name);
      if (existsSync(current)) move(current, previous);
      // The normal tsc -b cache describes the previous dist, not the one being installed.
      const cache = join(dirname(current), "tsconfig.tsbuildinfo");
      if (existsSync(cache)) move(cache, join(dirname(previous), "tsconfig.tsbuildinfo"));
      move(output(stage, name), current);
    }
    return rollback;
  } catch (error) {
    rollback();
    throw error;
  }
}

// Node 24.12 on Windows can abort the process in recursive rmSync on a non-ASCII path.
export async function discardStage(root, stage) {
  checkStage(root, stage);
  const previous = join(stage, "previous");
  // A completed rollback leaves only empty directories. Keep any files left by an incomplete one.
  if (existsSync(previous) && readdirSync(previous, { recursive: true, withFileTypes: true }).some((entry) => !entry.isDirectory())) return;
  await rm(stage, { recursive: true, force: true, maxRetries: 3 });
}

// Keep one previous build. Only retire an older backup after a new workbench confirmed it was live.
export async function commitStage(root, stage) {
  checkStage(root, stage);
  const marker = join(root, "build", "studio-previous.txt");
  const old = existsSync(marker) ? readFileSync(marker, "utf8") : null;
  writeFileSync(marker, basename(stage));
  await rm(join(stage, "packages"), { recursive: true, force: true, maxRetries: 3 });
  await rm(join(stage, "node_modules"), { recursive: true, force: true, maxRetries: 3 });
  if (old && old !== basename(stage)) {
    const previous = join(root, "build", old);
    checkStage(root, previous);
    await rm(previous, { recursive: true, force: true, maxRetries: 3 });
  }
}
