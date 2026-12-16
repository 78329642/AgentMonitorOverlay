import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { HostEvent } from "@amo-studio/protocol";
import { HostError } from "../core/shared.js";
import { EncodedJsonReply, FileReply, JsonReply, untypedRoute } from "../http/route.js";
import { HOST_BRIDGE_VERSION, type ApiReply, type ApiRequest, type Binding, type ToHost, type ToRuntime } from "../http/runtime-bridge.js";
import { HostPortInUseError, startDesktopServer, type HostServer } from "./server.js";

// Replaceable HTTP / WebSocket process. Never opens studio.db or starts a model process.
let server: HostServer | undefined;
let sequence = 0;
const pending = new Map<number, (result: ApiReply) => void>();
const subscriptions = new Map<number, (event: HostEvent) => void>();

function send(message: ToRuntime) {
  if (!process.connected) process.exit(1);
  process.send!(message, (error: Error | null) => { if (error) process.exit(1); });
}

async function call(request: ApiRequest) {
  const id = ++sequence;
  const result = await new Promise<ApiReply>((resolve) => {
    pending.set(id, resolve);
    send({ type: "request", id, request });
  });
  if (result.kind === "error") throw new HostError(result.code, result.message, result.details);
  return result;
}

// Legacy callers can still use the desktop URL. New agents always use the Runtime's stable port.
async function forwardMcp(port: number, req: IncomingMessage, res: ServerResponse, body: unknown) {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const headers = { ...req.headers };
  for (const key of ["host", "connection", "transfer-encoding", "content-length", "upgrade"]) delete headers[key];
  if (payload) headers["content-length"] = String(payload.length);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const upstream = request({ hostname: "127.0.0.1", port, path: "/mcp", method: req.method, headers }, resolve);
    upstream.on("error", reject);
    res.once("close", () => upstream.destroy());
    upstream.end(payload);
  });
  res.writeHead(response.statusCode ?? 502, response.headers);
  await pipeline(response, res);
}

async function bind(binding: Binding) {
  const routes = binding.routes.map(({ method, path, ...options }, route) =>
    untypedRoute(method, path, async (ctx) => {
      const reply = await call({ kind: "invoke", route, ctx: { ...ctx, query: ctx.query.toString() } });
      switch (reply.kind) {
        case "file": return new FileReply(reply.file.path, reply.file.mime, reply.file.options);
        case "encoded": return new EncodedJsonReply(reply.data);
        case "json": return reply.status === 200 ? reply.value : new JsonReply(reply.status, reply.value);
        default: throw new Error("Unexpected Runtime response");
      }
    }, options));
  return startDesktopServer(binding, {
    routes,
    invoke: async (route, ctx) => route.handle(ctx),
    async devUiDir() {
      const reply = await call({ kind: "ui" });
      if (reply.kind !== "ui") throw new Error("Unexpected UI directory response");
      return reply.dir;
    },
    mcp: (req, res, body) => forwardMcp(binding.mcpPort, req, res, body),
    subscribe(since, emit) {
      const id = ++sequence;
      subscriptions.set(id, emit);
      send({ type: "subscribe", id, since });
      return () => { subscriptions.delete(id); send({ type: "unsubscribe", id }); };
    },
    log: (line) => console.log(line),
  });
}

async function receive(message: ToHost) {
  switch (message.type) {
    case "bind":
      server = await bind(message.binding);
      send({ type: "bound", port: server.port });
      break;
    case "pause":
      if (!server?.canDetach()) return send({ type: "busy" });
      await server.close();
      server = undefined;
      send({ type: "paused" });
      break;
    case "reply":
      pending.get(message.id)?.(message.reply);
      pending.delete(message.id);
      break;
    case "event":
      subscriptions.get(message.id)?.(message.event);
      break;
  }
}

process.on("disconnect", () => process.exit(0));
process.on("message", (message: ToHost) => {
  void receive(message).catch((error) => send({ type: "failed", message: String(error), occupied: error instanceof HostPortInUseError }));
});
send({ type: "ready", version: HOST_BRIDGE_VERSION });
