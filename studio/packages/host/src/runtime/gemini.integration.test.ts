import { createServer } from "node:http";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { listenInStudioRange, removeTempDir } from "@amo-studio/testkit";
import { Store } from "../store/store.js";
import { StaticCredentialReader } from "./credentials.js";
import { ChannelRegistry } from "./channels.js";
import { GeminiAgent } from "./gemini.js";
import { AcpChatRuntime } from "./antigravity/antigravity-runtime.js";

it.runIf(process.env.AMO_TEST_GEMINI_CLI === "1")("runs the installed Gemini CLI against a local gateway and reloads history on model change", async () => {
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.headers["x-goog-api-key"] !== "local-key") return res.writeHead(401).end();
    let data = "";
    for await (const chunk of req) data += chunk;
    const path = req.url!.split("?")[0]!;
    const body = { candidates: [{ content: { role: "model", parts: [{ text: "local reply" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 1, totalTokenCount: 21 } };
    if (!path.endsWith(":streamGenerateContent")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    calls.push(`${path} ${JSON.parse(data).contents.length}`);
    res.writeHead(200, { "content-type": "text/event-stream" }).end(`data: ${JSON.stringify(body)}\n\n`);
  });
  const baseUrl = `http://127.0.0.1:${await listenInStudioRange(server)}`;
  const dir = mkdtempSync(join(tmpdir(), "amo-gemini-"));
  const store = new Store(join(dir, "test.db"));
  const credentials = new StaticCredentialReader({});
  const registry = new ChannelRegistry({ kv: store, builtins: [], credentials, codexProviders: {}, claudeProviders: {} });
  const channel = registry.create({ kind: "gemini", label: "test", baseUrl, model: "gemini-first", key: "local-key" });
  const runtime = new AcpChatRuntime({ dir, store, profiles: registry.profiles }, new GeminiAgent(dir, registry.geminiProviders, credentials));
  try {
    const path = join(dir, "workspace");
    mkdirSync(path);
    const workspace = store.addWorkspace({ name: "test", path });
    const task = store.createTask({ title: "test", workspaceId: workspace.id });
    const session = await runtime.startSession({ taskId: task.id, topicId: null, profileId: channel.id, workspace, text: "first" });
    const wait = async () => {
      await expect.poll(() => store.getSession(session.id)?.status, { timeout: 20_000 }).not.toBe("running");
      expect(store.listItems(session.id).filter((item) => item.type === "error")).toEqual([]);
    };
    await wait();
    await runtime.setOptions(session.id, { model: "gemini-second" });
    await runtime.sendMessage(session.id, "second");
    await wait();
    expect(calls).toEqual(["/v1beta/models/gemini-first:streamGenerateContent 1", "/v1beta/models/gemini-second:streamGenerateContent 3"]);
    expect(store.listItems(session.id).filter((item) => item.type === "agent")).toHaveLength(2);
    await expect(runtime.explainFile({ profileId: channel.id, model: "gemini-first" }, "text")).resolves.toBe("local reply");
  } finally {
    await runtime.closeAll();
    store.close();
    server.closeAllConnections();
    server.close();
    removeTempDir(dir);
  }
}, 90_000);
