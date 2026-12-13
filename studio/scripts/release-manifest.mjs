import { createHash } from "node:crypto";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { tool } from "./amo-tools.mjs";

/** sha256 of a file, streamed (Electron's own files are over 100 MB). */
export function hashFile(file) {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (c) => h.update(c))
      .on("end", () => ok(h.digest("hex")))
      .on("error", fail);
  });
}

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile() && e.name !== "amo-version.json") out.push(p);
  }
  return out;
}

function appPackage(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "resources", "app", "package.json"), "utf8"));
  } catch {
    return null;
  }
}

/** The version package-portable wrote into the program folder (resources/app/package.json), or null. */
export function builtVersion(dir) {
  return appPackage(dir)?.version ?? null;
}

export function builtFor(dir) {
  const b = appPackage(dir)?.amoBuild;
  return b && typeof b === "object" && typeof b.mode === "string" ? { mode: b.mode, runtime: typeof b.runtime === "string" ? b.runtime : null } : null;
}

/**
 * The manifest of a program folder, and where each object's content is on this machine. `builtAt` is when the folder
 * was written (its newest file), in ms. `runtime` (2026-10-29) is the Electron version it was built with.
 */
export async function buildManifest(id, dir, { version, notes, history }) {
  const t = tool(id);
  const files = [];
  const sources = new Map();
  let builtAt = 0;
  for (const file of walk(dir)) {
    const path = relative(dir, file).split(sep).join("/");
    const st = statSync(file);
    const sha256 = await hashFile(file);
    files.push({ path, size: st.size, sha256 });
    if (!sources.has(sha256)) sources.set(sha256, file);
    builtAt = Math.max(builtAt, Math.round(st.mtimeMs));
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const exe = `${t.name}.exe`;
  if (!files.some((f) => f.path === exe)) throw new Error(`${dir} 里没有 ${exe}：这不是 ${t.name} 的程序文件夹`);
  const runtime = builtFor(dir)?.runtime;
  return { manifest: { tool: id, name: t.name, version, builtAt, exe, ...(runtime ? { runtime } : {}), notes, ...(history ? { history } : {}), files }, sources };
}
