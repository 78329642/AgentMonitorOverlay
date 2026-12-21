import type { Id, Session } from "@amo-studio/protocol";
import type { Store } from "./store.js";

/** Keep the original executor across peer replies. listSessions is ordered by creation time, not last activity. */
export function executionOwner(store: Store, taskId: Id): Session | undefined {
  return store.listSessions({ taskId }).find((s) => s.kind === "main" && !s.parentId && !s.startedBy &&
    !s.archivedAt && !s.holderRetired && !s.botLeadTerm && s.writer !== "archived" && s.runtime !== "remote");
}
