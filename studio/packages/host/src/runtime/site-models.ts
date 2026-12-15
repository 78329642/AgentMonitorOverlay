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
