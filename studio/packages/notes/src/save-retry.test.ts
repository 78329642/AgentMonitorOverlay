import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { NotesStore } from "./store.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const dirs: string[] = [];
function createStore() {
  const dir = mkdtempSync(join(tmpdir(), "amo-notes-retry-"));
  dirs.push(dir);
  return new NotesStore(dir);
}
const busy = (code: string) => Object.assign(new Error(code), { code });
afterEach(() => {
  vi.mocked(rename).mockReset();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("yields during a short lock and applies consecutive edits in order", async () => {
  const store = createStore();
  vi.mocked(rename).mockRejectedValueOnce(busy("EBUSY")).mockRejectedValueOnce(busy("EPERM"));
  const first = store.savePage("1", { text: "初稿" });
  const second = store.savePage("1", { text: "改稿" });
  const third = store.update({ activePage: 1 });
  const fourth = store.savePage("2", { text: "另一页" });
  expect(store.pendingWrites).toBeDefined();
  expect((await first).pages[0]!.text).toBe("初稿");
  await Promise.all([second, third, fourth]);
  const saved = new NotesStore(store.home).scratchpad();
  expect(saved.activePage).toBe(1);
  expect(saved.pages.map(p => p.text)).toEqual(["改稿", "另一页", ""]);
  expect(rename).toHaveBeenCalledTimes(6);
  expect(readdirSync(store.folder)).toEqual(["pages.json"]);
});

it("keeps the last successful file after a persistent lock and allows the next save", async () => {
  const store = createStore();
  await store.savePage("1", { text: "已保存" });
  vi.mocked(rename).mockClear().mockRejectedValue(busy("EACCES"));
  await expect(store.savePage("1", { text: "未写入" })).rejects.toMatchObject({ code: "EACCES" });
  expect(rename).toHaveBeenCalledTimes(6);
  expect(store.scratchpad().pages[0]!.text).toBe("已保存");
  expect(readdirSync(store.folder)).toEqual(["pages.json"]);
  vi.mocked(rename).mockReset();
  await store.savePage("1", { text: "恢复" });
  expect(store.scratchpad().pages[0]!.text).toBe("恢复");
});

it("does not retry unrelated filesystem errors", async () => {
  const store = createStore();
  vi.mocked(rename).mockRejectedValueOnce(busy("ENOSPC"));
  await expect(store.update({ activePage: 1 })).rejects.toMatchObject({ code: "ENOSPC" });
  expect(rename).toHaveBeenCalledTimes(1);
  expect(readdirSync(store.folder)).toEqual([]);
});
