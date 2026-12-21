import type { Task, TaskColumn } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";

/** Bind the gesture to the report shown when the user moved the card. */
export function moveTask(link: HostLink, task: Task, column: TaskColumn) {
  const delivery = task.finalDelivery;
  const resultId = delivery?.pendingId ?? delivery?.reopenedId;
  if (column === "done" && delivery?.mode === "delivery" && resultId) {
    return call(link, "POST /api/tasks/:id/workflow/manual-complete", { id: task.id }, { resultId });
  }
  return call(link, "PATCH /api/tasks/:id", { id: task.id }, { column });
}
