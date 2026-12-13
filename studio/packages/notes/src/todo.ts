import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { applyTodoOps, TODO_SHARED_LIST, todoDeviceList, TODO_TEXT_LIMIT, type TodoEntry, type TodoLink, type TodoOp, type TodoView } from "@amo-studio/protocol";
import { readJsonFile, writeJsonFile } from "@amo-studio/updates";

interface LocalData {
  items: TodoEntry[];
  links: Record<string, TodoLink>;
  imported: string[];
}
interface OldCopy {
  items?: TodoEntry[];
  queue?: TodoOp[];
  links?: Record<string, TodoLink>;
}
interface Options {
  device(): { id: string; name: string };
  settings(): { useTodo: boolean; keepDays: number };
  changed(view: TodoView): void;
  studio?(): boolean;
  now?(): number;
}

/** Local lists have their own file. Old, possibly multi-account caches are never changed or silently combined. */
export class LocalTodos {
  private readonly file: string;
  private data: LocalData;
  private readonly copies: { id: string; name: string; copy: OldCopy }[];
  constructor(home: string, private readonly deps: Options) {
    this.file = join(home, "todo-local.json");
    const saved = readJsonFile<LocalData>(this.file);
    if (existsSync(this.file) && (!Array.isArray(saved?.items) || !saved.links || !Array.isArray(saved.imported))) {
      throw new Error("本机待办文件无法读取，已保留原文件。");
    }
    this.data = saved ?? { items: [], links: {}, imported: [] };
    const old = readJsonFile<{ accounts?: Record<string, OldCopy> }>(join(home, "todo-cache.json"));
    this.copies = Object.entries(old?.accounts ?? {}).filter(([, c]) => c && (c.items?.length || c.queue?.length)).map(([owner, copy]) => ({
      id: createHash("sha256").update(owner).digest("hex"), name: owner.split("\n")[1] || "旧待办", copy,
    }));
  }

  private get now() { return (this.deps.now ?? Date.now)(); }

  view(): TodoView {
    const { useTodo, keepDays } = this.deps.settings();
    return { status: useTodo ? "local" : "off", items: this.data.items, device: this.deps.device(), links: this.data.links, keepDays,
      imports: this.copies.filter(c => !this.data.imported.includes(c.id)).map(({ id, name }) => ({ id, name })),
      studio: this.deps.studio?.() ?? false };
  }

  notify() { this.deps.changed(this.view()); }

  private save(data: LocalData): TodoView {
    if (!this.deps.settings().useTodo) throw new Error("待办已关闭。");
    const keep = this.deps.settings().keepDays;
    const cutoff = this.now - keep * 86_400_000;
    const items = data.items.filter(i => !i.deleted && !(keep && i.done && i.doneAt !== null && i.doneAt < cutoff));
    const ids = new Set(items.map(i => i.id));
    const next = { ...data, items, links: Object.fromEntries(Object.entries(data.links).filter(([id]) => ids.has(id))) };
    writeJsonFile(this.file, next);
    this.data = next;
    this.notify();
    return this.view();
  }

  private apply(items: TodoEntry[], ops: TodoOp[]) {
    const d = this.deps.device();
    return applyTodoOps(new Map(items.map(i => [i.id, i])), ops, { device: d.id, name: d.name }, this.now);
  }

  importCopy(id: string): TodoView {
    const copy = this.copies.find(c => c.id === id)?.copy;
    if (!copy || this.data.imported.includes(id)) throw new Error("这份旧待办已导入或不存在。");
    const items = new Map(this.data.items.map(i => [i.id, i]));
    const links = { ...this.data.links };
    const here = todoDeviceList(this.deps.device().id);
    for (const item of this.apply(copy.items ?? [], copy.queue ?? []).values()) {
      if (items.has(item.id) || item.deleted || typeof item.text !== "string") continue;
      items.set(item.id, { ...item, list: item.list === TODO_SHARED_LIST ? TODO_SHARED_LIST : here });
      if (copy.links?.[item.id]) links[item.id] = copy.links[item.id]!;
    }
    return this.save({ items: [...items.values()], links, imported: [...this.data.imported, id] });
  }

  link(id: string, link: TodoLink | null): TodoView {
    if (!this.data.items.some(i => i.id === id)) throw new Error("这条待办已经不在了。");
    const links = { ...this.data.links };
    if (link) links[id] = link;
    else delete links[id];
    return this.save({ ...this.data, links });
  }

  change(ops: TodoOp[]): TodoView {
    const here = todoDeviceList(this.deps.device().id);
    for (const op of ops) {
      if (!op || typeof op.id !== "string" || !op.id || !["put", "delete"].includes(op.op)) throw new Error("无效的待办操作。");
      if (op.op === "put" && (op.text !== undefined && (typeof op.text !== "string" || !op.text.trim() || op.text.length > TODO_TEXT_LIMIT)
        || op.list !== undefined && op.list !== here && op.list !== TODO_SHARED_LIST
        || op.order !== undefined && !Number.isFinite(op.order) || op.done !== undefined && typeof op.done !== "boolean")) throw new Error("待办内容格式不正确。");
    }
    return this.save({ ...this.data, items: [...this.apply(this.data.items, ops).values()] });
  }
}
