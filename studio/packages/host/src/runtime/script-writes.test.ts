import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordedFileEdits, type SessionItem } from "@amo-studio/protocol";
import { Store } from "../store/store.js";
import { observeWrites } from "./script-writes.js";

let store: Store;
let root: string, a: string, b: string;
let sequence = 0;
type Tool = Extract<SessionItem, { type: "tool" }>;

beforeEach(() => {
  root = mkdtempSync(join(process.cwd(), "script-write-test-"));
  store = new Store(":memory:");
  const ws = store.addWorkspace({ path: root, name: "shared" });
  const task = store.createTask({ title: "shared", workspaceId: ws.id });
  const main = { taskId: task.id, topicId: null, profileId: "p", workspaceId: ws.id, title: "", status: "idle", writer: "workbench", runtimeRef: null, kind: "main", parentId: null } as const;
  a = store.createSession({ ...main, runtime: "codex" }).id;
  b = store.createSession({ ...main, runtime: "claude" }).id;
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function start(sessionId: string, input: string, extra: Partial<Tool> = {}) {
  const item: Tool = { sessionId, id: "i" + ++sequence, seq: sequence, createdAt: new Date().toISOString(), type: "tool", name: "shell", kind: "command", input, summary: input, status: "running", ...extra };
  observeWrites(store, item);
  return item;
}

function finish(item: Tool, status: Tool["status"] = "completed") {
  return observeWrites(store, { ...item, status }) as Tool;
}

it("isolates simultaneous sessions, keeps existing dirty content as baseline and persists the result", () => {
  writeFileSync(join(root, "a.cs"), "unchanged\ndirty\n");
  const one = start(a, "Path('a.cs').write_text(text)");
  const two = start(b, "Set-Content -Path 'b.cs' -Value other");
  writeFileSync(join(root, "b.cs"), "other\n");
  writeFileSync(join(root, "a.cs"), "unchanged\nmine\n");
  writeFileSync(join(root, "user.cs"), "manual\n");
  const done = finish(one);
  expect(recordedFileEdits(done)).toMatchObject([{ path: "a.cs", change: "update", added: 1, removed: 1, diff: expect.stringContaining("-dirty\n+mine") }]);
  expect(recordedFileEdits(finish(two))).toMatchObject([{ path: "b.cs", change: "add", added: 1 }]);
  store.appendItem(done);
  writeFileSync(join(root, "a.cs"), "newer");
  expect(store.listEditItems(a, false)[0]).toMatchObject({ files: done.files });
  expect(store.listEditItems(b, false)).toHaveLength(0);
});

it("captures pathlib batch edits before the loop writes and ignores unchanged entries", () => {
  writeFileSync(join(root, "a.cs"), "before\n");
  writeFileSync(join(root, "b.cs"), "same\n");
  const item = start(a, "pending={}\ndef stage(p, data):\n pending[p]=data\nstage(Path('a.cs'), text)\npending[Path('b.cs')]=other\nfor path, text in pending.items():\n path.write_text(text)");
  writeFileSync(join(root, "a.cs"), "after\n");
  const done = finish(item);
  expect(done.scriptWrites).toEqual([{ path: "a.cs", result: "changed" }, { path: "b.cs", result: "unchanged" }]);
  expect(recordedFileEdits(done)).toMatchObject([{ path: "a.cs", added: 1, removed: 1, diff: expect.stringContaining("-before\n+after") }]);
});

it("does not assign overlapping writes to either session, then releases both paths", () => {
  const one = start(a, "writeFileSync('a.cs', text)");
  const two = start(b, "Set-Content ./a.cs text");
  writeFileSync(join(root, "a.cs"), "ambiguous");
  for (const tool of [two, one]) {
    const done = finish(tool);
    expect(done.scriptWrites).toEqual([{ path: "a.cs", result: "conflict" }]);
    expect(recordedFileEdits(done)).toEqual([]);
  }
  const later = start(a, "Remove-Item -LiteralPath 'a.cs'");
  unlinkSync(join(root, "a.cs"));
  expect(recordedFileEdits(finish(later))).toMatchObject([{ path: "a.cs", change: "delete", removed: 1 }]);
});

it("respects native edit ownership, partial failures, subdirectories and command progress", () => {
  mkdirSync(join(root, "src"));
  const one = start(a, "writeFileSync('a.cs', text); writeFileSync('b.cs', text)", { cwd: join(root, "src") });
  const edit = start(b, "native", { name: "edit", kind: "edit", files: [{ path: "src/a.cs", change: "add", added: 1, removed: 0, diff: "+ok" }] });
  writeFileSync(join(root, "src/a.cs"), "ok");
  writeFileSync(join(root, "src/b.cs"), "saved");
  observeWrites(store, { ...one, progress: "progress" });
  expect(recordedFileEdits(finish(edit))).toEqual(edit.files);
  expect(recordedFileEdits(finish(one, "failed"))).toMatchObject([{ path: "src/b.cs", added: 1 }]);
});

it("keeps unknown snapshots separate from empty files and skips unchanged bytes", () => {
  mkdirSync(join(root, "dir"));
  symlinkSync(join(root, "dir"), join(root, "link"), "junction");
  const tool = start(a, "Set-Content link/a.cs val; Set-Content secrets.json val; Set-Content large.txt val; Set-Content empty.txt val; Set-Content skipped.txt val");
  writeFileSync(join(root, "dir/a.cs"), "linked");
  writeFileSync(join(root, "secrets.json"), "private");
  writeFileSync(join(root, "large.txt"), Buffer.alloc(2_200_000));
  writeFileSync(join(root, "empty.txt"), "");
  const done = finish(tool);
  expect(recordedFileEdits(done)).toMatchObject([{ path: "empty.txt", change: "add" }]);
  expect(done.scriptWrites?.map(t => t.result)).toEqual(["unavailable", "unavailable", "unavailable", "changed", "unchanged"]);
});

it("records a saved Unity prefab using the Unity project path and no live Git diff", () => {
  mkdirSync(join(root, "Game/Assets"), { recursive: true });
  const file = join(root, "Game/Assets/Panel.prefab");
  writeFileSync(file, "name: Panel\nwidth: 100\n");
  const one = start(a, 'var path="Assets/Panel.prefab"; PrefabUtility.SaveAsPrefabAsset(root,path,out bool saved);\nunity command --project-path "Game" eval --code $src');
  writeFileSync(file, "name: Panel\nwidth: 120\n");
  expect(recordedFileEdits(finish(one))).toMatchObject([{ path: "Game/Assets/Panel.prefab", added: 1, removed: 1, diff: expect.stringContaining("-width: 100\n+width: 120") }]);
});

it("starts the baseline after approval and does not capture the waiting time", () => {
  const raw = { runtime: "codex", method: "item/started", itemId: "call1" } as const;
  const item = start(a, "Set-Content 'wait.txt' x", { raw });
  const approval = { type: "approval", kind: "command", approvalId: "approve", id: "decision", seq: 2, sessionId: a, summary: "", createdAt: "", raw } as const;
  observeWrites(store, { ...approval, state: "pending" });
  const other = start(b, "echo other > wait.txt");
  writeFileSync(join(root, "wait.txt"), "other");
  expect(recordedFileEdits(finish(other))).toMatchObject([{ change: "add" }]);
  observeWrites(store, { ...approval, state: "accepted" });
  writeFileSync(join(root, "wait.txt"), "x");
  expect(recordedFileEdits(finish(item))).toMatchObject([{ change: "update", diff: expect.stringContaining("-other") }]);
});

it("resolves a literal working directory, Python open and absolute destinations inside it", () => {
  mkdirSync(join(root, "src"));
  const item = start(a, "Set-Location src; python -c \"open('file.txt','w').write('ok')\"; Set-Content '" + join(root, "out.txt") + "' value", { cwd: root });
  writeFileSync(join(root, "src/file.txt"), "ok");
  writeFileSync(join(root, "out.txt"), "value");
  expect(recordedFileEdits(finish(item)).map(f => f.path)).toEqual(["src/file.txt", "out.txt"]);
});
