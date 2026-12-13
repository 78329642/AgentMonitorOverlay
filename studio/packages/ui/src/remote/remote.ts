import type { Task } from "@amo-studio/protocol";

// Historical copies are rendered from the local database. Never queue work or ask a retired endpoint for state.
export interface CopyStatus { state: "revoked" | "offline"; name: string; label: string; blocked: string }
export function copyStatus(task: Task): CopyStatus | null {
  return task.remote ? { state: "revoked", name: task.remote.name, label: "历史副本", blocked: "旧远程会话仅供查看，不能再发消息。" } : null;
}
