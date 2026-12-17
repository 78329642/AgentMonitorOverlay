import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHANGE_PURPOSE_INSTRUCTIONS, FILE_PURPOSE_INSTRUCTIONS, REVIEW_CHANGE_PURPOSE_INSTRUCTIONS, type ChangePurpose, type FileDiff, type FilePurpose, type FsExistsResult, type ModelProfile, type StudioSettings, type Workspace } from "@amo-studio/protocol";
import { removeTempDir } from "@amo-studio/testkit";
import { CodexRuntime } from "../../runtime/codex/codex-runtime.js";
import { FakeServers } from "../../runtime/codex/fake-servers.test-support.js";
import { HostService } from "../../service.js";
import { Store } from "../../store/store.js";
import { startHostServer, type HostServer } from "../../http/server.js";
import { findByEnd, indexFiles, resolveMentioned } from "./service.js";

// Which files a conversation names exist (stage 12, S12-C).

const fetch = (url: string, init: RequestInit = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers as Record<string, string> | undefined) } });
const PROFILES: ModelProfile[] = [{ id: "p-ds", label: "DS", runtime: "codex", provider: "amo-ds", model: "ds-model" }];
const TOKEN = "test-host-token";

let root: string;
let store: Store;
let servers: FakeServers;
let service: HostService;
let http: HostServer;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "amo-studio-test-chatfiles-"));
  store = new Store(join(root, "studio.db"));
  servers = new FakeServers(PROFILES);
  service = new HostService(store, new CodexRuntime({ store, servers, profiles: PROFILES }), PROFILES);
  http = await startHostServer({ service, token: TOKEN, allowedOrigins: [] });
});

afterEach(async () => {
  await http.close();
  await servers.close();
  store.close();
  removeTempDir(root);
});

async function api<T>(method: string, p: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(`${http.url}${p}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: (await res.json()) as T };
}

describe("POST /api/fs/exists", () => {
  it("tells which of the paths exist, relative to the project or a working directory", async () => {
    const dir = join(root, "game");
    mkdirSync(join(dir, "src", "sub"), { recursive: true });
    writeFileSync(join(dir, "src", "a.ts"), "export {};\n");
    writeFileSync(join(dir, "src", "sub", "b.ts"), "\n");
    const ws = (await api<Workspace>("POST", "/api/workspaces", { path: dir })).data;
    const abs = join(ws.path, "src", "a.ts");
    const r = await api<FsExistsResult>("POST", "/api/fs/exists", { workspaceId: ws.id, paths: ["src/a.ts", "src\\a.ts", "src", "nope.ts", abs, `file:///${abs.replaceAll("\\", "/")}`, "\\\\server\\share\\x.ts"] });
    expect(r.status).toBe(200);
    expect(r.data.found["src/a.ts"]).toEqual({ path: abs, dir: false });
    expect(r.data.found["src\\a.ts"]).toEqual({ path: abs, dir: false });
    expect(r.data.found.src).toEqual({ path: join(ws.path, "src"), dir: true });
    expect(r.data.found["nope.ts"]).toBeNull();
    expect(r.data.found[abs]).toEqual({ path: abs, dir: false });
    expect(r.data.found[`file:///${abs.replaceAll("\\", "/")}`]?.path.toLowerCase()).toBe(abs.toLowerCase());
    expect(r.data.found["\\\\server\\share\\x.ts"]).toBeNull();

    const sub = await api<FsExistsResult>("POST", "/api/fs/exists", { workspaceId: ws.id, cwd: join(ws.path, "src", "sub"), paths: ["b.ts", "a.ts"] });
    expect(sub.data.found["b.ts"]).toEqual({ path: join(ws.path, "src", "sub", "b.ts"), dir: false });
    expect(sub.data.found["a.ts"]).toBeNull();
  });

  it("refuses bad requests; relative paths without a base are not found", async () => {
    expect((await api("POST", "/api/fs/exists", { paths: "a.ts" })).status).toBe(400);
    expect((await api("POST", "/api/fs/exists", { paths: Array.from({ length: 201 }, (_, i) => `${i}.ts`) })).status).toBe(400);
    const r = await api<FsExistsResult>("POST", "/api/fs/exists", { paths: ["a.ts"] });
    expect(r.data.found).toEqual({ "a.ts": null });
  });
});

describe("resolveMentioned", () => {
  const w = path.win32;
  it("resolves the ways a reply writes a path", () => {
    expect(resolveMentioned("src/a.ts", "C:\\p", w, true)).toBe("C:\\p\\src\\a.ts");
    expect(resolveMentioned("/src/a.ts", "C:\\p", w, true)).toBe("C:\\p\\src\\a.ts");
    expect(resolveMentioned("D:/x/y.cs", "C:\\p", w, true)).toBe("D:\\x\\y.cs");
    expect(resolveMentioned("file:///D:/x/y%20z.cs", null, w, true)).toBe("D:\\x\\y z.cs");
    expect(resolveMentioned("../q.md", "C:\\p\\a", w, true)).toBe("C:\\p\\q.md");
  });
  it("leaves out what is not a local file", () => {
    expect(resolveMentioned("https://example.com/a.ts", "C:\\p", w, true)).toBeNull();
    expect(resolveMentioned("\\\\srv\\share\\a.ts", "C:\\p", w, true)).toBeNull();
    expect(resolveMentioned("~/a.ts", "C:\\p", w, true)).toBeNull();
    expect(resolveMentioned("a.ts", null, w, true)).toBeNull();
    expect(resolveMentioned("file:///%E0", null, w, true)).toBeNull();
  });
});

describe("file purposes", () => {
  it("migrates a project's old entries on first lookup and keeps other projects in separate databases", () => {
    const alpha = store.addWorkspace({ path: join(root, "alpha"), name: "alpha" });
    const beta = store.addWorkspace({ path: join(root, "beta"), name: "beta" });
    const alphaDb = join(root, "file-purposes", alpha.id, "purpose.db");
    const betaDb = join(root, "file-purposes", beta.id, "purpose.db");
    const insert = store.db.prepare("INSERT INTO file_purposes (workspace_id, path, source, digest, purpose) VALUES (?, ?, ?, ?, ?)");
    const legacy = (id: string) => store.db.prepare("SELECT path FROM file_purposes WHERE workspace_id = ? ORDER BY path").all(id);
    insert.run(alpha.id, "main.ts", "file", "v1", "Alpha 入口");
    insert.run(alpha.id, "other.ts", "file", "v1", "Alpha 的另一份缓存");
    insert.run(beta.id, "main.ts", "file", "v1", "Beta 入口");

    expect(existsSync(alphaDb)).toBe(false);
    expect(store.filePurposes.get(alpha.id, "main.ts", "file", "v1")).toBe("Alpha 入口");
    expect(existsSync(alphaDb)).toBe(true);
    expect(existsSync(betaDb)).toBe(false);
    expect(legacy(alpha.id)).toEqual([]);
    expect(legacy(beta.id)).toEqual([{ path: "main.ts" }]);
    expect(store.filePurposes.get(alpha.id, "other.ts", "file", "v1")).toBe("Alpha 的另一份缓存");

    expect(store.filePurposes.get(beta.id, "main.ts", "file", "v1")).toBe("Beta 入口");
    expect(store.filePurposes.get(beta.id, "other.ts", "file", "v1")).toBeUndefined();
    expect(existsSync(betaDb)).toBe(true);
    store.filePurposes.put(beta.id, "main.ts", "file", "v2", "Beta 新版本");
    expect(store.filePurposes.get(alpha.id, "main.ts", "file", "v2")).toBeUndefined();
    expect(store.filePurposes.get(beta.id, "main.ts", "file", "v2")).toBe("Beta 新版本");
  });

  it("keeps the old cache available for retry if the project's new database cannot be opened", () => {
    const ws = store.addWorkspace({ path: join(root, "project"), name: "project" });
    store.db.prepare("INSERT INTO file_purposes (workspace_id, path, source, digest, purpose) VALUES (?, ?, ?, ?, ?)").run(ws.id, "main.ts", "file", "v1", "旧简介");
    const file = join(root, "file-purposes", ws.id, "purpose.db");
    mkdirSync(file, { recursive: true });
    expect(() => store.filePurposes.get(ws.id, "main.ts", "file", "v1")).toThrow();
    expect(store.db.prepare("SELECT purpose FROM file_purposes WHERE workspace_id = ?").get(ws.id)).toEqual({ purpose: "旧简介" });
    rmdirSync(file);
    expect(store.filePurposes.get(ws.id, "main.ts", "file", "v1")).toBe("旧简介");
    expect(store.db.prepare("SELECT purpose FROM file_purposes WHERE workspace_id = ?").get(ws.id)).toBeUndefined();
  });

  it("indexes a changed code file once across callers and refuses unrelated or outside files", async () => {
    const dir = join(root, "project");
    mkdirSync(dir);
    writeFileSync(join(dir, "app.ts"), "export const main = () => 42;\n");
    writeFileSync(join(dir, "binary.ts"), Buffer.from([0x7f, 0, 0xff]));
    writeFileSync(join(root, "outside.ts"), "export {};\n");
    const ws = (await api<Workspace>("POST", "/api/workspaces", { path: dir })).data;
    const { task } = await service.tasks.createTask({ title: "Test", workspaceId: ws.id });
    const session = store.createSession({ taskId: task.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: PROFILES[0]!.id, workspaceId: ws.id, title: "", status: "idle", writer: "workbench", runtimeRef: null });
    const addEdit = (file: FileDiff) => store.appendItem({ id: `edit-${file.path}`, sessionId: session.id, type: "tool", name: "edit", kind: "edit", status: "completed", summary: "", createdAt: new Date().toISOString(), files: [file] });
    const update = (path: string) => addEdit({ path, change: "update", added: 1, removed: 0 });
    const request = (itemId: string, path: string) => api<FilePurpose>("POST", `/api/sessions/${session.id}/file-purpose`, { itemId, path });
    const model = vi.spyOn(service.runtime, "explainFile").mockResolvedValue("文件定义应用启动入口。");
    const edit = update("app.ts");
    const outside = update("../outside.ts");
    const invalid = update("binary.ts");
    const deleted = addEdit({ path: "old.ts", change: "delete", added: 0, removed: 1, diff: "--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-export const old = true;" });

    expect((await request(edit.id, "unknown.ts")).status).toBe(404);
    expect((await request(outside.id, "../outside.ts")).status).toBe(400);
    expect((await request(invalid.id, "binary.ts")).status).toBe(400);
    expect(model).not.toHaveBeenCalled();

    const results = await Promise.all([request(edit.id, "app.ts"), request(edit.id, "app.ts")]);
    for (const result of results) expect(result).toMatchObject({ status: 200, data: { text: "文件定义应用启动入口。", source: "file", partial: false } });
    expect(model).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenLastCalledWith({ profileId: session.profileId, model: null }, expect.stringContaining("export const main"), FILE_PURPOSE_INSTRUCTIONS);
    const selected = { profileId: session.profileId, model: "summary-model" };
    expect((await api<StudioSettings>("PUT", "/api/settings", { filePurposeModel: selected })).data.filePurposeModel).toEqual(selected);
    expect((await api<StudioSettings>("GET", "/api/settings")).data.filePurposeModel).toEqual(selected);
    expect((await api("PUT", "/api/settings", { filePurposeModel: { profileId: "missing", model: null } })).status).toBe(400);
    expect((await request(edit.id, "app.ts")).data.cached).toBe(true);
    expect(model).toHaveBeenCalledTimes(1);
    // 删除 (2026-11-30) forgets this version's explanation; a review-like reply is refused and not cached.
    expect((await api("POST", `/api/sessions/${session.id}/file-purpose/delete`, { itemId: edit.id, path: "app.ts" })).data).toEqual({ ok: true });
    expect((await api("POST", `/api/sessions/${session.id}/file-purpose/delete`, { itemId: edit.id, path: "unknown.ts" })).status).toBe(404);
    model.mockResolvedValueOnce("你没有说明具体需求，我先过了一遍：\n\n1. 表头重名会直接抛异常\n2. 找不到工作表时报错不友好");
    expect((await request(edit.id, "app.ts")).status).toBe(409);
    model.mockResolvedValueOnce("很长".repeat(400));
    expect((await request(edit.id, "app.ts")).status).toBe(409);
    expect((await request(edit.id, "app.ts")).data).toMatchObject({ text: "文件定义应用启动入口。", cached: false });
    expect(model).toHaveBeenCalledTimes(4);
    expect(model).toHaveBeenLastCalledWith(selected, expect.stringMatching(/^任务：给下面这份文件写简介[\s\S]*"path":"app.ts"/), FILE_PURPOSE_INSTRUCTIONS);
    // The first sentence gives the file's place in the architecture, in plain words (2026-11-30).
    expect(FILE_PURPOSE_INSTRUCTIONS).toContain("在架构里的定位");
    // The request carries the system prompt's own text: one wording of the task, also where the system prompt is dropped.
    expect(model.mock.lastCall?.[1]).toContain(FILE_PURPOSE_INSTRUCTIONS);
    expect((await request(edit.id, "app.ts")).data.cached).toBe(true);
    expect((await request(deleted.id, "old.ts")).data).toMatchObject({ source: "deletion", partial: true, cached: false });
    expect(model).toHaveBeenLastCalledWith(selected, expect.stringContaining("export const old = true;"), FILE_PURPOSE_INSTRUCTIONS);
    expect((await api<StudioSettings>("PUT", "/api/settings", { filePurposeModel: null })).data.filePurposeModel).toBeNull();
  });

  it("explains a turn's change of a file from memory once asked, checking the edit record (这次改动做了什么)", async () => {
    const dir = join(root, "project");
    mkdirSync(dir);
    writeFileSync(join(dir, "app.ts"), "export const main = () => 43;\n");
    const ws = (await api<Workspace>("POST", "/api/workspaces", { path: dir })).data;
    const { task } = await service.tasks.createTask({ title: "Test", workspaceId: ws.id });
    const session = store.createSession({ taskId: task.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: PROFILES[0]!.id, workspaceId: ws.id, title: "", status: "idle", writer: "workbench", runtimeRef: null });
    const first = "@@ -1 +1 @@\n-export const main = () => 41;\n+export const main = () => 42;";
    const second = "@@ -1 +1 @@\n-export const main = () => 42;\n+export const main = () => 43;";
    const edit = (id: string, diff: string) => store.appendItem({ id, sessionId: session.id, type: "tool", name: "edit", kind: "edit", status: "completed", summary: "", createdAt: new Date().toISOString(), files: [{ path: "app.ts", change: "update", added: 1, removed: 1, diff }] });
    edit("edit-1", first);
    edit("edit-2", second);
    const joined = `${first}\n${second}`;
    const ask = (body: Record<string, unknown>) => api<ChangePurpose>("POST", `/api/sessions/${session.id}/change-purpose`, { itemId: "edit-2", path: "app.ts", diff: joined, ...body });
    const model = vi.spyOn(service.runtime, "explainFile").mockResolvedValue("把入口的返回值改成 43。\n- 入口函数：返回值从 41 改到 43");
    const saved = vi.spyOn(store.filePurposes, "put");

    expect((await ask({ itemId: "edit-x" })).status).toBe(404);
    expect((await ask({ diff: "@@ -1 +1 @@\n-a\n+b" })).status).toBe(400);
    expect((await ask({ diff: "  " })).status).toBe(400);
    expect(model).not.toHaveBeenCalled();

    const both = await Promise.all([ask({}), ask({})]);
    for (const r of both) expect(r).toMatchObject({ status: 200, data: { text: "把入口的返回值改成 43。\n- 入口函数：返回值从 41 改到 43", partial: false } });
    expect(model).toHaveBeenCalledTimes(1);
    const [, input, instructions] = model.mock.calls[0]!;
    expect(instructions).toBe(CHANGE_PURPOSE_INSTRUCTIONS);
    expect(input).toMatch(/^任务：给这一轮在下面这个文件里的改动写说明/);
    // The same text as the system prompt; a place edited twice in the turn is described as it ended.
    expect(input).toContain(CHANGE_PURPOSE_INSTRUCTIONS);
    expect(CHANGE_PURPOSE_INSTRUCTIONS).toContain("只说最后改成的样子");
    expect(input).toContain(JSON.stringify(joined));
    expect(input).toContain('"file":"export const main = () => 43;');
    expect((await ask({})).data.cached).toBe(true);
    expect(model).toHaveBeenCalledTimes(1);
    // Memory only: nothing goes into the project's file-purpose database.
    expect(saved).not.toHaveBeenCalled();

    model.mockResolvedValueOnce("```ts\nexport const main = () => 43;\n```");
    expect((await ask({ refresh: true })).status).toBe(409);
    model.mockResolvedValueOnce("新的说明。");
    expect((await ask({ refresh: true })).data).toMatchObject({ text: "新的说明。", cached: false });
    expect((await ask({})).data).toMatchObject({ text: "新的说明。", cached: true });

    // A file the turn made: said to be new, and its text is not sent a second time as `file` — also when the turn
    // edited it again, so that the latest record says update.
    writeFileSync(join(dir, "fresh.ts"), "export const fresh = 2;\n");
    const made = "export const fresh = 1;\n";
    const again = "@@ -1 +1 @@\n-export const fresh = 1;\n+export const fresh = 2;";
    const editFresh = (id: string, change: FileDiff["change"], diff: string) => store.appendItem({ id, sessionId: session.id, type: "tool", name: "edit", kind: "edit", status: "completed", summary: "", createdAt: new Date().toISOString(), files: [{ path: "fresh.ts", change, added: 1, removed: 0, diff }] });
    const askFresh = (itemId: string, diff: string) => api<ChangePurpose>("POST", `/api/sessions/${session.id}/change-purpose`, { itemId, path: "fresh.ts", diff });
    editFresh("make-1", "add", made);
    expect((await askFresh("make-1", made)).status).toBe(200);
    expect(model.mock.lastCall?.[1]).toContain("这个文件是这一轮新建的");
    expect(model.mock.lastCall?.[1]).not.toContain('"file":');
    editFresh("make-2", "update", again);
    expect((await askFresh("make-2", `${made.replace(/\n$/, "")}\n${again}`)).status).toBe(200);
    expect(model.mock.lastCall?.[1]).toContain("这个文件是这一轮新建的");
    expect(model.mock.lastCall?.[1]).not.toContain('"file":');
    // A later turn's edit alone is an ordinary change, with the file beside it.
    expect((await askFresh("make-2", again)).status).toBe(200);
    expect(model.mock.lastCall?.[1]).not.toContain("这个文件是这一轮新建的");
    expect(model.mock.lastCall?.[1]).toContain('"file":"export const fresh = 2;');
  });

  it("explains a file and the diff Git Review shows, sharing the conversation's cache (文件简介 / 改动说明 in Review)", async () => {
    const dir = join(root, "repo");
    mkdirSync(dir);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
    git("init", "-q");
    writeFileSync(join(dir, "app.ts"), "export const main = () => 41;\nexport const name = \"app\";\n");
    git("add", ".");
    git("commit", "-q", "-m", "one");
    const head = git("rev-parse", "HEAD");
    writeFileSync(join(dir, "app.ts"), "export const main = () => 42;\nexport const name = \"app\";\n");
    writeFileSync(join(dir, "fresh.ts"), "export const fresh = 1;\n");
    const ws = (await api<Workspace>("POST", "/api/workspaces", { path: dir })).data;
    const { task } = await service.tasks.createTask({ title: "Test", workspaceId: ws.id });
    const session = store.createSession({ taskId: task.id, topicId: null, parentId: null, kind: "main", runtime: "codex", profileId: PROFILES[0]!.id, workspaceId: ws.id, title: "", status: "idle", writer: "workbench", runtimeRef: null });
    const purpose = (body: Record<string, unknown>) => api<FilePurpose & { error?: string }>("POST", `/api/workspaces/${ws.id}/review/file-purpose`, { path: "app.ts", sessionId: session.id, ...body });
    const change = (body: Record<string, unknown>) => api<ChangePurpose & { error?: string }>("POST", `/api/workspaces/${ws.id}/review/change-purpose`, { path: "app.ts", range: "working", base: head, untracked: false, sessionId: session.id, ...body });
    const model = vi.spyOn(service.runtime, "explainFile").mockResolvedValue("应用入口。");

    // No model set for 文件简介 and no session that opened Review: the person is told where to choose one.
    const none = await purpose({ sessionId: null });
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.data)).toContain("先在 设置 → 模型与渠道 → 文件简介 选一个模型");
    expect((await change({ sessionId: "gone" })).status).toBe(400);
    expect((await purpose({ path: "../outside.ts" })).status).toBe(400);
    expect((await purpose({ path: "nope.ts" })).status).toBe(404);
    expect(model).not.toHaveBeenCalled();

    // 文件简介: the session's model; the conversation's ? then finds it in the same cache, and 重新生成 asks again.
    expect((await purpose({})).data).toMatchObject({ text: "应用入口。", source: "file", cached: false });
    expect(model).toHaveBeenLastCalledWith({ profileId: session.profileId, model: null }, expect.stringContaining("export const main = () => 42;"), FILE_PURPOSE_INSTRUCTIONS);
    const edit = store.appendItem({ id: "edit-app", sessionId: session.id, type: "tool", name: "edit", kind: "edit", status: "completed", summary: "", createdAt: new Date().toISOString(), files: [{ path: "app.ts", change: "update", added: 1, removed: 1 }] });
    expect((await api<FilePurpose>("POST", `/api/sessions/${session.id}/file-purpose`, { itemId: edit.id, path: "app.ts" })).data).toMatchObject({ text: "应用入口。", cached: true });
    expect((await purpose({})).data.cached).toBe(true);
    model.mockResolvedValueOnce("应用入口，第二版。");
    expect((await purpose({ refresh: true })).data).toMatchObject({ text: "应用入口，第二版。", cached: false });
    expect(model).toHaveBeenCalledTimes(2);

    // 改动说明: the diff read from git again, as unified text, with the file after it beside it; kept in memory.
    model.mockResolvedValue("入口返回值改成 42。");
    expect((await change({})).data).toMatchObject({ text: "入口返回值改成 42。", partial: false, cached: false });
    const [, input, instructions] = model.mock.lastCall!;
    expect(instructions).toBe(REVIEW_CHANGE_PURPOSE_INSTRUCTIONS);
    expect(REVIEW_CHANGE_PURPOSE_INSTRUCTIONS).not.toContain("这一轮");
    expect(input).toMatch(/^任务：给下面这个文件在这段 Git 改动里的改动写说明/);
    expect(input).toContain(JSON.stringify("@@ -1,2 +1,2 @@\n-export const main = () => 41;\n+export const main = () => 42;\n export const name = \"app\";"));
    expect(input).toContain('"file":"export const main = () => 42;');
    expect((await change({})).data.cached).toBe(true);
    expect(model).toHaveBeenCalledTimes(3);
    // Another change of the file is another diff: a new explanation.
    writeFileSync(join(dir, "app.ts"), "export const main = () => 43;\nexport const name = \"app\";\n");
    expect((await change({})).data.cached).toBe(false);
    expect(model).toHaveBeenCalledTimes(4);
    expect((await change({ refresh: true })).data.cached).toBe(false);

    // An untracked new file is said to be new, without its text a second time.
    expect((await change({ path: "fresh.ts", untracked: true })).status).toBe(200);
    expect(model.mock.lastCall?.[1]).toContain("这个文件是新建的");
    expect(model.mock.lastCall?.[1]).not.toContain('"file":');

    // A commit's file (历史): against its first parent, with no session that opened Review but 文件简介's model set.
    git("add", "app.ts");
    git("commit", "-q", "-m", "two");
    const sha = git("rev-parse", "HEAD");
    const selected = { profileId: session.profileId, model: "summary-model" };
    expect((await api<StudioSettings>("PUT", "/api/settings", { filePurposeModel: selected })).status).toBe(200);
    expect((await change({ commit: sha, base: head, range: undefined, sessionId: null })).status).toBe(200);
    expect(model).toHaveBeenLastCalledWith(selected, expect.stringContaining("+export const main = () => 43;"), REVIEW_CHANGE_PURPOSE_INSTRUCTIONS);
    expect((await change({ commit: "abc", base: head })).status).toBe(400);
    expect((await api<StudioSettings>("PUT", "/api/settings", { filePurposeModel: null })).status).toBe(200);
  });
});

describe("a path written from inside the project (S18)", () => {
  it("links the one file of a git project whose path ends with it", async () => {
    const dir = join(root, "game");
    const sim = join(dir, "Unity", "Assets", "Simulation");
    mkdirSync(join(sim, "System", "V2"), { recursive: true });
    mkdirSync(join(sim, "Custom"), { recursive: true });
    mkdirSync(join(dir, "Docs"), { recursive: true });
    writeFileSync(join(sim, "System", "V2", "Resolver.cs"), "class A {}\n");
    writeFileSync(join(sim, "Custom", "Cache.Parts.cs"), "class B {}\n");
    writeFileSync(join(sim, "README.md"), "a\n");
    writeFileSync(join(dir, "Docs", "README.md"), "b\n");
    writeFileSync(join(dir, ".gitignore"), "ignored.cs\n");
    writeFileSync(join(sim, "ignored.cs"), "\n");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["-c", "core.autocrlf=false", "add", "-A"], { cwd: dir });
    writeFileSync(join(sim, "Custom", "New.cs"), "\n"); // untracked, not ignored
    const ws = (await api<Workspace>("POST", "/api/workspaces", { path: dir })).data;
    const r = await api<FsExistsResult>("POST", "/api/fs/exists", {
      workspaceId: ws.id,
      paths: ["System/V2/Resolver.cs", "system\\v2\\resolver.cs", "Cache.Parts.cs", "./Custom/Cache.Parts.cs", "New.cs", "README.md", "ignored.cs", "V2/Nope.cs", "../Resolver.cs"],
    });
    const at = (...p: string[]) => ({ path: join(ws.path, ...p), dir: false });
    expect(r.data.found["System/V2/Resolver.cs"]).toEqual(at("Unity", "Assets", "Simulation", "System", "V2", "Resolver.cs"));
    expect(r.data.found["system\\v2\\resolver.cs"]).toEqual(at("Unity", "Assets", "Simulation", "System", "V2", "Resolver.cs"));
    expect(r.data.found["Cache.Parts.cs"]).toEqual(at("Unity", "Assets", "Simulation", "Custom", "Cache.Parts.cs"));
    expect(r.data.found["./Custom/Cache.Parts.cs"]).toEqual(at("Unity", "Assets", "Simulation", "Custom", "Cache.Parts.cs"));
    expect(r.data.found["New.cs"]).toEqual(at("Unity", "Assets", "Simulation", "Custom", "New.cs"));
    // Two READMEs: which one is meant is unknown, so neither.
    expect(r.data.found["README.md"]).toBeNull();
    expect(r.data.found["ignored.cs"]).toBeNull();
    expect(r.data.found["V2/Nope.cs"]).toBeNull();
    expect(r.data.found["../Resolver.cs"]).toBeNull();
  });

  it("matches whole folder names, not the end of one", () => {
    const files = ["src/OldResolver.cs", "src/a/Resolver.cs", "lib/x/b.ts"];
    const list = { files, lower: files.map((f) => f.toLowerCase()) };
    expect(findByEnd("Resolver.cs", list)).toBe("src/a/Resolver.cs");
    expect(findByEnd("a/resolver.cs", list)).toBe("src/a/Resolver.cs");
    expect(findByEnd("/x/b.ts", list)).toBe("lib/x/b.ts");
    expect(findByEnd("ib/x/b.ts", list)).toBeNull();
    expect(findByEnd("x/", list)).toBeNull();
    // The same through the name index.
    const indexed = indexFiles([...files, "src/b/Resolver.cs"]);
    expect(findByEnd("a/Resolver.cs", indexed)).toBe("src/a/Resolver.cs");
    expect(findByEnd("Resolver.cs", indexed)).toBeNull();
    expect(findByEnd("/x/b.ts", indexed)).toBe("lib/x/b.ts");
    expect(findByEnd("ib/x/b.ts", indexed)).toBeNull();
  });
});
