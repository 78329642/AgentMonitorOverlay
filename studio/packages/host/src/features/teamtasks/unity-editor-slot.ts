import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { inTurn, isCommon, type Id, type SessionItem } from "@amo-studio/protocol";
import type { FeatureHost } from "../../core/feature.js";
import { HostError } from "../../core/shared.js";
import { currentMessagePurpose, keepsAcceptance } from "../../runtime/message-purpose.js";
import { planeManagedScope, planeSelfTestOwner } from "../../store/plane-bot.js";
import type { Store } from "../../store/store.js";
import { isManagedPeer, taskExecutionPermission } from "../../store/task-execution-permission.js";
import { withinReviewPath } from "./plane-original-review-git.js";

const QUEUE = "unity-editor-slots";
const WAKE = "i-unity-editor-slot-";
const OFFER_MS = 120_000;
type Ticket = { sessionId: Id; assignment: string; project: string; acquired: boolean; turnId?: Id; offeredAt?: number; messageId?: Id };
type Action = "status" | "acquire" | "release" | "cancel";

/** Only coordinate direct use of the original project. Sparse/isolated verification has its own queue. */
function caller(store: Store, sessionId: Id) {
  const session = store.getSession(sessionId);
  const task = session?.taskId && store.getTask(session.taskId);
  if (!session || !task || session.kind !== "main" || session.writer !== "workbench" || session.runtime === "remote" ||
      session.botLeadTerm || session.archivedAt || session.holderRetired || task.holderSwitch || task.lead || task.archivedAt ||
      task.column === "done" || task.remote || session.workspaceId !== task.workspaceId || isManagedPeer(store, session) ||
      session.options.permission === "plan" || session.options.permission === "read-only" ||
      taskExecutionPermission(store, task.id) === "read-only" || planeSelfTestOwner(store, task.id)) return;
  const workspace = store.getWorkspace(task.workspaceId);
  if (!workspace || workspace.archivedAt || isCommon(workspace) || (session.cwd && relative(workspace.path, session.cwd)) ||
      (task.topicId && store.getTopic(task.topicId)?.archivedAt !== null) || planeManagedScope(store, task.id)?.use_worktree) return;
  const manager = task.managerTaskId && store.getTask(task.managerTaskId);
  if (task.managerTaskId && (!manager || !manager.lead || manager.archivedAt)) return;
  return { session, task, path: workspace.path, assignment: JSON.stringify([workspace.id, workspace.path, task.id, task.managerTaskId, task.holderGeneration, task.topicId]) };
}

export function canUseUnityEditorSlot(store: Store, sessionId: Id): boolean {
  return !!caller(store, sessionId);
}

/** An alias of the same Editor project must not get a second lane, even under another registered workspace. */
function editorProject(path: string, projectPath?: string): string {
  try {
    const root = realpathSync.native(path);
    const candidates = projectPath ? [resolve(root, projectPath)] : [root, join(root, basename(root))];
    for (const candidate of candidates) {
      if (!withinReviewPath(root, candidate) || !existsSync(candidate)) continue;
      const project = realpathSync.native(candidate);
      if (withinReviewPath(root, project) && existsSync(join(project, "ProjectSettings", "ProjectVersion.txt")) && existsSync(join(project, "Packages", "manifest.json"))) {
        return process.platform === "win32" ? project.toLowerCase() : project;
      }
    }
  } catch { /* Keep missing and inaccessible directories local to this workspace. */ }
  throw new HostError("bad_request", "请用 projectPath 指定当前登记目录内的实际 Unity 工程目录（含 ProjectSettings 和 Packages）。");
}

/** Cooperative FIFO among ready sessions. No editor commands are executed here. A notice is never a grant. */
export class UnityEditorSlots {
  private pending = false;
  private timer?: NodeJS.Timeout;
  private active = new Set<Id>();

  constructor(private readonly host: FeatureHost<"sessions" | "orchestration">) {}

  watch(): void {
    this.host.on("event", (e) => {
      if (this.active.size && ((e.type === "session.upserted" && this.active.has(e.session.id)) || e.type === "task.upserted" || e.type === "topic.upserted" || e.type === "workspace.upserted" || e.type === "workspace.removed" || e.type === "data.purged")) this.schedule();
    });
    if (this.host.store.getKv(QUEUE)) this.schedule();
  }

  private schedule(): void {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (this.host.store.db.isOpen) this.reconcile();
    });
  }

  private tickets(): Ticket[] {
    return JSON.parse(this.host.store.getKv(QUEUE)?.value ?? "[]") as Ticket[];
  }

  private valid(ticket: Ticket): boolean {
    const { store, sessions } = this.host;
    const context = caller(store, ticket.sessionId);
    if (!context || context.assignment !== ticket.assignment || sessions.inbox.isPaused(ticket.sessionId)) return false;
    const { status } = context.session;
    if (status === "interrupted" || status === "error") return false;
    if (ticket.acquired) return inTurn(status) && !keepsAcceptance(currentMessagePurpose(store, ticket.sessionId)) &&
      (!ticket.turnId || store.findItems(ticket.sessionId, "turn", { state: "running" }, { newest: true, limit: 1 })[0]?.id === ticket.turnId);
    if (context.task.column === "review" && this.host.orchestration.results(context.task.id).at(-1)?.state === "submitted") return false;
    return ticket.offeredAt === undefined || Date.now() - ticket.offeredAt < OFFER_MS;
  }

  validateMessage(item: SessionItem): void {
    if (item.type !== "user" || !item.id.startsWith(WAKE)) return;
    const row = this.tickets().find(t => t.sessionId === item.sessionId && t.messageId === item.id);
    if (!row || row.acquired || !this.valid(row)) throw new HostError("conflict", "Unity Editor 排队已取消或过期，请按需重新申请。");
  }

  request(sessionId: Id, action: Action, projectPath?: string) {
    const { store, sessions } = this.host;
    const context = caller(store, sessionId);
    if (!context || keepsAcceptance(currentMessagePurpose(store, sessionId)) || !inTurn(context.session.status) || sessions.inbox.isPaused(sessionId)) {
      throw new HostError("read_only", "请从原项目可写执行主会话的工作回合协调 Unity Editor。隔离验收沿用原验收队列。");
    }
    const rows = this.tickets();
    const queue = rows.filter(t => this.valid(t));
    const existing = queue.find(t => t.sessionId === sessionId);
    if (action === "cancel" || action === "release") {
      this.reconcile(rows, queue.filter(t => t.sessionId !== sessionId));
      return { state: "released" };
    }
    const project = editorProject(context.path, projectPath ?? existing?.project);
    if (existing && existing.project !== project) throw new HostError("conflict", "请先释放已占用的 Editor 或取消原排队。");
    if (action === "acquire" && !existing) {
      queue.push({ sessionId, assignment: context.assignment, project, acquired: false });
    }
    const lane = queue.filter(t => t.project === project);
    // A busy waiter has continued other work; do not block a ready requester behind it.
    const first = lane.find(t => t.acquired || t.messageId) ?? lane.find(t => t.sessionId === sessionId || !inTurn(store.getSession(t.sessionId)!.status));
    if (action === "acquire" && first?.sessionId === sessionId && !first.acquired) {
      queue[queue.indexOf(first)] = { sessionId, assignment: context.assignment, project, acquired: true,
        turnId: store.findItems(sessionId, "turn", { state: "running" }, { newest: true, limit: 1 })[0]?.id };
    }
    this.reconcile(rows, queue);
    const position = lane.findIndex(t => t.sessionId === sessionId) + 1;
    if (!position) return { state: lane.length ? "busy" : "available", project };
    if (queue.some(t => t.sessionId === sessionId && t.acquired)) return { state: "acquired", project, note: "仅协调参与排队的会话。请复核当前 Editor、版本和现场，操作结束恢复后 release。占用在本轮结束时失效。" };
    return { state: "queued", project, position, note: "继续独立工作或结束本轮等待自动通知。收到通知后重新 acquire，返回 acquired 前不要操作 Editor。不再需要请 cancel。" };
  }

  private reconcile(previous = this.tickets(), rows = previous.filter(row => this.valid(row))): void {
    const { store, sessions } = this.host;
    const seen = new Set(rows.filter(t => t.acquired || t.messageId).map(t => t.project)), notify: Ticket[] = [];
    for (const row of rows) {
      if (seen.has(row.project)) continue;
      // A queued worker may still be doing unrelated work. Its two minutes to claim begin when it can receive the message.
      if (inTurn(store.getSession(row.sessionId)!.status)) continue;
      seen.add(row.project);
      row.offeredAt = Date.now();
      row.messageId = WAKE + randomUUID();
      notify.push(row);
    }
    const next = JSON.stringify(rows);
    if (rows.length && next !== store.getKv(QUEUE)?.value) store.setKv(QUEUE, next);
    else if (!rows.length && previous.length) store.deleteKv(QUEUE);
    this.active = new Set(rows.map(row => row.sessionId));
    clearTimeout(this.timer);
    if (this.active.size) this.timer = setTimeout(() => this.schedule(), 15_000).unref();
    for (const old of previous) if (old.messageId && !rows.some(row => row.messageId === old.messageId)) {
      sessions.inbox.expire(old.messageId, "Unity Editor 排队已结束。");
    }
    for (const row of notify) {
      const text = "【Unity Editor 排队】已轮到本会话，请在 2 分钟内重新调用 unity_editor_slot(action=acquire) 核实。只有收到 acquired 后才可继续原授权范围的操作，结束恢复后 release。不再需要请 cancel。";
      void sessions.inbox.put(row.sessionId, text, undefined, row.messageId, { purpose: "work" }).catch(error => {
        if (!store.db.isOpen) return;
        this.host.log(`Unity Editor 排队通知未送达：${String(error)}`);
        const now = this.tickets();
        if (now.some(r => r.messageId === row.messageId)) this.reconcile(now, now.filter(r => r.messageId !== row.messageId && this.valid(r)));
      });
    }
  }
}
