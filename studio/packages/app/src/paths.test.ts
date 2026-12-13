import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { acceptDataDir, readPortableConfig, resolveDataDir, writePortableConfig } from "./paths.js";

let root: string | undefined;
afterEach(() => {
  if (root) removeTempDir(root);
  root = undefined;
});
const portable = () => (root = mkdtempSync(join(tmpdir(), "amo-studio-test-paths-")));

describe("resolveDataDir", () => {
  it("uses studio/.data in development and the env var when set", () => {
    expect(resolveDataDir({ env: {}, portableDir: null, studioRoot: "D:\\studio" })).toEqual({ dataDir: join("D:\\studio", ".data"), source: "dev", configPath: null, firstRun: false });
    expect(resolveDataDir({ env: { AMO_STUDIO_DATA_DIR: "D:\\elsewhere" }, portableDir: null, studioRoot: "D:\\studio" })).toMatchObject({ dataDir: "D:\\elsewhere", source: "env", firstRun: false });
  });

  it("in the portable build, defaults to data/ next to the exe and asks on first run", () => {
    const dir = portable();
    expect(resolveDataDir({ env: {}, portableDir: dir, studioRoot: "x" })).toEqual({ dataDir: join(dir, "data"), source: "portable-default", configPath: join(dir, "amo-studio.json"), firstRun: true });
  });

  it("reuses existing data without moving the old installation or opening a login", () => {
    const home = portable(), data = join(home, "existing");
    mkdirSync(data);
    const env = { AMO_HOME: home, AMO_LOCAL_HOME: home };
    const input = { env, portableDir: join(home, "zip"), studioRoot: "unused", standalone: true };
    const old = join(home, "platform.json");
    const original = JSON.stringify({ studioDataDir: data, root: "do-not-use" });
    writeFileSync(old, original);
    writeFileSync(join(home, "account.json"), "must not be opened");
    expect(resolveDataDir(input)).toMatchObject({ source: "previous", dataDir: data, firstRun: false });
    expect(readFileSync(old, "utf8")).toBe(original);
    expect(existsSync(join(home, "studio.json"))).toBe(false);
    writePortableConfig(join(home, "studio.json"), { dataDir: join(home, "my-choice") });
    expect(resolveDataDir(input).dataDir).toBe(join(home, "my-choice"));
    expect(resolveDataDir({ ...input, env: { ...env, AMO_STUDIO_DATA_DIR: data } }).source).toBe("env");
  });

  it("keeps new data outside the executable folder even when no old installation exists", () => {
    const home = portable();
    const input = { env: { AMO_HOME: home, AMO_LOCAL_HOME: home }, portableDir: join(home, "app"), studioRoot: "x", standalone: true };
    expect(resolveDataDir(input)).toEqual({ source: "standalone", configPath: join(home, "studio.json"), dataDir: join(home, "StudioData"), firstRun: true });
  });

  it("uses the saved choice, relative paths against the exe's folder", () => {
    const dir = portable();
    writePortableConfig(join(dir, "amo-studio.json"), { dataDir: "my-data" });
    expect(resolveDataDir({ env: {}, portableDir: dir, studioRoot: "x" })).toMatchObject({ dataDir: join(dir, "my-data"), source: "config", firstRun: false });
    writePortableConfig(join(dir, "amo-studio.json"), { dataDir: "D:\\AMO\\data" });
    expect(resolveDataDir({ env: {}, portableDir: dir, studioRoot: "x" }).dataDir).toBe("D:\\AMO\\data");
  });

  it("treats a broken config as no choice", () => {
    const dir = portable();
    writeFileSync(join(dir, "amo-studio.json"), "{ nope");
    expect(readPortableConfig(join(dir, "amo-studio.json"))).toBeNull();
    expect(resolveDataDir({ env: {}, portableDir: dir, studioRoot: "x" }).firstRun).toBe(true);
    writeFileSync(join(dir, "amo-studio.json"), "\uFEFF{\"dataDir\":\"d\"}");
    expect(readPortableConfig(join(dir, "amo-studio.json"))).toEqual({ dataDir: "d" });
  });
});

describe("acceptDataDir", () => {
  it("creates the dir and saves it relative when it is inside the portable folder", () => {
    const dir = portable();
    expect(acceptDataDir(" my-data ", dir)).toEqual({ dataDir: join(dir, "my-data"), saved: "my-data" });
    expect(existsSync(join(dir, "my-data"))).toBe(true);
    const outside = `${dir}-outside`;
    try {
      expect(acceptDataDir(outside, dir)).toEqual({ dataDir: outside, saved: outside });
    } finally {
      removeTempDir(outside);
    }
  });
});
