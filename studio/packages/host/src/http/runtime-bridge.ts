import type { HostEvent } from "@amo-studio/protocol";
import type { HostError } from "../core/shared.js";
import type { DesktopOptions } from "../desktop/server.js";
import type { FileReply, RouteContext, RouteOptions } from "./route.js";

// Only the inherited parent/child IPC channel carries these messages. The agents' MCP token
// cannot open this channel. Advanced serialization preserves raw uploads and file buffers.
export const HOST_BRIDGE_VERSION = 1;
export type Binding = Omit<DesktopOptions, "extraRoutes"> & {
  mcpPort: number;
  // Older resident runtimes only describe the path. Wildcard routes also need the original captures and their names.
  routes: (RouteOptions & { method: string; path: string; matcher?: { source: string; flags: string; keys: string[] } })[];
};
export type ApiRequest =
  | { kind: "ui" }
  | { kind: "invoke"; route: number; ctx: Omit<RouteContext, "query"> & { query: string } };
export type ApiReply =
  | { kind: "ui"; dir?: string | null }
  | { kind: "file"; file: Pick<FileReply, "path" | "mime" | "options"> }
  | { kind: "json"; status: number; value: unknown }
  | { kind: "encoded"; data: Uint8Array }
  | { kind: "error"; message: string; code: HostError["code"]; details?: HostError["details"] };
export type ToRuntime =
  | { type: "ready"; version: number }
  | { type: "bound"; port: number }
  | { type: "busy" | "paused" }
  | { type: "failed"; message: string; occupied: boolean }
  | { type: "request"; id: number; request: ApiRequest }
  | { type: "subscribe"; id: number; since: number }
  | { type: "unsubscribe"; id: number };
export type ToHost =
  | { type: "bind"; binding: Binding }
  | { type: "pause" }
  | { type: "reply"; id: number; reply: ApiReply }
  | { type: "event"; id: number; event: HostEvent };
