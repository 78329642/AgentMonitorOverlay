import { existsSync, mkdirSync, realpathSync, rmSync, rmdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FilePurpose, Id } from "@amo-studio/protocol";
import { str } from "./rows.js";

const DATABASE = "purpose.db";
const SCHEMA = `CREATE TABLE IF NOT EXISTS file_purposes (
  path TEXT NOT NULL,
  source TEXT NOT NULL,
  digest TEXT NOT NULL,
  purpose TEXT NOT NULL,
  PRIMARY KEY (path, source, digest)
)`;
const INSERT = `INSERT INTO file_purposes (path, source, digest, purpose) VALUES (?, ?, ?, ?)
  ON CONFLICT(path, source, digest) DO NOTHING`;

/** One cache per workspace in Studio's data directory. Close it after each lookup so a project can be deleted. */
export class FilePurposeCache {
  private readonly root: string | null;

  constructor(private readonly main: DatabaseSync, mainPath: string) {
    this.root = mainPath === ":memory:" ? null : resolve(dirname(mainPath), "file-purposes");
  }

  get(workspaceId: Id, path: string, source: FilePurpose["source"], digest: string): string | undefined {
    const row = this.root
      ? this.withProject(this.root, workspaceId, false, (db) => db.prepare("SELECT purpose FROM file_purposes WHERE path = ? AND source = ? AND digest = ?").get(path, source, digest))
      : this.main.prepare("SELECT purpose FROM file_purposes WHERE workspace_id = ? AND path = ? AND source = ? AND digest = ?").get(workspaceId, path, source, digest);
    return row && str(row.purpose);
  }

  put(workspaceId: Id, path: string, source: FilePurpose["source"], digest: string, purpose: string): void {
    if (!this.root) {
      this.main.prepare(`INSERT INTO file_purposes (workspace_id, path, source, digest, purpose) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(workspace_id, path, source, digest) DO NOTHING`).run(workspaceId, path, source, digest, purpose);
      return;
    }
    this.withProject(this.root, workspaceId, true, (db) => db.prepare(INSERT).run(path, source, digest, purpose));
  }

  /** Forgets one version's explanation (the person's 删除 under a changed file); nothing happens when none is cached. */
  delete(workspaceId: Id, path: string, source: FilePurpose["source"], digest: string): void {
    if (!this.root) {
      this.main.prepare("DELETE FROM file_purposes WHERE workspace_id = ? AND path = ? AND source = ? AND digest = ?").run(workspaceId, path, source, digest);
      return;
    }
    this.withProject(this.root, workspaceId, false, (db) => db.prepare("DELETE FROM file_purposes WHERE path = ? AND source = ? AND digest = ?").run(path, source, digest));
  }

  /** Called after committing a permanent workspace deletion. Leave the parent directory for other projects. */
  remove(workspaceId: Id): void {
    if (!this.root) return;
    const dir = this.directory(this.root, workspaceId);
    if (!existsSync(dir)) return;
    const real = this.realDirectory(this.root, dir, workspaceId);
    for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(join(real, DATABASE + suffix), { force: true });
    rmdirSync(real);
  }

  private directory(root: string, workspaceId: Id): string {
    if (!/^[a-z\d][a-z\d_-]*$/i.test(workspaceId)) throw new Error("Invalid workspace id for a file purpose cache");
    return join(root, workspaceId);
  }

  private realDirectory(root: string, dir: string, workspaceId: Id): string {
    const real = realpathSync.native(dir);
    if (real !== join(realpathSync.native(root), workspaceId)) throw new Error("文件简介缓存目录指向了其他位置");
    return real;
  }

  private withProject<T>(root: string, workspaceId: Id, create: boolean, use: (db: DatabaseSync) => T): T | undefined {
    const dir = this.directory(root, workspaceId);
    const legacy = this.main.prepare("SELECT path, source, digest, purpose FROM file_purposes WHERE workspace_id = ?").all(workspaceId);
    if (!create && !legacy.length && !existsSync(join(dir, DATABASE))) return undefined;
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(this.realDirectory(root, dir, workspaceId), DATABASE));
    try {
      db.exec(`PRAGMA busy_timeout = 2000; ${SCHEMA}`);
      if (legacy.length) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const insert = db.prepare(INSERT);
          for (const row of legacy) insert.run(str(row.path), str(row.source), str(row.digest), str(row.purpose));
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
        // A crash before this delete leaves the old rows retriable. The committed copy is already readable.
        this.main.prepare("DELETE FROM file_purposes WHERE workspace_id = ?").run(workspaceId);
      }
      return use(db);
    } finally {
      db.close();
    }
  }
}
