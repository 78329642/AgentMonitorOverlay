// A DSH channel's 从网址读取 (2026-10-19): the model names a relay lists. Relays answer the OpenAI-style listing at
// {baseUrl}/v1/models (New API, Sub2API) or, for an address already ending in /v1, at {baseUrl}/models; the key goes
// both ways relays accept it. The picker only needs names; image dispatch also needs the advertised input types.

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** A relay may allow Messages but forbid model discovery. Distinguish that from a transient outage. */
export class ModelListingError extends Error {
  constructor(message: string, readonly unavailable: boolean) { super(message); }
}

export async function listSiteModels(baseUrl: string, key: string, timeoutMs = 10_000): Promise<string[]> {
  return [...(await siteModelInputs(baseUrl, key, timeoutMs)).keys()];
}

/** Read all pages before replacing the Codex channel's model lists. */
export async function listChannelCatalogue(baseUrl: string, key: string, auth: "bearer" | "x-api-key" | "gemini" = "bearer"): Promise<string[]> {
  const base = new URL(baseUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error("渠道网址必须是 HTTP 或 HTTPS 地址，且不能包含用户名或密码");
  const path = trimSlash(base.pathname);
  const gemini = auth === "gemini";
  const paths = gemini ? [`${path.replace(/\/v1(?:beta)?$/i, "")}/v1beta/models`] : /\/models$/.test(path) ? [path] : /\/v\d+$/.test(path) ? [`${path}/models`] : [`${path}/v1/models`, `${path}/models`];
  const headers: Record<string, string> = gemini ? { "x-goog-api-key": key } : auth === "x-api-key" ? { "anthropic-version": "2023-06-01", "x-api-key": key } : { authorization: `Bearer ${key}` };
  const signal = AbortSignal.timeout(15_000);
  let problem = "渠道没有返回模型列表";
  for (const pathname of paths) {
    const endpoint = new URL(base);
    endpoint.pathname = pathname;
    const models = new Set<string>();
    const cursors = new Set<string>();
    for (;;) {
      const response = await fetch(endpoint, { headers, redirect: "error", signal }).catch(() => null);
      if (!response) throw new Error(signal.aborted ? "拉取型号超时，请重试" : "无法连接渠道的模型接口，请检查网址和网络");
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) throw new Error(`渠道认证失败（${response.status}），请检查 API Key 和权限`);
        problem = `模型接口返回 HTTP ${response.status}`;
        if (cursors.size) throw new Error(problem);
        break;
      }
      const page = await response.json().catch(() => null) as {
        data?: unknown; models?: unknown; has_more?: boolean; last_id?: unknown; nextPageToken?: unknown;
      } | null;
      if (signal.aborted) throw new Error("拉取型号超时，请重试");
      const entries = page?.data ?? page?.models;
      if (!Array.isArray(entries)) {
        problem = "渠道没有返回模型列表";
        if (cursors.size) throw new Error(problem);
        break;
      }
      let lastId: string | undefined;
      for (const entry of entries) {
        if (gemini && Array.isArray(entry?.supportedGenerationMethods) && !entry.supportedGenerationMethods.includes("generateContent")) continue;
        const raw = typeof entry === "string" ? entry : entry?.id ?? entry?.name;
        const id = gemini && typeof raw === "string" ? raw.replace(/^models\//, "") : raw;
        if (typeof id !== "string" || !/^[\w.:+@\-[\]/]{1,200}$/.test(id) || id === key || (key.length >= 16 && id.includes(key))) continue;
        lastId = id;
        models.add(id);
      }
      if (gemini ? !page?.nextPageToken : page?.has_more !== true) {
        if (models.size) return [...models];
        problem = "渠道返回了空的模型列表";
        if (cursors.size) throw new Error(problem);
        break;
      }
      const cursor = gemini ? page?.nextPageToken : page?.last_id ?? lastId;
      if (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 100) throw new Error("渠道的模型列表分页无效");
      cursors.add(cursor);
      endpoint.searchParams.set(gemini ? "pageToken" : "after_id", cursor);
    }
  }
  throw new Error(problem);
}

/** No declaration is different from an explicitly text-only model. Never forward credentials to a redirect. */
export async function siteModelInputs(baseUrl: string, key: string, timeoutMs = 10_000, signal?: AbortSignal): Promise<Map<string, boolean | undefined>> {
  const base = trimSlash(baseUrl);
  const urls = /\/v1$/.test(base) ? [`${base}/models`] : [`${base}/v1/models`, `${base}/models`];
  let last = "";
  let unavailable = false;
  for (const url of urls) {
    let res: Response;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      res = await fetch(url, { headers: { authorization: `Bearer ${key}`, "x-api-key": key, "anthropic-version": "2023-06-01" }, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (err) {
      signal?.throwIfAborted();
      unavailable = true;
      last = `连不上 ${url}：${err instanceof Error ? err.message : String(err)}`;
      continue;
    }
    if (!res.ok) {
      last = `${url} 回答 ${res.status}`;
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 429 || res.status >= 500) unavailable = true;
      if (res.status === 429) break;
      continue;
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      last = `${url} 回的不是 JSON`;
      continue;
    }
    const listing = body as { data?: unknown; models?: unknown } | null;
    const list = listing?.data ?? listing?.models;
    if (!Array.isArray(list)) {
      last = `${url} 的回答里没有模型列表`;
      continue;
    }
    const inputs = new Map<string, boolean | undefined>();
    for (const item of list) {
      const name = typeof item === "string" ? item : item?.id ?? item?.name;
      if (typeof name !== "string" || !name || /\s/.test(name)) continue;
      const types = item?.input_modalities ?? item?.architecture?.input_modalities ?? item?.inputModalities;
      const image = Array.isArray(types) && types.includes("image") ? true : Array.isArray(types) && types.includes("text") ? false : undefined;
      inputs.set(name, image ?? inputs.get(name));
    }
    return inputs;
  }
  throw new ModelListingError(last.replaceAll(key, "<key>") || "没读到模型列表", unavailable);
}
