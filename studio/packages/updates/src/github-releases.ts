import { execFileSync } from "node:child_process";

export const GITHUB_REPO = "mrLeelin/AgentMonitorOverlay";
export const GITHUB_RELEASES = `https://github.com/${GITHUB_REPO}/releases`;
export function githubRepository(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(value) && !/\/\.{1,2}$/.test(value);
}

export function originRepository(fetchUrls: string, pushUrls: string): string | null {
  const parse = (url: string) => {
    const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([^\s/]+\/[^\s/]+)\/?$/i.exec(url.trim());
    const path = match?.[1]?.replace(/\.git$/i, "");
    return githubRepository(path) ? path : null;
  };
  // Multiple URLs, credentials in a URL, a mirror or a separate push target are all ambiguous.
  const fetch = parse(fetchUrls);
  return fetch && fetch.toLowerCase() === parse(pushUrls)?.toLowerCase() ? fetch : null;
}

export function checkoutRepository(cwd: string) {
  try {
    const remote = (...args: string[]) => execFileSync("git", ["remote", "get-url", ...args, "--all", "origin"], { cwd, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 3000, encoding: "utf8" });
    return originRepository(remote(), remote("--push"));
  } catch { return null; }
}

export const githubReleases = (repository: string) => {
  if (!githubRepository(repository)) throw new Error("GitHub 仓库名称无效。");
  return `https://github.com/${repository}/releases`;
};
export const githubTag = (tool: string, version: string) => `amo-${tool}-v${version}`;
export const releaseVersion = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(v) && v.split(".").every((n) => Number(n) <= 65535);

export interface GithubAsset {
  name: string;
  size: number;
  digest: string;
}

// A release is installable only after both uploads are complete. Ignore other projects' tags and drafts.
export function githubRelease(value: unknown) {
  const r = value as { tag_name?: unknown; prerelease?: unknown; draft?: unknown; assets?: unknown; body?: unknown; published_at?: unknown } | null;
  if (!r || typeof r.tag_name !== "string" || r.draft !== false || typeof r.prerelease !== "boolean" || !Array.isArray(r.assets)) return null;
  const match = /^amo-(studio|reviewer|notes|android)-v(.+)$/.exec(r.tag_name);
  if (!match || !releaseVersion(match[2])) return null;
  const tag = r.tag_name;
  const asset = (name: string) => {
    const a = (r.assets as Array<GithubAsset & { state: string }>).find((x) => x?.name === name && x.state === "uploaded");
    if (!a || !Number.isSafeInteger(a.size) || a.size <= 0 || typeof a.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null;
    return { name, size: a.size, digest: a.digest };
  };
  const android = match[1] === "android";
  const zip = asset(android ? `Studio-Remote-${match[2]}.apk` : `${tag}-standalone-win.zip`);
  const manifest = asset(android ? "android.json" : `${tag}-standalone.json`);
  if (!zip || !manifest) return null;
  return { tag, tool: match[1]!, version: match[2], prerelease: r.prerelease, notes: typeof r.body === "string" ? r.body : "",
    builtAt: typeof r.published_at === "string" ? Date.parse(r.published_at) || 0 : 0, zip, manifest };
}
