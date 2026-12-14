import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { CodexCommand } from "./command.js";

// Dxx loses the command tool with Responses Lite. Keep the installed CLI's
// reasoning levels, tool mode and model instructions instead of pinning a snapshot.
export function dxxCatalog(raw: string): string | undefined {
  const catalog = JSON.parse(raw);
  if (!Array.isArray(catalog?.models) || !catalog.models.length) throw new Error("Invalid Codex model catalog");
  let changed = false;
  for (const model of catalog.models) {
    if (model.use_responses_lite !== true) continue;
    model.use_responses_lite = false;
    changed = true;
  }
  return changed ? JSON.stringify(catalog) : undefined;
}

export async function prepareDxxCatalog(cmd: CodexCommand, dataDir: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const { stdout } = await promisify(execFile)(cmd.command, [...cmd.prefixArgs, "debug", "models", "--bundled"], {
    cwd: dataDir, env, signal, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 10000,
  });
  const content = dxxCatalog(stdout);
  if (!content) return;
  const path = join(dataDir, `dxx-models-${createHash("sha256").update(content).digest("hex").slice(0, 16)}.json`);
  if (!existsSync(path)) {
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, content);
      renameSync(tmp, path);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  return path;
}
