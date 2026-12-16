import { useEffect, useState } from "react";
import type { BotRecipient, BotRequest, Session, StudioBot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { ContextMenu } from "../lib/ContextMenu.js";
import { readStoredJson, writeStored, writeStoredJson } from "../lib/stored.js";
import { mentionSpans } from "./mentions.js";
import { botDispatch } from "./botDispatch.js";

/** New chats have no source session yet. Both composers offer the same destinations on a picked Bot. */
export function useBotRecipients(link: HostLink, available: readonly StudioBot[], picked: readonly { id: string; name: string }[], sending: boolean, {
  sessionId, canDelegate = false, destinationsKey, draft,
}: { sessionId?: string | null; canDelegate?: boolean; destinationsKey?: string; draft?: string }) {
  const dispatch = draft && picked.length > 1 ? botDispatch(draft, picked) : undefined;
  const [destinations, setDestinations] = useState<Record<string, string>>(() => {
    const saved = destinationsKey && readStoredJson(destinationsKey);
    return saved && typeof saved === "object" ? Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === "string")) : {};
  });
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [delegate, setDelegate] = useState(true);
  const [chats, setChats] = useState<Session[]>([]);
  const selected = available.filter((bot) => picked.some((pick) => pick.id === bot.id && pick.name === bot.name));
  const current = selected.find((bot) => bot.id === menu?.id);
  const currentId = current?.id;
  const empty = !picked.length;
  function chooseDestination(botId: string, destination: string) {
    const next = { ...destinations, [botId]: destination };
    setDestinations(next);
    if (destinationsKey) writeStoredJson(destinationsKey, next);
  }
  useEffect(() => {
    setMenu(null);
    if (!destinationsKey) setDestinations({});
    setDelegate(true);
  }, [sessionId, destinationsKey]);
  useEffect(() => {
    if (!empty) return;
    setMenu(null);
    setDestinations({});
    if (destinationsKey) writeStored(destinationsKey, null);
    setDelegate(true);
  }, [empty, destinationsKey]);
  useEffect(() => {
    setChats([]);
    if (!currentId) return;
    let active = true;
    void call(link, "GET /api/bots/:id/chats", { id: currentId }).then((rows) => {
      if (active) setChats(rows.filter((chat) => !chat.archivedAt));
    }).catch(() => {});
    return () => { active = false; };
  }, [link, currentId, sessionId]);

  return {
    restore(recipients: readonly BotRecipient[], delegated: boolean) {
      setMenu(null);
      setDestinations(Object.fromEntries(recipients.map(({ botId, destination }) =>
        [botId, typeof destination === "string" ? destination : destination.sessionId])));
      setDelegate(delegated);
    },
    delegated: canDelegate && delegate && !dispatch,
    dispatch,
    preview: dispatch?.error ? <div className="form-error" role="alert">{dispatch.error}</div> : dispatch?.messages &&
      <details className="bot-dispatch"><summary>按标签直接分发给 {picked.length} 个机器人 · 查看内容</summary>
        {picked.map(bot => <div key={bot.id}><strong>{bot.name}　</strong>{dispatch.messages.get(bot.id)}</div>)}
      </details>,
    recipients: picked.map(({ id }): BotRecipient => {
      const target = destinations[id] ?? "home";
      return { botId: id, destination: target === "home" || target === "new" ? target : { sessionId: target } };
    }),
    requestText: (text: string) => mentionSpans(text, picked.map((bot) => bot.name)).filter((part) => !part.mention).map((part) => part.text).join("").trim(),
    input: { botMentions: selected.map(({ id, name, avatar }) => ({ id, name, avatar })), onBotSettings: setMenu },
    menu: menu && current && <ContextMenu at={menu} label="Bot 发送设置" className="bot-send-menu" onClose={() => setMenu(null)}>
      {canDelegate && !dispatch && <label><input autoFocus type="checkbox" checked={delegate} onChange={(e) => setDelegate(e.target.checked)} disabled={sending} />由当前 AI 转交</label>}
      <label><span>目标聊天</span>
        <select className="field" autoFocus={!canDelegate} value={destinations[current.id] ?? "home"} onChange={(e) => chooseDestination(current.id, e.target.value)} disabled={sending}>
          <option value="home">主聊天</option><option value="new">新建聊天</option>
          {chats.filter((chat) => chat.id !== current.homeSessionId).map((chat) => <option key={chat.id} value={chat.id}>{chat.title || "未命名聊天"}</option>)}
        </select>
      </label>
    </ContextMenu>,
  };
}

export async function sendBotRequests(link: HostLink, id: string, recipients: readonly BotRecipient[], text: string, sourceSessionId?: string, messages?: ReadonlyMap<string, string>) {
  let first: BotRequest | undefined;
  if (messages && recipients.some(target => !messages.get(target.botId))) throw new Error("请检查每个机器人的消息。");
  for (const [i, target] of recipients.entries()) {
    const request = await call(link, "POST /api/bots/:id/requests", { id: target.botId }, { id: `${id}-${i}`, ...(sourceSessionId ? { sourceSessionId } : {}), text: messages ? messages.get(target.botId)! : text, destination: target.destination });
    if (!sourceSessionId && !request.sessionId) throw new Error(request.result || "Bot 请求未送达。");
    first ??= request;
  }
  return first;
}
