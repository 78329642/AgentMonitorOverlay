import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { todoDeviceList, TODO_SHARED_LIST } from "@amo-studio/protocol";
import { LocalTodos } from "./todo.js";

const device = { id: "local", name: "本机" };
const settings = { useTodo: true, keepDays: 30 };
const options = { device: () => device, settings: () => settings, changed: vi.fn() };
let home = "";
afterEach(() => { if (home) removeTempDir(home); });

describe("本机待办", () => {
  it("works offline, keeps links across restarts and expires completed entries", () => {
    home = mkdtempSync(join(tmpdir(), "amo-todo-local-"));
    const local = new LocalTodos(home, options);
    expect(local.view()).toMatchObject({ status: "local", items: [] });
    const entry = { op: "put", id: "t_1", list: todoDeviceList(device.id), text: "本机待办" } as const;
    local.change([entry]);
    local.link(entry.id, { taskId: "t1", taskTitle: "任务", boundAt: 101 });
    const copy = new LocalTodos(home, options);
    expect(copy.view().links[entry.id]?.taskId).toBe("t1");
    copy.change([{ ...entry, done: true }]);
    const later = new LocalTodos(home, { ...options, now: () => Date.now() + 31 * 86400000 });
    expect(later.change([{ ...entry, id: "t_2" }])).toMatchObject({ items: [{ id: "t_2" }], links: {} });
    expect(existsSync(join(home, "account.json"))).toBe(false);
    expect(() => later.change([{ ...entry, list: "device:other" }])).toThrow();
  });

  it("imports only the selected cached copy and its unsent edits once, leaving the original untouched", () => {
    home = mkdtempSync(join(tmpdir(), "amo-todo-import-"));
    const file = join(home, "todo-cache.json");
    const queue = [{ op: "put", id: "one", text: "尚未同步", list: TODO_SHARED_LIST }];
    const source = JSON.stringify({ accounts: { "old\\nA": { items: [], queue }, "old\\nB": { items: [], queue: [{ ...queue[0], id: "two" }] } } });
    writeFileSync(file, source);
    const local = new LocalTodos(home, options);
    expect(local.view().items).toEqual([]);
    const first = local.view().imports[0]!.id;
    expect(local.importCopy(first).items).toMatchObject([{ id: "one", text: "尚未同步" }]);
    expect(() => local.importCopy(first)).toThrow();
    expect(new LocalTodos(home, options).view().imports).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toBe(source);
  });
});
