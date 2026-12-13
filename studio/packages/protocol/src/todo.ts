// 本机待办。为旧缓存导入保留原有清单和操作格式。

export const TODO_SHARED_LIST = "shared";
export const todoDeviceList = (deviceId: string) => `device:${deviceId}`;
export const TODO_TEXT_LIMIT = 500;
/** 已完成保留 (days; 0 = 一直留着). */
export const TODO_KEEP_CHOICES = [7, 30, 90, 0] as const;
export const TODO_KEEP_DEFAULT = 30;

export interface TodoEntry {
  id: string;
  /** `shared` or `device:<id>`. */
  list: string;
  text: string;
  done: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
  byDevice: string;
  byName: string;
  deleted: boolean;
  rev: number;
}

export interface TodoDevice {
  device: string;
  name: string;
  seenAt: number;
}

/** One change, a put names only what it changes (a new item: list, text and order). */
export type TodoOp = { op: "put"; id: string; list?: string; text?: string; done?: boolean; order?: number } | { op: "delete"; id: string };

export type TodoStatus = "off" | "local";

/**
 * An item bound to a Studio task (and maybe one of its sessions), 2026-11-02 (问题 #10): bound from the task's or the
 * session's ⋯ in Studio, the tag after the item opens it there. Kept on this computer only (the program's copy, not the
 * server): the task is in this computer's Studio, other devices could not open it anyway.
 */
export interface TodoLink {
  taskId: string;
  taskTitle: string;
  sessionId?: string;
  sessionTitle?: string;
  boundAt: number;
  /** Studio said the task (or the session) is not there any more. */
  gone?: boolean;
}

/** What the 待办 window shows (GET /api/todo of the 便签 program). */
export interface TodoView {
  status: TodoStatus;
  imports: { id: string; name: string }[];
  /** This computer. */
  device: { id: string; name: string };
  /** The items. */
  items: TodoEntry[];
  /** 已完成保留 (days; 0 = 一直留着). */
  keepDays: number;
  /** Items bound to a Studio task, by item id (only items still there). */
  links: Record<string, TodoLink>;
  /** Studio runs on this computer and is linked to the program: a tag can be opened there. */
  studio: boolean;
}

/**
 * Applies changes to a copy, locally: field by field, deleted stays deleted, a put for an item not there
 * makes it (when it says list and text). `by` and `now` stand for the editor and modification time.
 */
export function applyTodoOps(items: ReadonlyMap<string, TodoEntry>, ops: readonly TodoOp[], by: { device: string; name: string }, now: number): Map<string, TodoEntry> {
  const out = new Map(items);
  for (const op of ops) {
    const have = out.get(op.id);
    if (op.op === "delete") {
      if (have && !have.deleted) out.set(op.id, { ...have, deleted: true, updatedAt: now });
      continue;
    }
    if (have) {
      if (have.deleted) continue;
      const done = op.done ?? have.done;
      out.set(op.id, {
        ...have,
        list: op.list ?? have.list,
        text: op.text ?? have.text,
        order: op.order ?? have.order,
        done,
        doneAt: op.done === undefined ? have.doneAt : op.done ? (have.done ? have.doneAt : now) : null,
        updatedAt: now,
      });
      continue;
    }
    if (op.list === undefined || op.text === undefined) continue;
    out.set(op.id, { id: op.id, list: op.list, text: op.text, done: op.done ?? false, order: op.order ?? 0, createdAt: now, updatedAt: now, doneAt: op.done ? now : null, byDevice: by.device, byName: by.name, deleted: false, rev: 0 });
  }
  return out;
}

/** A list's items in their order: not done first (by order, then newest), done after (latest ticked first). */
export function sortTodo(items: readonly TodoEntry[]): { open: TodoEntry[]; done: TodoEntry[] } {
  const open = items.filter((i) => !i.done).sort((a, b) => a.order - b.order || b.createdAt - a.createdAt);
  const done = items.filter((i) => i.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  return { open, done };
}

/** The order for a new item on top of a list. */
export const todoOrderOnTop = (open: readonly TodoEntry[]) => (open.length ? Math.min(...open.map((i) => i.order)) - 1 : 0);

/** The order for an item put between two (either may be missing: top or bottom). */
export function todoOrderBetween(before: TodoEntry | undefined, after: TodoEntry | undefined): number {
  if (before && after) return (before.order + after.order) / 2;
  if (before) return before.order + 1;
  if (after) return after.order - 1;
  return 0;
}

/** A new item's id: `t_` + 16 hex digits. */
export function newTodoId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `t_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
