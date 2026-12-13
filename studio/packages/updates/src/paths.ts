import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { readJsonFile } from "./json.js";

export type Env = Record<string, string | undefined>;

/** %APPDATA%\AMO, or AMO_HOME. */
export function amoHome(env: Env = process.env): string {
  if (env.AMO_HOME) return resolve(env.AMO_HOME);
  return join(env.APPDATA || join(homedir(), "AppData", "Roaming"), "AMO");
}

/** %LOCALAPPDATA%\AMO, or AMO_LOCAL_HOME. */
export function amoLocalHome(env: Env = process.env): string {
  if (env.AMO_LOCAL_HOME) return resolve(env.AMO_LOCAL_HOME);
  return join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "AMO");
}

/** A file of the shared set: `amoFile("programs.json")`. */
export function amoFile(name: string, env: Env = process.env): string {
  return join(amoHome(env), name);
}

/** Shared path only for the Studio data directory, separate from each repository's program files. */
export const studioSettings = (env: Env = process.env) => amoFile("studio.json", env);

/** Import only the previous directory choice. Never open an old account or change the previous installation. */
export function previousStudioDataDir(env: Env = process.env): string | null {
  const previous = readJsonFile<{ studioDataDir?: unknown }>(amoFile("platform.json", env))?.studioDataDir;
  return typeof previous === "string" && isAbsolute(previous.trim()) ? resolve(previous.trim()) : null;
}
