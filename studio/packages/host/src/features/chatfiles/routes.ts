import type { HostService } from "../../service.js";
import { obj, route, type Route } from "../../http/route.js";

/** The HTTP routes of this feature (see protocol/src/api.ts for each route's request and response). */
export function chatFilesRoutes(service: HostService): Route[] {
  return [
    route("POST /api/fs/exists", ({ body }) => service.chatFiles.exists((body ?? {}) as never)),
    route("POST /api/sessions/:id/file-purpose", ({ params, body }) => service.chatFiles.filePurpose(params.id, obj(body))),
    route("POST /api/sessions/:id/file-purpose/delete", ({ params, body }) => service.chatFiles.deleteFilePurpose(params.id, obj(body))),
    route("POST /api/sessions/:id/change-purpose", ({ params, body }) => service.chatFiles.changePurpose(params.id, obj(body))),
  ];
}
