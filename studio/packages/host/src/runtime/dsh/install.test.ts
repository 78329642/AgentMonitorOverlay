import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { startHost } from "../../host-process.js";
import { StaticCredentialReader } from "../credentials.js";
import { FakeServers } from "../codex/fake-servers.test-support.js";

const child = vi.hoisted(() => ({
  execFileSync: vi.fn((..._args: unknown[]): string => {
    throw new Error("synchronous child process is not allowed on startup");
  }),
  execFile: vi.fn((...args: unknown[]): void => {
    const callback = args[3] as (error: Error | null, stdout: string, stderr: string) => void;
    queueMicrotask(() => callback(null, "1.2.3\n", ""));
  }),
}));
vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:child_process")>();
  return { ...original, execFileSync: child.execFileSync, execFile: child.execFile };
});

import { DSH_PATH_KEY, DSH_SOURCE_KEY, dshUnavailable, findDesktopDsh, probeDesktopDshVersion, resolveDsh, type KvStore } from "./install.js";

describe("DSH startup checks do not run external programs synchronously (2026-12-21)", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "amo-studio-test-dshinstall-"));
    child.execFileSync.mockClear();
    child.execFile.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    removeTempDir(root);
  });
  const kv = (values: Record<string, string>): KvStore => ({ getKv: (k) => (k in values ? { value: values[k]! } : undefined), setKv: () => undefined });

  function installedDesktop() {
    const desktop = join(root, "DeepSeek Harness");
    mkdirSync(join(desktop, "resources"), { recursive: true });
    writeFileSync(join(desktop, "DeepSeek Harness.exe"), "");
    writeFileSync(join(desktop, "resources", "app.asar"), "");
    return { AMO_STUDIO_DSH_DESKTOP: desktop, AMO_STUDIO_NODE: process.execPath };
  }

  it("serves /api/health before launching DSH, and still answers while settings wait for its version", async () => {
    const { AMO_STUDIO_DSH_DESKTOP } = installedDesktop();
    vi.stubEnv("AMO_STUDIO_DSH_DESKTOP", AMO_STUDIO_DSH_DESKTOP);
    const exe = join(AMO_STUDIO_DSH_DESKTOP, "DeepSeek Harness.exe");
    const host = await startHost({
      dataDir: join(root, "data"), port: 0, servers: new FakeServers([]), credentials: new StaticCredentialReader({}), dshFolderAccess: null,
      profiles: [{ id: "dsh-deepseek", label: "DeepSeek", runtime: "dsh", provider: "deepseek-official", model: null }],
    });
    try {
      const health = async () => (await fetch(host.info.url + "/api/health", { headers: { connection: "close" } })).json();
      await expect(health()).resolves.toMatchObject({ ok: true, pid: host.info.pid });
      expect(child.execFileSync.mock.calls.some(([cmd]) => cmd === exe)).toBe(false);
      expect(child.execFile.mock.calls.some(([cmd]) => cmd === exe)).toBe(false);
      let finish!: (err: null, stdout: string) => void;
      child.execFile.mockImplementationOnce((...args) => { finish = args[3] as typeof finish; });
      const settings = host.service.dsh.status();
      expect(child.execFile.mock.lastCall?.[0]).toBe(exe);
      await expect(health()).resolves.toMatchObject({ ok: true, pid: host.info.pid });
      finish(null, "2.0.0");
      await expect(settings).resolves.toMatchObject({ active: { kind: "desktop", version: "2.0.0" } });
    } finally {
      await host.shutdown();
    }
  });

  it("finds the desktop app and resolves it without asking its version", () => {
    const env = installedDesktop();
    expect(findDesktopDsh(env)?.version).toBeNull();
    expect(resolveDsh(kv({}), env)).toMatchObject({ kind: "desktop", version: null });
    expect(dshUnavailable(kv({}), env)).toBeNull();
    expect(child.execFileSync).not.toHaveBeenCalled();
    expect(child.execFile).not.toHaveBeenCalled();
  });

  it("asks the desktop app's version asynchronously, once per build", async () => {
    const env = installedDesktop();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await probeDesktopDshVersion(env);
    expect(vi.getTimerCount()).toBe(0);
    expect(child.execFile).toHaveBeenCalledTimes(1);
    expect(child.execFileSync).not.toHaveBeenCalled();
    expect(findDesktopDsh(env)?.version).toBe("1.2.3");
    await probeDesktopDshVersion(env);
    expect(child.execFile).toHaveBeenCalledTimes(1);
  });

  it("shares a slow version query, lets settings return, and keeps the new build's result when the old one finishes late", async () => {
    const env = installedDesktop();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let finish!: (err: null, stdout: string) => void;
    child.execFile.mockImplementationOnce((...args) => { finish = args[3] as typeof finish; });
    const requests = Promise.all([probeDesktopDshVersion(env), probeDesktopDshVersion(env)]);
    expect(dshUnavailable(kv({}), env)).toBeNull();
    expect(child.execFile).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    await requests;
    expect(findDesktopDsh(env)?.version).toBeNull();

    utimesSync(join(env.AMO_STUDIO_DSH_DESKTOP, "DeepSeek Harness.exe"), 1000, 1000);
    await probeDesktopDshVersion(env);
    finish(null, "0.9.0");
    await probeDesktopDshVersion(env);
    expect(findDesktopDsh(env)?.version).toBe("1.2.3");
    expect(child.execFile).toHaveBeenCalledTimes(2);
  });

  it("keeps DSH available if launching the version command throws", async () => {
    const env = installedDesktop();
    child.execFile.mockImplementationOnce(() => { throw new Error("spawn failed"); });
    await probeDesktopDshVersion(env);
    expect(findDesktopDsh(env)?.version).toBeNull();
    expect(dshUnavailable(kv({}), env)).toBeNull();
  });

  it("checks a clone without running git", () => {
    const clone = join(root, "deepseek-harness");
    mkdirSync(join(clone, "apps", "cli", "lib"), { recursive: true });
    writeFileSync(join(clone, "apps", "cli", "package.json"), JSON.stringify({ version: "0.2.1" }));
    writeFileSync(join(clone, "apps", "cli", "lib", "bin.js"), "");
    const env = { AMO_STUDIO_DSH_DESKTOP: "", AMO_STUDIO_NODE: process.execPath };
    const store = kv({ [DSH_PATH_KEY]: clone, [DSH_SOURCE_KEY]: "clone" });

    expect(dshUnavailable(store, env)).toBeNull();
    expect(resolveDsh(store, env)).toMatchObject({ kind: "clone", command: process.execPath, version: "0.2.1" });
    expect(child.execFileSync).not.toHaveBeenCalled();
  });
});
