import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { CodexCommand } from "./command.js";
import type { CodexModelOverride } from "@amo-studio/protocol";

const DXX_CODEX_FAMILY = /^gpt-\d+(?:\.\d+)*-(astra|sol|terra|luna)$/;

export function dxxCodexModels(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(id => id.length <= 100 && DXX_CODEX_FAMILY.test(id)))].sort();
}

// Dxx loses the command tool with Responses Lite. Keep the installed CLI's
// reasoning levels, tool mode and model instructions instead of pinning a snapshot.
export function dxxCatalog(raw: string, overrides: CodexModelOverride[] = [], disableLite = true, remoteModels: readonly string[] = []): string | undefined {
  const catalog = JSON.parse(raw);
  if (!Array.isArray(catalog?.models) || !catalog.models.length) throw new Error("Invalid Codex model catalog");
  let changed = false;
  for (const model of catalog.models) {
    if (!disableLite || model.use_responses_lite !== true) continue;
    model.use_responses_lite = false;
    changed = true;
  }
  // The CLI clamps effort to its own catalog before sending a request. For provider-only
  // aliases use a standard Responses template, without inheriting a model upgrade or Lite.
  const template = catalog.models.find((m: { slug: string }) => m.slug === "gpt-5.5") ?? catalog.models[0];
  if (disableLite && remoteModels.length) {
    const bundled = new Map<string, typeof template>(catalog.models.map((m: { slug: string }) => [m.slug, m]));
    const familyTemplates = new Map<string, typeof template>();
    for (const [id, model] of bundled) {
      const family = DXX_CODEX_FAMILY.exec(id)?.[1];
      if (family && model.supported_in_api && !familyTemplates.has(family)) familyTemplates.set(family, model);
    }
    let priority = Math.max(0, ...catalog.models.map((model: { priority?: number }) => model.priority ?? 0));
    for (const id of dxxCodexModels(remoteModels)) {
      const known = bundled.get(id);
      if (known) {
        if (known.visibility === "list" || !known.supported_in_api) continue;
        known.visibility = "list";
      } else {
        const family = DXX_CODEX_FAMILY.exec(id)![1]!;
        const base = familyTemplates.get(family) ?? template;
        catalog.models.push({
          ...base, slug: id, display_name: id, description: id, priority: ++priority,
          visibility: "list", supported_in_api: true, upgrade: null, availability_nux: null, use_responses_lite: false,
          additional_speed_tiers: [], service_tiers: [],
        });
      }
      changed = true;
    }
  }
  for (const rule of overrides) {
    const index = catalog.models.findIndex((m: { slug: string }) => m.slug === rule.model);
    const base = index < 0 ? { ...template, slug: rule.model, display_name: rule.model, description: rule.model, upgrade: null, availability_nux: null, use_responses_lite: false } : catalog.models[index];
    const model = {
      ...base, visibility: "list", supported_in_api: true, supports_reasoning_effort_updates: true,
      default_reasoning_level: rule.defaultEffort,
      supported_reasoning_levels: rule.efforts.map(effort => ({ effort, description: effort })),
      additional_speed_tiers: rule.fast ? ["fast"] : [],
      service_tiers: rule.fast ? [{ id: "priority", name: "Fast", description: "Fast" }] : [],
    };
    if (index < 0) catalog.models.push(model);
    else catalog.models[index] = model;
    changed = true;
  }
  return changed ? JSON.stringify(catalog) : undefined;
}

export async function prepareDxxCatalog(cmd: CodexCommand, dataDir: string, env: NodeJS.ProcessEnv, signal: AbortSignal, overrides?: CodexModelOverride[], disableLite = true, remoteModels?: readonly string[]) {
  const { stdout } = await promisify(execFile)(cmd.command, [...cmd.prefixArgs, "debug", "models", "--bundled"], {
    cwd: dataDir, env, signal, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 10000,
  });
  const content = dxxCatalog(stdout, overrides, disableLite, remoteModels);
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
