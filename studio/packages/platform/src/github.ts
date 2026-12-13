import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { githubReleases, GITHUB_REPO, githubRelease, githubTag, type GithubAsset } from "@amo-studio/account";
import { checkManifest, compareVersions, PlatformError, type Channels, type ManifestSummary } from "./manifest.js";
import type { Installer } from "./installer.js";
import { packageSource, unpackedRoot, unpackZip } from "./package-install.js";
import { discard } from "./remove.js";
import type { TaskView } from "./view.js";

type Release = NonNullable<ReturnType<typeof githubRelease>>;

/** Reads only public GitHub data. Never hand this client a team account or a GitHub CLI token. */
export class GithubClient {
  private releases = new Map<string, Release>();
  private generation = 0;
  constructor(private readonly request: typeof fetch = fetch, readonly repository = GITHUB_REPO) {
    githubReleases(repository); // Validate before using it in an API path.
  }

  private async get(url: string, timeout: number) {
    const res = await this.request(url, { signal: AbortSignal.timeout(timeout), credentials: "omit", headers: { "User-Agent": "AMO-Platform" } });
    if (!res.ok) {
      const why = res.status === 403 || res.status === 429 ? "，请稍后重试" : "";
      throw new PlatformError("server", `GitHub 返回 ${res.status}${why}`);
    }
    return res;
  }

  async channels(): Promise<Channels> {
    const api = `https://api.github.com/repos/${this.repository}/releases`;
    const generation = ++this.generation;
    const releases = new Map<string, Release>();
    const channels: Channels = { stable: {}, test: {} };
    for (let page = 1; ; page++) {
      const response = await this.get(`${api}?per_page=100&page=${page}`, 25_000);
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) throw new PlatformError("bad_data", "GitHub 版本列表格式不对");
      for (const item of rows) {
        const r = githubRelease(item);
        if (!r) continue;
        releases.set(r.tag, r);
        const channel = r.prerelease ? channels.test : channels.stable;
        const previous = channel[r.tool];
        if (!previous || compareVersions(r.version, previous) > 0) channel[r.tool] = r.version;
      }
      if (!response.headers.get("link")?.includes('rel="next"')) break;
    }
    if (generation === this.generation) this.releases = releases;
    return channels;
  }

  private release(tool: string, version: string) {
    const release = this.releases.get(githubTag(tool, version));
    if (!release) throw new PlatformError("not_found", "此版本已不在 GitHub 上，请刷新版本列表。");
    return release;
  }

  async summary(tool: string, version: string): Promise<ManifestSummary> {
    const r = this.release(tool, version);
    return { tool, name: tool, version, notes: r.notes, builtAt: r.builtAt, exe: "" };
  }

  private async asset(r: Release, asset: GithubAsset, file: string, progress?: (done: number) => void) {
    // Resolve from our fixed repository and verified tag/asset names, never a URL in user-authored release notes.
    const res = await this.get(`${githubReleases(this.repository)}/download/${r.tag}/${asset.name}`, 20 * 60_000);
    if (!res.body) throw new PlatformError("bad_data", "GitHub 下载内容为空。");
    let done = 0;
    const hash = createHash("sha256");
    const measure = new Transform({ transform(chunk: Buffer, _enc, next) {
      done += chunk.length;
      if (done > asset.size) return next(new PlatformError("checksum", "下载大小超出 GitHub 文件记录。"));
      hash.update(chunk);
      progress?.(done);
      next(null, chunk);
    } });
    await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), measure, createWriteStream(file, { flags: "wx" }));
    if (done !== asset.size || `sha256:${hash.digest("hex")}` !== asset.digest) throw new PlatformError("checksum", `${asset.name} 与 GitHub SHA-256 不符，请重新下载。`);
  }

  /** Both downloads are pinned to one release, even if a refresh changes channels in the middle of an install. */
  async install(installer: Installer, tool: string, version: string, report: (progress: Partial<TaskView>) => void, unpack = unpackZip) {
    const r = this.release(tool, version);
    const dir = join(installer.appsDir, ".downloads");
    mkdirSync(dir, { recursive: true });
    const staging = mkdtempSync(join(dir, "github-"));
    const json = join(staging, r.manifest.name);
    const zip = join(staging, r.zip.name);
    const dest = join(staging, "unpacked");
    try {
      if (r.manifest.size > 32 * 1024 * 1024) throw new PlatformError("bad_data", "GitHub 清单过大。");
      await this.asset(r, r.manifest, json);
      const manifest = checkManifest(JSON.parse(readFileSync(json, "utf8")), tool, version);
      report({ phase: "package", doneBytes: 0, totalBytes: r.zip.size });
      let last = 0;
      await this.asset(r, r.zip, zip, (doneBytes) => {
        if (Date.now() - last < 150 && doneBytes !== r.zip.size) return;
        last = Date.now();
        report({ doneBytes });
      });
      report({ phase: "unpacking" });
      await unpack(zip, dest);
      return await installer.install(tool, version, packageSource(manifest, unpackedRoot(dest)), report, { fresh: true });
    } finally {
      discard(staging, installer.appsDir);
    }
  }
}
