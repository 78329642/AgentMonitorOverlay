// Windows smoke: real Electron Node, native codex app-server and isolated local model.
// Exercise the production candidate, reservation, database and process transfer twice.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startMockModel, MOCK_MODEL_CATALOG, removeTempDir } from "@amo-studio/testkit";
import { createStage } from "./restart-files.mjs";
import { prepareRuntime, retireWhenIdle } from "./runtime-handover.mjs";

const studio = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const build = process.env.AMO_E2E_BUILD_DIR ?? studio;
const electron = join(studio, "node_modules/electron/dist/electron.exe");
const { restartSignature, businessBuild } = await import(pathToFileURL(join(build, "packages/host/dist/restart-signature.js")).href);
const builds = join(studio, "build");
mkdirSync(builds, { recursive: true });
const root = mkdtempSync(join(builds, "relay-smoke-"));
const data = join(root, "data");
const home = join(root, "codex-home");
const path = join(root, "workspace");
const log = join(data, "host.log");
const mock = await startMockModel();
const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", AMO_STUDIO_VERSION: "dev", AMO_STUDIO_TEST: "1", AMO_STUDIO_DATA_DIR: data,
  AMO_STUDIO_PORT: "0", AMO_STUDIO_TEST_PROVIDER_URL: mock.baseUrl, AMO_STUDIO_TEST_CATALOG: MOCK_MODEL_CATALOG,
  AMO_STUDIO_TEST_CODEX_HOME: home, AMO_HOME: join(root, "amo-home"), AMO_LOCAL_HOME: join(root, "amo-local"), GIT_CEILING_DIRECTORIES: root };
const read = (name) => JSON.parse(readFileSync(join(data, name), "utf8"));
const info = () => read("host.json");
const provider = () => read("codex/codex-servers.json")["codex-mock"].pid;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(label, predicate, ms = 20000) {
  const deadline = Date.now() + ms;
  do {
    const result = await predicate();
    if (result) return result;
    await delay(80);
  } while (Date.now() < deadline);
  throw new Error("Timeout: " + label);
}
async function send(route, body, key = "host-token") {
  const token = readFileSync(join(data, key), "utf8").trim();
  return fetch(info().url + "/api/" + route, {
    method: body ? "POST" : "GET", headers: { authorization: "Bearer " + token, "content-type": "application/json", connection: "close" },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30000),
  });
}
async function api(route, body) {
  const res = await send(route, body);
  const result = await res.json();
  assert.ok(res.ok, route + ": " + result.error?.message);
  return result;
}

const packages = ["host", "protocol", "locate", "reviewer", "updates", "traymenu"];
function compileFixture(dest) {
  for (const name of packages) {
    const dir = "packages/" + name;
    cpSync(join(build, dir, "dist"), join(dest, dir, "dist"), { recursive: true, filter: (file) => !file.endsWith(".map") });
    copyFileSync(join(studio, dir, "package.json"), join(dest, dir, "package.json"));
  }
}

let candidate;
let relayPid;
let serverPid;
async function prepare() {
  const before = info();
  const stage = createStage(root);
  compileFixture(stage);
  // Change a resident module so the fingerprints really differ across the install.
  const suffix = "\n// smoke generation " + basename(stage) + "\n";
  const mod = "packages/host/dist/host-process.js";
  const code = readFileSync(join(stage, mod), "utf8") + suffix;
  writeFileSync(join(stage, mod), code);
  const signature = restartSignature(stage);
  assert.notEqual(signature, before.restartSignature);
  const business = businessBuild(join(stage, "packages/host/dist")).signature;
  candidate = await prepareRuntime({ root, stage, electron, env, port: before.port, signature, business });
  assert.equal(candidate.relay, before.relay);
  return async (gap) => {
    const request = { expectedPid: before.pid, expectedRuntimePid: before.runtimePid, successorPid: candidate.pid, relay: candidate.relay };
    assert.equal((await send("shutdown", request, "mcp-token")).status, 401);
    assert.equal((await send("shutdown", { ...request, successorPid: process.pid })).status, 409);
    assert.equal((await send("shutdown", { expectedPid: before.pid })).status, 409);
    const deadline = Date.now() + 12000;
    await retireWhenIdle({
      probe: () => api("health"), progress() {}, delayMs: 150,
      check() { candidate.check(); assert.ok(Date.now() < deadline, "live handover did not become available"); },
      shutdown() { throw new Error("waited for idle instead of handing over"); },
      async transfer() {
        const response = await send("shutdown", request);
        if (response.status === 409) return false;
        const receipt = await response.json();
        assert.equal(receipt.kept, true, JSON.stringify(receipt));
        return true;
      },
    });
    await until("old Runtime exits", () => !alive(before.runtimePid));
    assert.ok(!existsSync(join(data, "host.lock")));
    await delay(gap);
    assert.ok(alive(relayPid) && alive(serverPid));
    await candidate.verifyFinal();
    writeFileSync(join(root, mod), code);
    await candidate.activate();
    const after = info();
    assert.equal(after.runtimePid, candidate.pid);
    assert.notEqual(after.pid, before.pid);
    assert.equal(after.url, before.url);
    assert.equal(after.restartSignature, signature);
    assert.equal(after.relayPid, relayPid);
    assert.equal(provider(), serverPid);
    console.log("Runtime", before.runtimePid, "->", after.runtimePid, "relay", relayPid, "Codex", serverPid, "offline ms >=", gap);
    candidate.dispose();
    candidate = undefined;
  };
}

try {
  for (const dir of [data, home, path, join(root, "scripts")]) mkdirSync(dir, { recursive: true });
  compileFixture(root);
  copyFileSync(join(studio, "scripts/standby-runtime.mjs"), join(root, "scripts/standby-runtime.mjs"));
  writeFileSync(join(data, "restart.lock"), JSON.stringify({ pid: process.pid }));
  writeFileSync(join(home, "config.toml"), "[features]\nplugins = false\n");
  const fd = openSync(log, "a");
  const first = spawn(electron, [join(root, "packages/host/dist/bin.js")], { cwd: root, env, stdio: ["ignore", fd, fd], windowsHide: true });
  closeSync(fd);
  await until("startup", () => { assert.equal(first.exitCode, null); return existsSync(join(data, "host.json")); });
  relayPid = info().relayPid;
  assert.ok(relayPid && relayPid !== first.pid);
  const ws = await api("workspaces", { path });
  const topic = await api("topics", { title: "relay-test" });
  const start = async (title, text) => (await api("tasks", { title, workspaceId: ws.id, topicId: topic.id, firstSession: { profileId: "codex-mock", text } })).session.id;
  const items = (id) => api("sessions/" + id + "/items");
  const pending = (id) => until("approval", async () => (await items(id)).find(i => i.type === "approval" && i.state === "pending"));
  const approve = (id, receipt) => api("approvals/" + receipt.approvalId, { sessionId: id, decision: "accept" });
  const cmd = await start("shell", '[[shell: cmd /c "echo once>>once.txt & ping -n 8 127.0.0.1 >nul & echo relay-ok"]]');
  const approval = await pending(cmd);
  serverPid = provider();
  const writing = await start("mcp", '[[mcp: canvas_group_create {"title":"relay-group"}]]');
  const tool = await pending(writing);
  const swap = await prepare();
  const stream = await start("stream", "[[slow]]");
  await until("stream opened", async () => (await items(stream)).some(i => i.type === "agent" && i.streaming));
  await swap(7400);
  const rows = await items(stream);
  assert.deepEqual(rows.filter(i => i.type === "agent").map(i => i.markdown), ["slow ".repeat(40).trim()]);
  assert.deepEqual(rows.filter(i => i.type === "turn").map(i => i.state), ["completed"]);
  assert.deepEqual(await pending(cmd), approval);
  assert.deepEqual(await pending(writing), tool);
  console.log("Recovered all 199 characters, one turn, original command and MCP approvals.");
  const again = await prepare();
  await approve(writing, tool);
  const groups = async () => (await api("topics/" + topic.id + "/canvas")).groups.filter(g => g.title === "relay-group").length;
  await until("MCP write", async () => await groups() === 1);
  await approve(cmd, approval);
  const marker = join(path, "once.txt");
  await until("command started", () => existsSync(marker));
  await again(1200);
  await until("command complete", async () => (await items(cmd)).some(i => i.type === "agent" && i.markdown === "MOCK-DONE"));
  assert.equal(readFileSync(marker, "utf8").trim(), "once");
  assert.equal(await groups(), 1);
  const result = await items(cmd);
  assert.deepEqual(result.filter(i => i.type === "approval").map(i => i.state), ["accepted"]);
  assert.deepEqual(result.filter(i => i.type === "tool").map(i => i.status), ["completed"]);
  assert.equal((await send("approvals/" + approval.approvalId, { sessionId: cmd, decision: "accept" })).status, 409);
  await api("sessions/" + cmd + "/messages", { text: "[[mcp: amo_whoami]]" });
  await until("MCP after restart", async () => (await items(cmd)).some(i => i.type === "agent" && i.markdown.startsWith("MOCK-MCP:")));
  console.log("One command, one MCP write, duplicate approval rejected, follow-up MCP succeeded.");
} catch (err) {
  if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-1600));
  throw err;
} finally {
  candidate?.dispose();
  if (existsSync(join(data, "host.json"))) {
    await api("shutdown", { expectedPid: info().pid, interrupt: true }).catch(() => {});
    await until("cleanup", () => !existsSync(join(data, "host.lock"))).catch(() => {});
  }
  await mock.close();
  if (relayPid && alive(relayPid)) await until("daemon exit", () => !alive(relayPid), 3000).catch(() => {});
  if (!existsSync(join(data, "host.lock")) && (!relayPid || !alive(relayPid)) && dirname(root) === builds && /^relay-smoke-\w{6}$/.test(basename(root))) removeTempDir(root);
  else console.error("Inspect isolated test data:", root);
}
