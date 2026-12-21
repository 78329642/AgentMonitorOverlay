import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CanvasDoc, CanvasEdge } from "@amo-studio/protocol";
import type { Studio } from "./studio.js";

/** Insert a historical dependency in the test database, then publish it through a normal canvas save. */
export async function seedLegacyDependency(studio: Studio, doc: CanvasDoc, edge: CanvasEdge): Promise<CanvasDoc> {
  const legacy = { ...doc, edges: [...doc.edges, edge] };
  const db = new DatabaseSync(join(studio.dataDir, "studio.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const saved = db.prepare("UPDATE canvas_docs SET body = ? WHERE id = ? AND json_extract(body, '$.version') = ?").run(JSON.stringify(legacy), doc.id, doc.version);
    if (saved.changes !== 1) throw new Error(`Canvas fixture ${doc.id} changed before seeding the legacy dependency`);
  } finally {
    db.close();
  }
  return studio.api<CanvasDoc>("PUT", `/api/topics/${doc.id}/canvas`, legacy);
}
