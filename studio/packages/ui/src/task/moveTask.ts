import type { Task, TaskColumn } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";

/** Moving a card is never an acceptance. The Host also checks stale views. */
export function moveTask(link: HostLink, task: Task, column: TaskColumn) {
  return call(link, "PATCH /api/tasks/:id", { id: task.id }, { column });
}
