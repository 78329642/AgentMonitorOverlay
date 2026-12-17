import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { ModelProfile } from "@amo-studio/protocol";
import { mockCodexProvider, removeTempDir, startMockModel } from "@amo-studio/testkit";
import { Store } from "../../store/store.js";
import { HostService } from "../../service.js";
import { ChannelRegistry } from "../channels.js";
import { StaticCredentialReader } from "../credentials.js";
import type { CodexProviderDef } from "../profiles.js";
import { RuntimeRouter } from "../runtime.js";
import { CodexRuntime } from "./codex-runtime.js";
import { CodexServerManager } from "./server-manager.js";

// Inspect the HTTP body, not just turn/start: Codex can normalize both settings after accepting the RPC.
it("sends the selected effort and Fast tier to a local third-party Responses endpoint", async () => {
  const root = mkdtempSync(join(tmpdir(), "amo-codex-effort-"));
  const home = join(root, "codex-home");
  mkdirSync(home);
  const mock = await startMockModel();
  const { catalog: _catalog, ...provider } = mockCodexProvider(mock.baseUrl);
  const model = "mock-model";
  const codexOverrides = [{ model, efforts: ["low", "xhigh"], defaultEffort: "low", fast: true }];
  const profiles: ModelProfile[] = [{ id: "relay", label: "Local", runtime: "codex", provider: "relay", model, credentialId: "mock", codexOverrides }];
  const store = new Store(":memory:");
  const manager = new CodexServerManager({
    dataDir: join(root, "data"), profiles, credentials: new StaticCredentialReader({ mock: "mock-key" }), cwd: root,
    env: { CODEX_HOME: home, OPENAI_API_KEY: "", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" },
    portRange: [47940, 47949], providers: { relay: provider },
  });
  try {
    const runtime = new CodexRuntime({ store, servers: manager, profiles, sandbox: "read-only" });
    const workspace = store.addWorkspace({ path: root, name: "local" });
    const taskId = store.createTask({ title: "test", workspaceId: workspace.id }).id;
    const session = await runtime.startSession({ taskId, topicId: null, profileId: "relay", workspace, text: "wire-check", options: { model, effort: "xhigh", fast: true } });
    const request = (text: string) => mock.requests.find(r => r.lastUserText.includes(text))?.body;
    await expect.poll(() => !!request("wire-check"), { timeout: 10000 }).toBe(true);
    await expect.poll(() => store.getSession(session.id)?.status, { timeout: 20000 }).toBe("idle");
    const body = request("wire-check");
    expect({ model: body?.model, reasoning: body?.reasoning, tier: body?.service_tier }).toMatchObject({ model, reasoning: { effort: "xhigh" }, tier: "priority" });
    await runtime.setOptions(session.id, { model, effort: "low", fast: false });
    await runtime.sendMessage(session.id, "standard-check");
    await expect.poll(() => !!request("standard-check"), { timeout: 10000 }).toBe(true);
    const standard = request("standard-check");
    expect(standard?.reasoning).toMatchObject({ effort: "low" });
    expect([undefined, "default"]).toContain(standard?.service_tier);
  } finally {
    await manager.stopAll();
    store.close();
    await mock.close();
    removeTempDir(root);
  }
}, 35000);

it("loads a remote Dxx model into the real app-server before returning refreshed choices", async () => {
  const root = mkdtempSync(join(tmpdir(), "amo-codex-dxx-model-"));
  const home = join(root, "codex-home");
  mkdirSync(home);
  const store = new Store(":memory:");
  const credentials = new StaticCredentialReader({});
  const providers: Record<string, CodexProviderDef> = {};
  const channels = new ChannelRegistry({ kv: store, credentials, codexProviders: providers, claudeProviders: {}, builtins: [] });
  const channel = channels.create({ kind: "codex", label: "GPT-DXX", baseUrl: "https://gorilla-api.dxxapi.com", key: "mock-key" });
  const models = ["gpt-6.3-astra", "gpt-99.3-astra", "gpt-image-2"];
  const manager = new CodexServerManager({
    dataDir: join(root, "data"), profiles: channels.profiles, credentials, cwd: root, providers,
    env: { CODEX_HOME: home, HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" },
    portRange: [47940, 47949],
  });
  const native = new CodexRuntime({ store, servers: manager, profiles: channels.profiles, sandbox: "read-only" });
  const runtime = new RuntimeRouter(store, channels.profiles, { codex: native });
  let opening: ReturnType<typeof manager.ensure> | undefined;
  const host = new HostService(store, runtime, channels.profiles, { channels, restartProfileServer: async (id, save) => {
    const closing = manager.stop(id, () => {
      native.invalidateModelCache(id);
      save?.();
    });
    opening = manager.ensure(id);
    await closing;
    return true;
  } });
  const fetchCatalogue = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: models.map(id => ({ id })) }));
  try {
    const before = await manager.ensure(channel.id);
    expect((await host.config.choices(channel.id)).models.map(model => model.id)).not.toContain("gpt-99.3-astra");
    const refreshed = await host.config.choices(channel.id, true);
    expect(await opening).not.toBe(before);
    expect(refreshed.models).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "gpt-6.3-astra", efforts: expect.arrayContaining(["high"]) }),
      expect.objectContaining({ id: "gpt-99.3-astra", efforts: expect.arrayContaining(["high"]) }),
    ]));
    expect(refreshed.models.map(model => model.id)).not.toContain("gpt-image-2");
    expect(refreshed.models.find(model => model.id === "gpt-99.3-astra")?.fast).toBeUndefined();
  } finally {
    fetchCatalogue.mockRestore();
    await manager.stopAll();
    store.close();
    removeTempDir(root);
  }
}, 35000);
