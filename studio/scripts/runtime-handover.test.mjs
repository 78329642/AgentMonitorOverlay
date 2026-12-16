import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { createStage } from "./restart-files.mjs";
import { prepareRuntime } from "./runtime-handover.mjs";

const roots = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 8 });
});

function fixture(sql) {
  const root = mkdtempSync(join(tmpdir(), "amo-handover-"));
  roots.push(root);
  const data = join(root, "data");
  const stage = createStage(root);
  const standalone = join(stage, "packages/host/dist");
  for (const path of [data, join(root, "scripts"), join(root, "packages/host/dist"), join(standalone, "store")]) mkdirSync(path, { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  copyFileSync(new URL("./standby-runtime.mjs", import.meta.url), join(root, "scripts/standby-runtime.mjs"));
  for (const name of ["protocol", "locate"]) {
    mkdirSync(join(root, "packages", name), { recursive: true });
    writeFileSync(join(root, "packages", name, "package.json"), "{}");
    mkdirSync(join(stage, "packages", name, "dist"), { recursive: true });
  }
  writeFileSync(join(data, "restart.lock"), JSON.stringify({ pid: process.pid }));
  writeFileSync(join(data, "host.json"), JSON.stringify({ schema: 1, migrations: createHash("sha256").update('["initial"]').digest("hex") }));
  writeFileSync(join(standalone, "restart-signature.js"), 'export const restartSignature=()=>"next", businessBuild=()=>({signature:"business"})');
  writeFileSync(join(standalone, "host-process.js"), "");
  writeFileSync(join(standalone, "store/migrations.js"), 'export const MIGRATIONS=["initial",' + JSON.stringify(sql) + ']');
  // This small candidate must see the row still in the old writer's WAL, and apply SQL only to its copy.
  writeFileSync(join(standalone, "store/store.js"), `
    import { DatabaseSync } from "node:sqlite";
    import { MIGRATIONS } from "./migrations.js";
    export class Store {
      constructor(path) {
        this.db=new DatabaseSync(path);
        try { this.db.exec(MIGRATIONS[1]); } catch (e) { this.close(); throw e; }
      }
      schemaVersion(){return 2}
      listSessions(){if(this.db.prepare("SELECT count(*) AS n FROM jobs").get().n!==1)throw Error("missed WAL row")}
      close(){this.db.close()}
    }
  `);
  writeFileSync(join(root, "packages/host/dist/bin.js"), `
    import { writeFileSync } from "node:fs";
    writeFileSync("activated", String(process.pid));
  `);
  const db = new DatabaseSync(join(data, "studio.db"));
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE jobs(id INTEGER PRIMARY KEY); INSERT INTO jobs VALUES(1)");
  return { root, data, db, prepare: () => prepareRuntime({ root, stage, electron: process.execPath, env: { ...process.env, AMO_STUDIO_DATA_DIR: data },
    signature: "next", business: "business", port: 47900 }) };
}

it("候选执行服务只在收到交接命令后启动，迁移预检读取 WAL 且不改旧库", async () => {
  const { root, data, db, prepare } = fixture("CREATE TABLE next_version(id INTEGER)");
  let successor;
  try {
    successor = await prepare();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='next_version'").get()).toBeUndefined();
    expect(existsSync(join(root, "activated"))).toBe(false);
    expect(existsSync(join(data, "runtime-handover.json"))).toBe(true);
    db.close();
    await successor.verifyFinal();
    await successor.activate();
    expect(readFileSync(join(root, "activated"), "utf8")).toBe(String(successor.pid));
    expect(existsSync(join(data, "runtime-handover.json"))).toBe(false);
  } finally {
    if (db.isOpen) db.close();
    successor?.dispose();
  }
});

it("等待期间新增的记录也要通过迁移预检，不能只看第一份副本", async () => {
  const { root, db, prepare } = fixture("CREATE UNIQUE INDEX parity ON jobs(id % 2)");
  let successor;
  try {
    successor = await prepare();
    db.exec("INSERT INTO jobs VALUES(3)");
    db.close();
    await expect(successor.verifyFinal()).rejects.toThrow(/unique/i);
    expect(existsSync(join(root, "activated"))).toBe(false);
  } finally {
    if (db.isOpen) db.close();
    successor?.dispose();
  }
});

it("迁移失败时旧库仍可接收任务，不保留交接预约", async () => {
  const { root, data, db, prepare } = fixture("INVALID MIGRATION");
  try {
    await expect(prepare()).rejects.toThrow(/syntax/i);
    db.exec("INSERT INTO jobs VALUES(2)");
    expect(existsSync(join(data, "runtime-handover.json"))).toBe(false);
    expect(existsSync(join(root, "activated"))).toBe(false);
  } finally { db.close(); }
});
