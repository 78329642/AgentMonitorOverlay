import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { Store } from "../store/store.js";
import { RuntimeBase } from "./runtime.js";
import { MAX_TOUCHED, parseStatus, sortOut, TouchWatcher } from "./touched.js";

// 命令改的文件: a command's changes in a real (temporary) folder, as fs.watch and git report them.

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=AMO Test", "-c", "user.email=amo@test.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true });

/** The watcher is set up before the command writes (fs.watch reports what comes after it). */
const settle = () => new Promise((done) => setTimeout(done, 100));

let root: string;

describe("the files a command changed", { timeout: 30_000 }, () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "amo-studio-test-touched-"));
  });
  afterAll(() => removeTempDir(root));

  it("in a repository: added, changed and deleted files, ignored ones and node_modules left out", async () => {
    const repo = join(root, "repo");
    mkdirSync(join(repo, "src"), { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, ".gitignore"), "out/\n");
    writeFileSync(join(repo, "src", "app.ts"), "a\n");
    writeFileSync(join(repo, "gone.txt"), "bye\n");
    writeFileSync(join(repo, "same.txt"), "same\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");

    const touches = new TouchWatcher(100);
    touches.start("i1", repo, "session");
    await settle();
    writeFileSync(join(repo, "src", "app.ts"), "b\n");
    rmSync(join(repo, "gone.txt"));
    mkdirSync(join(repo, "out"));
    writeFileSync(join(repo, "out", "build.js"), "x\n");
    mkdirSync(join(repo, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "pkg", "index.js"), "x\n");
    writeFileSync(join(repo, "新文件.md"), "new\n");
    // Made and deleted again (a script run once): git never had it.
    writeFileSync(join(repo, "tmp-check.mjs"), "x\n");
    rmSync(join(repo, "tmp-check.mjs"));
    rmSync(join(repo, "out", "build.js"));
    // Written back as it was: git shows no change, so neither does the list.
    writeFileSync(join(repo, "same.txt"), "same\n");
    const { files, more } = await touches.finish("i1");
    expect(files).toEqual([
      { path: "gone.txt", change: "delete" },
      { path: "src/app.ts", change: "update" },
      { path: "新文件.md", change: "add" },
      { path: "tmp-check.mjs", change: "delete", gone: true },
    ]);
    expect(more).toBe(0);
    expect(touches.watching).toBe(0);
  });

  it("in a subfolder of a repository: paths are relative to the project", async () => {
    const repo = join(root, "outer");
    mkdirSync(join(repo, "project"), { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "project", "a.txt"), "a\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");
    const touches = new TouchWatcher(100);
    touches.start("i1", join(repo, "project"), "session");
    await settle();
    writeFileSync(join(repo, "project", "a.txt"), "changed\n");
    expect((await touches.finish("i1")).files).toEqual([{ path: "a.txt", change: "update" }]);
  });

  it("outside a repository: the files still there, the deleted ones as gone, .git and node_modules left out", async () => {
    const folder = join(root, "plain");
    mkdirSync(folder);
    writeFileSync(join(folder, "keep.txt"), "a\n");
    writeFileSync(join(folder, "gone.txt"), "a\n");
    const touches = new TouchWatcher(100);
    touches.start("i1", folder, "session");
    await settle();
    writeFileSync(join(folder, "keep.txt"), "b\n");
    rmSync(join(folder, "gone.txt"));
    mkdirSync(join(folder, "node_modules"));
    writeFileSync(join(folder, "node_modules", "x.js"), "x\n");
    expect((await touches.finish("i1")).files).toEqual([
      { path: "keep.txt", change: "update" },
      { path: "gone.txt", change: "delete", gone: true },
    ]);
  });

  it("lists at most MAX_TOUCHED files and counts the rest", async () => {
    const repo = join(root, "many");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    const touches = new TouchWatcher(200);
    touches.start("i1", repo, "session");
    await settle();
    for (let i = 0; i < MAX_TOUCHED + 30; i++) writeFileSync(join(repo, `f${String(i).padStart(3, "0")}.txt`), "x\n");
    const { files, more } = await touches.finish("i1");
    expect(files).toHaveLength(MAX_TOUCHED);
    expect(files[0]).toEqual({ path: "f000.txt", change: "add" });
    expect(more).toBe(30);
  });

  it("when names were dropped: the project's files changed since the command started are added", async () => {
    const repo = join(root, "lost");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "before.txt"), "changed before the command\n");
    await new Promise((done) => setTimeout(done, 200));
    const since = Date.now();
    writeFileSync(join(repo, "seen.txt"), "x\n");
    writeFileSync(join(repo, "unseen.txt"), "x\n");
    expect((await sortOut(repo, ["seen.txt"])).files.map((f) => f.path)).toEqual(["seen.txt"]);
    expect((await sortOut(repo, ["seen.txt"], since)).files.map((f) => f.path)).toEqual(["seen.txt", "unseen.txt"]);
  });

  it("does not attribute another conversation's commands or edits to a running command", async () => {
    const folder = join(root, "concurrent");
    mkdirSync(folder);
    const store = new Store(":memory:");
    class Harness extends RuntimeBase {
      constructor() { super(store, "codex"); }
      core() { return this.makeCore(); }
    }
    try {
      const core = new Harness().core();
      const workspace = store.addWorkspace({ name: "shared", path: folder });
      const task = store.createTask({ title: "shared", workspaceId: workspace.id });
      const session = () => store.createSession({ taskId: task.id, workspaceId: workspace.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: "p", writer: "workbench", status: "running", runtimeRef: null, title: "" }).id;
      const first = session(), second = session();
      const start = (id: string, input: string) => core.appendItem(id, { type: "tool", name: "shell", kind: "command", summary: input, status: "running" }).id;
      const finish = (id: string) => core.updateItem(id, item => item.type === "tool" ? { ...item, status: "completed" } : item);
      const background = start(first, "build");
      await settle();
      writeFileSync(join(folder, "own.txt"), "first");
      writeFileSync(join(folder, "patch.txt"), "second");
      await settle();
      core.appendItem(second, { type: "tool", name: "edit", kind: "edit", summary: "edit", status: "completed", files: [{ path: join(folder, "patch.txt"), change: "add", added: 1, removed: 0 }] });
      const concurrent = start(second, "Set-Content -Path 'script.txt' -Value second");
      writeFileSync(join(folder, "script.txt"), "second");
      writeFileSync(join(folder, "ambiguous.txt"), "unknown");
      finish(concurrent);
      finish(background);
      await vi.waitFor(() => expect(store.getItem(background)).toMatchObject({ touched: [{ path: "own.txt" }] }));
      expect(store.getItem(concurrent)).toMatchObject({ files: [{ path: "script.txt" }] });
      expect(store.getItem(concurrent)).not.toHaveProperty("touched");
    } finally { store.close(); }
  });

  it("two commands in the same session still share the change", async () => {
    const folder = join(root, "shared");
    mkdirSync(folder);
    const touches = new TouchWatcher(100);
    touches.start("i1", folder, "session");
    touches.start("i2", folder, "session");
    await settle();
    writeFileSync(join(folder, "a.txt"), "a\n");
    const [one, two] = await Promise.all([touches.finish("i1"), touches.finish("i2")]);
    expect(one.files).toEqual([{ path: "a.txt", change: "update" }]);
    expect(two.files).toEqual(one.files);
    // A command that was never watched (a folder that is gone, a Host restarted meanwhile) has nothing.
    expect(await touches.finish("i3")).toEqual({ files: [], more: 0 });
  });
});

describe("parseStatus", () => {
  it("reads changes, renames and the folder's prefix", () => {
    const out = [" M app/src/a.ts", "?? app/new.ts", " D app/gone.ts", "R  app/b.ts", "app/old-b.ts", "M  other/x.ts", "A  app/staged.ts", ""].join("\0");
    expect(parseStatus(out, "app/")).toEqual([
      { path: "src/a.ts", change: "update" },
      { path: "new.ts", change: "add" },
      { path: "gone.ts", change: "delete" },
      { path: "b.ts", change: "update" },
      { path: "staged.ts", change: "add" },
    ]);
  });
});
