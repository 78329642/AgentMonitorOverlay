import { useEffect, useMemo, useState } from "react";
import type { HostEvent, SessionItem } from "@amo-studio/protocol";
import { call, type HostLink } from "./client.js";
import { onHostEvent, onHostReconnect } from "./events.js";

// Items of one session, kept live from the Host event bus. While an agent message streams, the stored markdown stays
// empty and deltas accumulate here; the final text arrives with item.updated.

function streamingText(item: SessionItem): string | undefined {
  if (item.type === "agent" && item.streaming) return item.markdown;
  if (item.type === "reasoning" && item.streaming) return item.text;
  if (item.type === "tool" && item.status === "running") return item.detail ?? "";
}

function appendText(item: SessionItem, append: string): SessionItem {
  if (!append) return item;
  if (item.type === "agent" && item.streaming) return { ...item, markdown: item.markdown + append };
  if (item.type === "reasoning" && item.streaming) return { ...item, text: item.text + append };
  if (item.type === "tool" && item.status === "running") return { ...item, detail: (item.detail ?? "") + append };
  return item;
}

function applyDeltas(items: readonly SessionItem[], pending: ReadonlyMap<string, string>): readonly SessionItem[] {
  let next: SessionItem[] | undefined;
  for (const [i, item] of items.entries()) {
    const append = pending.get(item.id);
    if (!append) continue;
    const updated = appendText(item, append);
    if (updated !== item) (next ??= items.slice())[i] = updated;
  }
  return next ?? items;
}

export function applyItemEvent(items: readonly SessionItem[], e: HostEvent, sessionId: string): readonly SessionItem[] {
  switch (e.type) {
    case "item.appended":
      if (e.item.sessionId !== sessionId || items.some((i) => i.id === e.item.id)) return items;
      return [...items, e.item].sort((a, b) => a.seq - b.seq);
    case "item.updated": {
      if (e.item.sessionId !== sessionId) return items;
      const i = items.findIndex((item) => item.id === e.item.id);
      if (i < 0 || items[i] === e.item) return items;
      const next = items.slice();
      next[i] = e.item;
      return next;
    }
    case "item.delta":
      return e.sessionId === sessionId && e.append ? applyDeltas(items, new Map([[e.itemId, e.append]])) : items;
    default:
      return items;
  }
}

const emptyItems: readonly SessionItem[] = [];
const DELTA_INTERVAL_MS = 16;
export const HISTORY_PAGE_SIZE = 500;

export interface EarlierItems {
  loading: boolean;
  error?: string;
  load(beforePublish: () => void, untilId?: string): void;
}

interface HistoryPages {
  size: number;
  read(before: number): Promise<readonly SessionItem[]>;
  keep?: string;
}

function mergeHistory(older: readonly SessionItem[], current: readonly SessionItem[]) {
  // The first tail may also contain much older pending approvals. Keep their live state.
  const known = new Set(current.map(row => row.id));
  return [...older.filter(row => !known.has(row.id)), ...current].sort((a, b) => a.seq - b.seq);
}

/** Keep Review available for edits older than the visible transcript without fetching all message bodies. */
export function useReviewItems(link: HostLink, sessionId: string | null, items: readonly SessionItem[]) {
  const { url, token } = link;
  const [edits, setEdits] = useState<readonly SessionItem[]>(emptyItems);
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    const read = () => void call({ url, token }, "GET /api/sessions/:id/items", { id: sessionId }, undefined, { edits: "1" })
      .then(rows => { if (!cancelled) setEdits(rows); })
      .catch(() => { if (!cancelled) setEdits(emptyItems); });
    read();
    const off = onHostReconnect(read);
    return () => { cancelled = true; off(); };
  }, [sessionId, url, token]);
  return useMemo(() => sessionId && edits[0]?.sessionId === sessionId ? mergeHistory(edits, items) : items, [sessionId, edits, items]);
}

/** A fetch only has persisted text. Keep an observed prefix while the same item is still streaming. */
function restoreStreamingText(fetched: readonly SessionItem[], current: readonly SessionItem[]): readonly SessionItem[] {
  const previous = new Map(current.map((item) => [item.id, item]));
  return fetched.map((item) => {
    const prior = previous.get(item.id);
    if (!prior || prior.type !== item.type) return item;
    const stored = streamingText(item);
    const live = streamingText(prior);
    return stored !== undefined && live?.startsWith(stored) ? appendText(item, live.slice(stored.length)) : item;
  });
}

/** One renderer subscription. The timer starts at the first delta, so a sustained stream still gets published. */
export function subscribeSessionItems(
  sessionId: string,
  readItems: () => Promise<readonly SessionItem[]>,
  publish: (items: readonly SessionItem[], earlier?: EarlierItems) => void,
  onError: (error: string) => void,
  pages?: HistoryPages,
): () => void {
  let items = emptyItems;
  let cancelled = false;
  let loaded = false;
  let reads = 0;
  let before: number | undefined;
  let earlier: EarlierItems | undefined;
  const cursor = (rows: readonly SessionItem[]) => {
    const first = pages && rows.at(-pages.size);
    return first && first.seq > 1 ? first.seq : undefined;
  };
  // Do not lose a change to a row whose page is currently in flight.
  let updates: Map<string, SessionItem> | undefined;
  const loadEarlier = async (beforePublish: () => void, untilId?: string) => {
    if (!pages || !loaded || !before || earlier?.loading) return;
    const read = reads;
    let boundary: number | undefined = before;
    earlier = { loading: true, load: loadEarlier };
    publish(items, earlier);
    updates = new Map();
    try {
      const chunks: (readonly SessionItem[])[] = [];
      do {
        const page = await pages.read(boundary);
        if (cancelled || read !== reads) return;
        if (page.length && page.at(-1)!.seq >= boundary) throw new Error("请更新后台后重试。");
        chunks.push(page);
        boundary = cursor(page);
        if (!untilId || page.some(row => row.id === untilId)) break;
      } while (boundary);
      const older = chunks.reverse().flat().map(row => updates?.get(row.id) ?? row);
      before = boundary;
      earlier = before ? { loading: false, load: loadEarlier } : undefined;
      beforePublish();
      items = mergeHistory(older, items);
      publish(items, earlier);
    } catch (error) {
      if (cancelled || read !== reads) return;
      earlier = { loading: false, load: loadEarlier, error: error instanceof Error ? error.message : String(error) };
      publish(items, earlier);
    } finally {
      if (read === reads) updates = undefined;
    }
  };
  const buffered: Array<HostEvent | Map<string, string>> = [];
  let pending = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = (next: readonly SessionItem[]) => {
    if (next === items) return;
    items = next;
    publish(items, earlier);
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!pending.size) return;
    const batch = pending;
    pending = new Map();
    if (loaded) update(applyDeltas(items, batch));
    else buffered.push(batch);
  };
  const load = () => {
    flush();
    loaded = false;
    const read = ++reads;
    updates = undefined;
    void readItems().then(async (fetched) => {
      if (cancelled || read !== reads) return;
      // On back/bookmark navigation include the target before the first layout. On reconnect
      // refresh the displayed range, so a reader halfway up doesn't jump to the latest page.
      let boundary = cursor(fetched);
      const keep = items.length ? undefined : pages?.keep;
      let missing = keep && !fetched.some(row => row.id === keep);
      const chunks: (readonly SessionItem[])[] = [];
      while (pages && boundary && (missing || (items.length && (!before || boundary > before)))) {
        const page = await pages.read(boundary);
        if (cancelled || read !== reads) return;
        if (page.length && page.at(-1)!.seq >= boundary) break;
        chunks.push(page);
        boundary = cursor(page);
        if (missing) missing = !page.some(row => row.id === keep);
      }
      if (chunks.length) fetched = mergeHistory(chunks.reverse().flat(), fetched);
      before = boundary;
      earlier = before ? { loading: false, load: loadEarlier } : undefined;
      flush();
      let next = items.length ? restoreStreamingText(fetched, items) : fetched;
      for (const event of buffered.splice(0)) {
        next = event instanceof Map ? applyDeltas(next, event) : applyItemEvent(next, event, sessionId);
      }
      loaded = true;
      update(next);
    }).catch((err: unknown) => {
      if (!cancelled && read === reads) onError(err instanceof Error ? err.message : String(err));
    });
  };
  // Subscribe before loading so nothing between the fetch and the subscription is lost.
  const offEvent = onHostEvent((event) => {
    switch (event.type) {
      case "items.reloaded":
        if (event.sessionId === sessionId) load();
        return;
      case "session.upserted":
        if (event.session.id === sessionId) flush();
        return;
      case "item.delta":
        if (event.sessionId !== sessionId || !event.append) return;
        pending.set(event.itemId, (pending.get(event.itemId) ?? "") + event.append);
        if (loaded) timer ??= setTimeout(flush, DELTA_INTERVAL_MS);
        return;
      case "item.appended":
      case "item.updated":
        if (event.item.sessionId !== sessionId) return;
        if (event.type === "item.updated") updates?.set(event.item.id, event.item);
        flush();
        if (!loaded) buffered.push(event);
        else update(applyItemEvent(items, event, sessionId));
        return;
    }
  });
  const offReconnect = onHostReconnect(load);
  load();
  return () => {
    cancelled = true;
    clearTimeout(timer);
    offEvent();
    offReconnect();
  };
}

/** `tail`: only the last that many items, and those that come after (Focus: a session's latest, 2026-10-24). */
export function useSessionItems(link: HostLink, sessionId: string | null, tail?: number, paged = false, keep?: string) {
  const { url, token } = link;
  const [state, setState] = useState<{ link: HostLink; sessionId: string; tail: number | undefined; items: readonly SessionItem[]; error: string | null; earlier: EarlierItems | undefined }>();

  useEffect(() => {
    if (!sessionId) return;
    // Reconnecting can yield a new link object for the same Host. Keep its live prefix until the reconnect read.
    const link = { url, token };
    return subscribeSessionItems(
      sessionId,
      () => call(link, "GET /api/sessions/:id/items", { id: sessionId }, undefined, tail ? { tail: String(tail) } : undefined),
      (items, earlier) => setState({ link, sessionId, tail, items, earlier, error: null }),
      (error) => setState((prev) => ({
        link, sessionId, tail, error, earlier: undefined,
        items: prev?.link.url === url && prev.link.token === token && prev.sessionId === sessionId && prev.tail === tail ? prev.items : emptyItems,
      })),
      paged && tail ? { size: tail, ...(keep ? { keep } : {}), read: (before) => call(link, "GET /api/sessions/:id/items", { id: sessionId }, undefined, { tail: String(tail), before: String(before) }) } : undefined,
    );
  }, [url, token, sessionId, tail, paged, keep]);

  return state?.link.url === url && state.link.token === token && state.sessionId === sessionId && state.tail === tail
    ? { items: state.items, error: state.error, earlier: state.earlier }
    : { items: emptyItems, error: null, earlier: undefined };
}
