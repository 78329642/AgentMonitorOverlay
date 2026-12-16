import type { TopicMemoryOptions, TopicMemoryAction, MemoryKind } from "@amo-studio/protocol";
import type { HostService } from "../../service.js";
import { obj, route, type Route } from "../../http/route.js";

export function topicMemoryRoutes(service: HostService): Route[] {
  return [
    route("GET /api/settings/topic-memory", ({ query }) => service.topicMemory.preferences(query.get("topicId"))),
    route("PUT /api/settings/topic-memory", ({ body }) => {
      const input = obj(body);
      return service.topicMemory.configure(input.topicId as string | null, input.options as TopicMemoryOptions | null);
    }),
    route("GET /api/topics/:id/memory", ({ params, query }) => service.topicMemory.view(params.id!, {
      history: query.get("history") === "1", offset: Number(query.get("offset")), q: query.get("q") ?? "", kind: query.get("kind") as MemoryKind | undefined,
    })),
    route("POST /api/topics/:id/memory", ({ params, body }) => service.topicMemory.change(params.id!, obj(body) as unknown as TopicMemoryAction)),
  ];
}
