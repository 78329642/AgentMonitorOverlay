import { recordedFileEdits, scriptTargets, scriptWritePattern, type FileDiff, type SessionItem } from "@amo-studio/protocol";

// What a turn changed (stage 12, S12-C): the files its edit calls touched, with line counts and the diff of the turn,
// and a diff read as rows for the preview's 本轮改动 view.

/** One file a turn changed: its edits' diffs joined, counts summed. */
export interface ChangedFile extends FileDiff {
  /** How many edit calls touched it. */
  edits: number;
}

const keyOf = (path: string) => path.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
const patchLines = (diff: string) => diff.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
const isRawAddition = (change: FileDiff["change"], lines: readonly string[]) => change === "add" && !lines.some((line) => /^[-+@]/.test(line));

export { recordedFileEdits as recordedEdits };

/** Only live snapshots contribute to line counts. Historical commands can provide leads. */
export function sessionReviewChanges(items: readonly SessionItem[]) {
  const files = recordedChanges(items).map(file => ({ ...file, scripts: [] as { id: string; createdAt: string; command: string; result?: string }[] }));
  const byPath = new Map(files.map(file => [keyOf(file.path), file]));
  const paths = new Map<string, typeof files[number] | null>();
  for (const file of files) {
    const path = keyOf(file.path);
    for (const key of new Set([path, path.split("/").pop()!])) paths.set(key, paths.has(key) ? null : file);
  }
  for (const item of items) {
    if (item.type !== "tool" || item.name !== "shell" || (!item.scriptWrites && (item.status !== "completed" || item.exitCode))) continue;
    const command = item.input || item.summary;
    if (!item.scriptWrites && !scriptWritePattern.test(command)) continue;
    const seen = new Set<string>();
    const writes = item.scriptWrites ?? scriptTargets(command, item.cwd).map(path => ({ path, result: undefined }));
    for (const { path, result } of writes) {
      if (result === "unchanged") continue;
      const key = keyOf(path);
      let file = byPath.get(key);
      if (!file) {
        file = { path, change: "update", edits: 0, patches: [], added: 0, removed: 0, scripts: [] };
        files.push(file);
        byPath.set(key, file);
      }
      if (!seen.has(file.path)) file.scripts.push({ id: item.id, createdAt: item.createdAt, command, result });
      seen.add(file.path);
    }
    if (item.scriptWrites || !item.detail || seen.size) continue;
    const source = keyOf(command);
    for (const line of item.detail.split("\n")) {
      const file = paths.get(keyOf(line.trim()));
      if (!file || seen.has(file.path) || !source.includes(keyOf(file.path).split("/").pop()!)) continue;
      seen.add(file.path);
      file.scripts.push({ id: item.id, createdAt: item.createdAt, command });
    }
  }
  return files;
}

/** Keep the original patches so multiple edits to the same lines can be read in order. */
export function recordedChanges(items: readonly SessionItem[]) {
  return groupRecordedChanges(items.flatMap(recordedFileEdits));
}

export function groupRecordedChanges(edits: readonly FileDiff[]): Array<ChangedFile & { patches: FileDiff[] }> {
  const files = new Map<string, ChangedFile & { patches: FileDiff[] }>();
  for (const f of edits) {
    const key = keyOf(f.path);
    const cur = files.get(key);
    // Codex may record new-file content as plain text, so its unified-diff count can be zero.
    let added = f.added;
    if (!added && f.change === "add" && f.diff) {
      const lines = patchLines(f.diff);
      if (isRawAddition(f.change, lines)) added = lines.length;
    }
    if (!cur) {
      files.set(key, { path: f.path, change: f.change, added, removed: f.removed, edits: 1, patches: [f] });
      continue;
    }
    cur.added += added;
    cur.removed += f.removed;
    cur.edits++;
    cur.change = f.change === "delete" ? "delete" : cur.patches[0]!.change === "add" ? "add" : "update";
    cur.patches.push(f);
  }
  return [...files.values()];
}

export interface TurnFile extends ChangedFile {
  byCommand?: boolean;
  record: { itemId: string; path: string };
}

const isAbsoluteKey = (key: string) => /^[a-z]:\//.test(key) || key.startsWith("/");

type Entry = TurnFile & { first: FileDiff["change"] };

/**
 * The entry of a path: the same key, or one an absolute path names relative to the project (edit calls of some runtimes
 * give absolute paths, commands' files are relative). The project folder is not known here, so an absolute path is the
 * relative one's when it ends with it.
 */
function entryOf(files: Map<string, Entry>, key: string): Entry | undefined {
  const same = files.get(key);
  if (same) return same;
  const abs = isAbsoluteKey(key);
  for (const [k, e] of files) if (abs ? !isAbsoluteKey(k) && key.endsWith(`/${k}`) : isAbsoluteKey(k) && k.endsWith(`/${key}`)) return e;
  return undefined;
}


/** The files the turn's finished edit calls and commands changed, in the order they were first touched. */
export function turnChanges(items: readonly SessionItem[]): TurnFile[] {
  const files = new Map<string, Entry>();
  for (const item of items) {
    if (item.type !== "tool") continue;
    for (const original of recordedFileEdits(item)) {
      const f = { ...original };
      if (!f.added && f.diff && isRawAddition(f.change, patchLines(f.diff))) f.added = patchLines(f.diff).length;
      const cur = entryOf(files, keyOf(f.path));
      if (!cur) {
        files.set(keyOf(f.path), { ...f, edits: 1, first: f.change, record: { itemId: item.id, path: f.path } });
        continue;
      }
      cur.added += f.added;
      cur.removed += f.removed;
      cur.edits++;
      cur.record = { itemId: item.id, path: f.path };
      if (f.diff) cur.diff = cur.diff ? `${cur.diff.replace(/\n$/, "")}\n${f.diff}` : f.diff;
      cur.change = f.change === "delete" ? "delete" : cur.first === "add" ? "add" : "update";
    }
    if (!item.touchedIsolated) continue;
    // A command that failed or was stopped may still have changed files.
    for (const t of item.touched ?? []) {
      const cur = entryOf(files, keyOf(t.path));
      // Deleted without git ever having it: only news for a file listed already (a script written, then `rm`ed).
      if (!cur && t.gone) continue;
      if (!cur) {
        files.set(keyOf(t.path), { path: t.path, change: t.change, added: 0, removed: 0, edits: 0, byCommand: true, first: t.change, record: { itemId: item.id, path: t.path } });
        continue;
      }
      cur.byCommand = true;
      cur.change = t.change === "delete" ? "delete" : cur.first === "add" ? "add" : "update";
    }
  }
  return [...files.values()].filter((f) => f.edits > 0 || !(f.first === "add" && f.change === "delete")).map(({ first: _first, ...f }) => f);
}

/** Files commands changed beyond those they list (ToolFields.touchedMore). */
export const turnMoreTouched = (items: readonly SessionItem[]) => items.reduce((n, item) => n + (item.type === "tool" && item.touchedIsolated ? (item.touchedMore ?? 0) : 0), 0);

export type DiffRowKind = "add" | "del" | "ctx" | "hunk";

/** One row of a diff, with the line it has in the new file when the diff tells (hunk headers). */
export interface DiffRow {
  kind: DiffRowKind;
  text: string;
  newLine?: number;
}

/**
 * A unified diff as rows. Hunk headers (`@@ -1,4 +1,6 @@`) give the new file's line numbers; diffs without them (a
 * replaced block) have none. A new file whose "diff" is just its text shows every line as added.
 */
export function diffRows(file: Pick<FileDiff, "change" | "diff">): DiffRow[] {
  if (!file.diff) return [];
  const lines = patchLines(file.diff);
  if (isRawAddition(file.change, lines)) return lines.map((text, i) => ({ kind: "add", text, newLine: i + 1 }));
  const rows: DiffRow[] = [];
  let next: number | undefined;
  for (const line of lines) {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("\\ ") || line.startsWith("diff --git") || line.startsWith("index ")) continue;
    if (line.startsWith("@@")) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      next = m ? Number(m[1]) : undefined;
      rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (line.startsWith("-")) {
      rows.push({ kind: "del", text: line.slice(1) });
      continue;
    }
    const kind: DiffRowKind = line.startsWith("+") ? "add" : "ctx";
    const text = kind === "add" || line.startsWith(" ") ? line.slice(1) : line;
    rows.push({ kind, text, ...(next !== undefined ? { newLine: next } : {}) });
    if (next !== undefined) next++;
  }
  return rows;
}
