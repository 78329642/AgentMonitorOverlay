import type { TodoItem } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { removeById, upsertById, useLiveResource } from "../host/live.js";

/** Whole-picture todos, kept live (also used for scheduler proposals on the board). */
export function useTodos(link: HostLink) {
  const [todos] = useLiveResource<readonly TodoItem[]>(
    {
      load: () => call(link, "GET /api/todos"),
      initial: [],
      onEvent: (cur, e) => (e.type === "todo.upserted" ? upsertById(cur, e.todo) : e.type === "todo.removed" ? removeById(cur, e.todoId) : cur),
    },
    [link],
  );
  return { todos };
}
