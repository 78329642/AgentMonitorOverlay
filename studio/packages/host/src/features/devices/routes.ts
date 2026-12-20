import type { HostService } from "../../service.js";
import { route, type Route } from "../../http/route.js";

export function deviceRoutes(service: HostService): Route[] {
  return [
    route("POST /api/devices/reading", ({body})=>service.devices.reading(body)),
    route("GET /api/devices", () => service.devices.state()),
    route("POST /api/devices", ({ body }) => service.devices.configure(body)),
    route("POST /api/devices/command", ({ body }) => service.devices.command(body)),
  ];
}
