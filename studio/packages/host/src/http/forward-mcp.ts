import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";

// Forward once. A broken connection after a write is never evidence that retrying it is safe.
export async function forwardMcp(port: number, req: IncomingMessage, res: ServerResponse, body: unknown) {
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
