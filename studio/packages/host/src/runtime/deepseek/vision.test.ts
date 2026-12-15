import { inflateSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { DeepSeekVision, knownImageInput, visionChallenge, type VisionChannel } from "./vision.js";
import { listSiteModels } from "../site-models.js";

const channel: VisionChannel = { id: "test", key: "relay-test", baseUrl: "https://relay.example/anthropic", models: ["alias", "relay/deepseek-v4-pro", "relay/deepseek-flash"] };
const signal = new AbortController().signal;
const answer = (text: string) => Response.json({ content: [{ type: "text", text }] });
const catalog = () => Response.json({ data: [{ id: "alias" }, { id: "relay/deepseek-v4-pro", input_modalities: ["text"] }, "relay/deepseek-flash"] });
afterEach(() => { vi.restoreAllMocks(); });

// Independently read the generated PNG's middle scanline so the test cannot pass by guessing the prompt.
function stripes(base64: string): string {
  const png = Buffer.from(base64, "base64"), width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  expect(png.toString("ascii", 37, 41)).toBe("IDAT");
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const colors: Record<string, string> = { ff0000: "R", "00ff00": "G", "0000ff": "B", ffff00: "Y" };
  return Array.from({ length: 5 }, (_, i) => {
    const offset = (width * 3 + 1) * Math.floor(height / 2) + 1 + (i + 0.5) * width / 5 * 3;
    return colors[raw.subarray(offset, offset + 3).toString("hex")];
  }).join("");
}

it("prefers declared input types over names, preserves the model picker, and avoids guessing arbitrary Flash names", async () => {
  const data = [{ id: "relay/deepseek-flash", input_modalities: ["text"] }, { id: "alias", architecture: { input_modalities: ["text", "image"] } }, "alias", { name: "b" }, null];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data }));
  const vision = new DeepSeekVision();
  expect(await vision.supports(channel, "relay/deepseek-flash", signal)).toBe(false);
  expect(await vision.assistant(channel, "relay/deepseek-v4-pro", signal)).toBe("alias");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(knownImageInput("vendor/DeepSeek-V4.1-Flash")).toBe(true);
  expect(knownImageInput("deepseek-v4-flash")).toBe(false);
  expect(knownImageInput("text-flash")).toBeUndefined();
  expect(await listSiteModels(channel.baseUrl, channel.key)).toEqual(["relay/deepseek-flash", "alias", "b"]);
});

it("probes an unknown alias once with generated pixels, shares in-flight work, and scopes cache by URL, key and models", async () => {
  const vision = new DeepSeekVision();
  const probes: string[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url).endsWith("/models")) return catalog();
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: "alias", max_tokens: 64 });
    expect(body.tools).toBeUndefined();
    expect(body.messages).toHaveLength(1);
    const result = stripes(body.messages[0].content[0].source.data);
    expect(result).toMatch(/^[RGBY]{5}$/);
    probes.push(String(url));
    return answer(result);
  });
  const challenge = visionChallenge();
  expect(stripes(challenge.image.data)).toBe(challenge.answer);
  const run = (c: VisionChannel) => vision.supports(c, "alias", signal);
  expect(await Promise.all([run(channel), run(channel)])).toEqual([true, true]);
  expect(await run(channel)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
  await run({ ...channel, key: "other" });
  await run({ ...channel, models: ["alias"] });
  await run({ ...channel, baseUrl: "https://other.example/v1/" });
  expect(probes).toHaveLength(4);
  expect(probes.at(-1)).toBe("https://other.example/v1/messages");
});

it("does not confuse a text-only 200 with vision, does not cache outages and hides credentials", async () => {
  const vision = new DeepSeekVision();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(catalog())
    .mockResolvedValueOnce(Response.json({ error: { message: "relay-test" } }, { status: 429 }))
    .mockResolvedValueOnce(answer("NONE"));
  await expect(vision.supports(channel, "alias", signal)).rejects.toThrow(/HTTP 429/);
  expect(vision.cached(channel, "alias")).toBeUndefined();
  expect(await vision.assistant(channel, "alias", signal)).toBe("relay/deepseek-flash");
  expect(vision.cached(channel, "alias")).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(3);
  fetch.mockResolvedValueOnce(Response.json({ error: { message: "relay-test" } }, { status: 403 }));
  await expect(vision.describe(channel, "alias", [visionChallenge().image], "看图", signal)).rejects.toThrow(/^((?!relay-test).)*HTTP 403((?!relay-test).)*$/);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("does not fall through to a different channel even if another relay has a known Flash", async () => {
  const vision = new DeepSeekVision();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(catalog()).mockResolvedValueOnce(Response.json({ data: [{ id: "pro", input_modalities: ["text"] }] }));
  expect(await vision.assistant(channel, "relay/deepseek-v4-pro", signal)).toBe("relay/deepseek-flash");
  const isolated = { ...channel, id: "other", baseUrl: "https://isolated.example", models: ["pro"] };
  await expect(vision.describe(isolated, "pro", [visionChallenge().image], "问题", signal)).rejects.toThrow(/没有找到可用的视觉型号/);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([url]) => String(url).endsWith("/models"))).toBe(true);
});

it("does not invent a default Flash when the actual relay catalog only lists Pro", async () => {
  const vision = new DeepSeekVision();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ data: ["deepseek-v4-pro"] }));
  const c = { ...channel, models: ["deepseek-flash", "deepseek-v4-pro"], implicitModels: true };
  expect(await vision.assistant(c, "deepseek-v4-pro", signal)).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("uses explicitly listed Flash when the relay restricts model discovery, without sending a probe", async () => {
  const vision = new DeepSeekVision();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("forbidden", { status: 403 }));
  expect(await vision.supports(channel, "relay/deepseek-flash", signal)).toBe(true);
  expect(await vision.assistant(channel, "relay/deepseek-v4-pro", signal)).toBe("relay/deepseek-flash");
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([channel.baseUrl + "/v1/models", channel.baseUrl + "/models"]);
});

it("never redirects an image because the model listing timed out or was rate limited", async () => {
  const vision = new DeepSeekVision();
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("busy", { status: 429 }));
  const fallback = { ...channel, id: "fallback", baseUrl: "https://fallback.example" };
  await expect(vision.describe({ ...channel, models: ["deepseek-v4-pro"] }, "deepseek-v4-pro", [visionChallenge().image], "问题", signal, { fallback, validate: () => undefined })).rejects.toThrow(/暂时不可用/);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("does not move images to a backup for a rate limit or a revoked permission", async () => {
  const vision = new DeepSeekVision();
  const fallback = { ...channel, id: "fallback", baseUrl: "https://fallback.example" };
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(catalog()).mockResolvedValueOnce(Response.json({ error: { message: "try later" } }, { status: 429 }));
  const validate = vi.fn();
  await expect(vision.describe(channel, "relay/deepseek-v4-pro", [visionChallenge().image], "问题", signal, { fallback, validate })).rejects.toThrow(/429/);
  expect(fetch.mock.calls.every(([url]) => String(url).startsWith(channel.baseUrl))).toBe(true);
  const textOnly = { ...channel, id: "t", models: ["deepseek-v4-pro"] };
  fetch.mockResolvedValueOnce(Response.json({ data: ["deepseek-v4-pro"] })).mockResolvedValueOnce(catalog());
  validate.mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw new Error("已撤销"); });
  await expect(vision.describe(textOnly, "deepseek-v4-pro", [visionChallenge().image], "问题", signal, { fallback, validate })).rejects.toThrow(/已撤销/);
  expect(fetch.mock.calls.slice(2).map(([url]) => url)).toEqual([channel.baseUrl + "/v1/models", fallback.baseUrl + "/v1/models"]);
});

it("never puts the user's whole prompt or channel key in a fallback request", async () => {
  const vision = new DeepSeekVision();
  const fallback = { ...channel, id: "fallback", key: "independent-key", baseUrl: "https://fallback.example" };
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ data: ["deepseek-v4-pro"] })).mockResolvedValueOnce(catalog()).mockResolvedValueOnce(answer("白色"));
  const text = await vision.describe({ ...channel, models: ["deepseek-v4-pro"] }, "deepseek-v4-pro", [visionChallenge().image], "private-user-text", signal, { fallback, validate: () => undefined });
  expect(text).toContain("备用渠道");
  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe("https://fallback.example/v1/messages");
  expect(new Headers(init?.headers).get("x-api-key")).toBe("independent-key");
  expect(String(init?.body)).not.toContain("private-user-text");
  expect(String(init?.body)).not.toContain(channel.key);
});
