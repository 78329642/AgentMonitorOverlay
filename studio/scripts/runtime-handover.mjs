import { spawn } from "node:child_process";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

function receipt(child, expected, timeoutMs) {
  return new Promise((resolve, reject) => {
    const finish = (error, result) => {
      clearTimeout(timer);
      child.off("exit", exit);
      child.off("error", fail);
      child.off("message", receive);
      if (error) reject(error);
      else resolve(result);
    };
    const receive = (msg) => {
      if (msg.type === expected) finish(null, msg);
      else if (typeof msg.message === "string") finish(new Error(msg.message));
    };
    const exit = () => finish(new Error("候选执行服务提前退出，请检查 host.log。"));
    const fail = (error) => finish(error);
    const timer = setTimeout(() => finish(new Error("候选执行服务未及时响应。")), timeoutMs);
    child.once("exit", exit);
    child.once("error", fail);
    child.on("message", receive);
    if (!child.connected || child.exitCode !== null) exit();
  });
}

// Wait only as part of the user's running command. No timer is installed in Studio.
// A new message between the health probe and the shutdown request is protected by the
// original Runtime's admission gate. Never use interrupt or retry after an identity change.
export async function retireWhenIdle({ probe, shutdown, transfer, check, signal, progress, delayMs = 1500 }) {
  let last;
  for (;;) {
    signal?.throwIfAborted();
    check();
    const { running } = await probe();
    signal?.throwIfAborted();
    check();
    if (running ? await transfer?.() : await shutdown()) return;
    if (last !== running) progress(running);
    last = running;
    try { await delay(delayMs, undefined, { signal }); }
    catch (error) { throw signal?.reason ?? error; }
  }
}

export async function prepareRuntime({ root, stage, electron, env, port, signature, business }) {
  const data = env.AMO_STUDIO_DATA_DIR;
  const reservation = join(data, "runtime-handover.json");
  // The probe must see the staged workspace libraries, never the running version through
  // npm's workspace links. Only built modules are placed under the private build directory.
  for (const name of ["protocol", "locate"]) {
    const dest = join(stage, "node_modules/@amo-studio", name);
    mkdirSync(dest, { recursive: true });
    copyFileSync(join(root, "packages", name, "package.json"), join(dest, "package.json"));
    cpSync(join(stage, "packages", name, "dist"), join(dest, "dist"), { recursive: true });
  }
  const log = openSync(join(data, "host.log"), "a");
  let child;
  try {
    child = spawn(electron, [join(root, "scripts/standby-runtime.mjs"), stage], {
      cwd: root, windowsHide: true, detached: true, stdio: ["ignore", log, log, "ipc"],
      env: { ...env, ELECTRON_RUN_AS_NODE: "1", AMO_STUDIO_VERSION: "dev", AMO_STUDIO_PORT: String(port), AMO_STUDIO_UI_DIR: join(root, "packages/ui/dist") },
    });
  } finally { closeSync(log); }
  const release = () => {
    if (existsSync(reservation)) {
      const owner = JSON.parse(readFileSync(reservation, "utf8"));
      if (owner.coordinator === process.pid && owner.pid === child.pid) unlinkSync(reservation);
    }
  };
  const dispose = () => {
    release();
    // On disconnect a standby exits. An activated Runtime is deliberately independent.
    if (child.connected) child.disconnect();
    child.unref();
  };
  try {
    const ready = await receipt(child, "prepared", 120000);
    if (ready.signature !== signature || ready.business !== business) throw new Error("候选进程的代码版本与本次构建不一致。");
    const temp = reservation + "." + process.pid + ".tmp";
    writeFileSync(temp, JSON.stringify({ coordinator: process.pid, pid: child.pid, relay: ready.relay }));
    renameSync(temp, reservation);
    return {
      pid: child.pid,
      relay: ready.relay,
      originalRelay: ready.originalRelay,
      keptPid: undefined,
      schema: ready.schema,
      previousSchema: ready.previousSchema,
      activating: false,
      check() {
        if (!child.connected || child.exitCode !== null) throw new Error("候选执行服务已退出，取消交接。");
        const owner = JSON.parse(readFileSync(reservation, "utf8"));
        if (owner.coordinator !== process.pid || owner.pid !== child.pid || owner.relay !== ready.relay) throw new Error("交接预约已变更，取消本次切换。");
      },
      async transfer(host) {
        this.check();
        if (!host.relay || host.relay !== this.relay || this.originalRelay?.pid !== host.relayPid ||
            this.originalRelay.version !== host.relay || !Number.isSafeInteger(host.runtimePid) ||
            host.url !== "http://127.0.0.1:" + host.port) throw new Error("托管进程或工作台地址已变化。");
        const token = readFileSync(join(data, "host-token"), "utf8").trim();
        const response = await fetch(new URL("/api/shutdown", host.url), {
          method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({ expectedPid: host.pid, expectedRuntimePid: host.runtimePid, relay: host.relay, successorPid: child.pid }),
          signal: AbortSignal.timeout(70000), redirect: "error",
        });
        if (response.status === 409) return false;
        if (!response.ok) throw new Error("交接执行服务失败（HTTP " + response.status + "）。");
        // The last session may have finished between health and shutdown. Only
        // a positive park receipt means the successor must find a checkpoint.
        if ((await response.json()).kept === true) this.keptPid = host.relayPid;
        return true;
      },
      async verifyFinal() {
        this.check();
        if (ready.schema === ready.previousSchema) return;
        const verified = receipt(child, "verified", 120000);
        child.send({ type: "verify-final" }, () => {});
        await verified;
      },
      async activate() {
        this.check();
        this.activating = true;
        const online = receipt(child, "online", 45000);
        child.send({ type: "activate", keptPid: this.keptPid }, () => {});
        try { await online; }
        catch (error) {
          // A failure IPC message is delivered *before* the candidate exits.
          // Hold its reservation until exit, bounded in case activation is hung.
          if (child.exitCode === null && child.signalCode === null) {
            await new Promise((resolve) => {
              const done = () => { clearTimeout(timer); child.off("exit", done); resolve(); };
              const timer = setTimeout(done, 5000);
              child.once("exit", done);
            });
          }
          throw error;
        }
        release();
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

// Only called when the original writer has exited and the candidate has failed.
// The file contains discovery data, never a credential. The original Runtime
// authenticates the instance on the wire before it can claim any conversations.
export function restoreRelayEndpoint(data, original) {
  if (!original || !Number.isSafeInteger(original.pid) || original.pid < 1 ||
      !Number.isInteger(original.port) || original.port < 47900 || original.port > 47999 ||
      !/^[0-9a-f]{48}$/.test(original.instance)) throw new Error("托管服务交接信息不完整。");
  process.kill(original.pid, 0);
  const file = join(data, "session-relay.json");
  if (existsSync(join(data, "host.lock"))) throw new Error("已有执行服务接管，未覆盖托管信息。");
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(original), { flag: "wx" });
  const current = JSON.parse(readFileSync(file, "utf8"));
  if (current.pid !== original.pid || current.instance !== original.instance || current.port !== original.port ||
      current.version !== original.version) throw new Error("托管服务身份已改变，未覆盖现有记录。");
}
