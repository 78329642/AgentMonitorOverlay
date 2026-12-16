// Started with Electron's own Node. Until the coordinator transfers ownership this
// process can read an online snapshot, but can neither open the live Store nor run agents.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { backup, DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const data = process.env.AMO_STUDIO_DATA_DIR;
const load = (dir, file) => import(pathToFileURL(join(dir, "packages/host/dist", file)).href);
const read = (file) => JSON.parse(readFileSync(join(data, file), "utf8"));
let activated = false;
process.once("disconnect", () => { if (!activated) process.exit(0); });

async function verifyDatabase(stage, { schema, migrations }) {
  const { Store } = await load(stage, "store/store.js");
  const { MIGRATIONS } = await load(stage, "store/migrations.js");
  if (!Number.isSafeInteger(schema) || schema < 0 || schema > MIGRATIONS.length ||
      createHash("sha256").update(JSON.stringify(MIGRATIONS.slice(0, schema))).digest("hex") !== migrations) {
    throw new Error("数据库迁移只能追加，不能删除或重写现有版本。");
  }
  const db = join(data, "studio.db");
  const scratch = mkdtempSync(join(data, "handover-check-"));
  try {
    const copy = join(scratch, "studio.db");
    // Backup includes committed WAL pages without copying files underneath the writer.
    if (existsSync(db)) {
      const source = new DatabaseSync(db, { readOnly: true });
      try { await backup(source, copy); } finally { source.close(); }
    }
    const store = new Store(copy);
    try {
      if (store.schemaVersion() !== MIGRATIONS.length || store.db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
        throw new Error("候选版本的数据库完整性检查失败。");
      }
      if (MIGRATIONS.length !== schema && store.db.prepare("PRAGMA foreign_key_check").get()) throw new Error("候选版本的数据库外键检查失败。");
      store.listSessions();
      return { previousSchema: schema, schema: MIGRATIONS.length };
    } finally { store.close(); }
  } finally {
    if (dirname(scratch) === data) await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function prepare(stage) {
  if (!process.send || !data || dirname(stage) !== join(root, "build") || !/^restart-[a-zA-Z0-9]{6}$/.test(stage.split(/[\\/]/).at(-1))) throw new Error("候选进程需要独立构建与启动器。");
  const { restartSignature, businessBuild, RELAY_VERSION } = await load(stage, "restart-signature.js");
  const check = (dir) => ({
    signature: restartSignature(dir),
    business: businessBuild(join(dir, "packages/host/dist")).signature,
  });
  const version = check(stage);
  // Resolve the candidate's own protocol and imports without starting a second workflow.
  await load(stage, "host-process.js");
  const original = read("host.json");
  const originalRelay = original.relayPid && existsSync(join(data, "session-relay.json")) ? read("session-relay.json") : undefined;
  const schema = await verifyDatabase(stage, original);
  process.send({ type: "prepared", ...version, ...schema, relay: RELAY_VERSION, originalRelay });
  const receive = () => new Promise((done) => process.once("message", done));
  let action = await receive();
  if (schema.schema !== schema.previousSchema) {
    // The active generation may have committed additional rows while waiting for approvals.
    // Rehearse the migration against those exact final rows before installing any files.
    if (action?.type !== "verify-final" || existsSync(join(data, "host.lock"))) throw new Error("旧执行服务尚未放开数据库。");
    await verifyDatabase(stage, original);
    process.send({ type: "verified" });
    action = await receive();
  }
  if (action?.type !== "activate") return process.exit(0);
  if (action.keptPid !== undefined) {
    if (!existsSync(join(data, "session-relay.json"))) throw new Error("原会话托管记录已丢失，未接管数据库。");
    const kept = read("session-relay.json");
    if (!Number.isSafeInteger(action.keptPid) || action.keptPid < 1 || action.keptPid !== original.relayPid ||
        originalRelay?.pid !== action.keptPid || kept.pid !== action.keptPid || kept.instance !== originalRelay.instance ||
        kept.version !== RELAY_VERSION || kept.port !== originalRelay.port) throw new Error("原会话托管进程已更换，未接管数据库。");
    process.kill(kept.pid, 0);
    process.env.AMO_STUDIO_EXPECT_RELAY = String(action.keptPid);
    process.env.AMO_STUDIO_EXPECT_RELAY_INSTANCE = kept.instance;
  }
  const reservation = read("runtime-handover.json");
  if (reservation.pid !== process.pid || reservation.coordinator !== process.ppid ||
      read("restart.lock").pid !== process.ppid || existsSync(join(data, "host.lock")) ||
      JSON.stringify(check(root)) !== JSON.stringify(version)) throw new Error("执行服务交接身份、数据库锁或版本发生变化。");
  activated = true;
  await load(root, "bin.js");
  if (process.connected) process.send({ type: "online" });
}

try {
  await prepare(resolve(process.argv[2]));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (process.connected) process.send({ type: "failed", message }, () => process.exit(1));
  else process.exit(1);
}
