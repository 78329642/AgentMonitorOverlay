import { useEffect, useRef, useState } from "react";
import { acceptsBotMessages, type BotRequest, type ModelProfile, type Session, type StudioBot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { BotAvatar } from "./BotAvatar.js";
import { BOT_REQUEST_STATUS } from "./BotRequests.js";
import { pending } from "./duoRound.js";
import { useBotWork } from "./BotWork.js";
import { candidates, relayMessage } from "./labRouting.js";
import "./botDuo.css";
import "./labRelay.css";

type Props = {
  bot: StudioBot; members?: string[]; bots: readonly StudioBot[]; profiles: readonly ModelProfile[];
  link: HostLink; onChat(bot: StudioBot, session: Session): void; onClose(): void; onBusy(b: boolean): void; live: boolean;
};
type Letter = { id: string; botId: string; name: string; text: string; reply?: BotRequest; error?: string };
const failure = (e: unknown) => e instanceof Error ? e.message : String(e);

export function LabRelay({ bot, members, bots, profiles, link, onChat, onBusy, live }: Props) {
  const { board } = useBotWork(link, bot.id, live);
  const [taskId, setTaskId] = useState("");
  const task = board?.cards.find(card => card.taskId === taskId);
  const [text, setText] = useState("");
  const [selected, select] = useState(() => members?.filter(id => id !== bot.id) ?? []);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const options = candidates(bot, bots, profiles);
  const to = options.filter(({ bot }) => selected.includes(bot.id));
  const message = relayMessage(bot.name, text, task?.title);
  const ready = live && bot.enabled && !busy && to.length > 0 && to.length === selected.length && (!taskId || task) && (text.trim() || task) && message.length <= 20000;
  const waiting = letters.filter(item => item.reply && pending(item.reply)).map(item => item.id).join(",");
  useEffect(() => {
    if (!waiting || !live) return;
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const rows = await call(link, "GET /api/bot-requests");
        if (!active) return;
        setLetters(old => old.map(item => {
          if (!item.reply || !pending(item.reply)) return item;
          const reply = rows.find(r => r.id === item.id && r.botId === item.botId);
          return reply ? { ...item, reply } : { ...item, reply: undefined, error: "回执超出最近 100 条记录，请在对应聊天查看。" };
        }));
      } catch (e) {
        if (active) setError("读取回执失败，正在重试。" + failure(e));
      } finally { if (active) timer = window.setTimeout(poll, 1600); }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [link, waiting, live]);

  async function act(action: () => Promise<void>) {
    if (sending.current || !live) return;
    sending.current = true; setBusy(true); onBusy(true); setError("");
    try { await action(); }
    catch (e) { setError(failure(e)); }
    finally { sending.current = false; setBusy(false); onBusy(false); }
  }
  function send(outgoing: Letter[]) {
    void act(async () => {
      setLetters(outgoing);
      await Promise.all(outgoing.filter(item => !item.reply).map(async item => {
        const update = (patch: Partial<Letter>) => setLetters(old => old.map(l => l.id === item.id ? { ...l, ...patch } : l));
        try {
          const reply = await call(link, "POST /api/bots/:id/requests", { id: item.botId }, { id: item.id, text: item.text, destination: "new" });
          update({ reply, error: undefined });
        } catch (e) { update({ error: failure(e) }); }
      }));
    });
  }
  function open(request: BotRequest) {
    void act(async () => {
      const recipient = bots.find(b => b.id === request.botId);
      if (!recipient) throw new Error("机器人已移除。");
      const chats = await call(link, "GET /api/bots/:id/chats", { id: request.botId });
      const session = chats.find(s => s.id === request.sessionId);
      if (!session) throw new Error("找不到这次聊天。");
      onChat(recipient, session);
    });
  }
  return <div className="bot-duo lab-relay" data-testid="lab-relay">
    {!live && <p role="alert" className="form-error">工作台正在重新连接。</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {letters.length ? <>
      <div className="duo-row"><strong>已邀请 {letters.length} 位机器人</strong>
        <small>关闭面板不停止已发送的请求</small></div>
      {letters.map(item => <article className="duo-turn" key={item.id}>
        <div className="duo-row"><b>{item.name}</b>
          <small role="status">{item.reply ? BOT_REQUEST_STATUS[item.reply.status] : item.error ? "未能确认" : "正在发送"}</small></div>
        {item.error && <p className="form-error">{item.error}</p>}
        {item.reply?.result && <div className="duo-result">{item.reply.result}</div>}
        {item.reply?.result?.length === 4000 && <p>回执最多显示 4000 字，完整内容请打开聊天。</p>}
        <div className="duo-row">
          {item.reply?.sessionId && <button type="button" className="btn-ghost small" disabled={!live || busy} onClick={() => open(item.reply!)}>打开聊天</button>}
        </div>
      </article>)}
      <div className="duo-row">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setLetters([]); setError(""); }}>返回草稿</button>
        {letters.some(l => !l.reply && l.error) && <button type="button" className="btn-ghost" disabled={busy || !live || letters.some(l => !l.reply && !acceptsBotMessages(bots.find(b => b.id === l.botId)))} onClick={() => send(letters)}>重试未确认的消息</button>}
      </div>
    </> : <>
      <label>关联工作
        <select className="field" value={taskId} disabled={busy} onChange={e => setTaskId(e.target.value)}>
          <option value="">只讨论问题</option>
          {board?.cards.map(card => <option key={card.taskId} value={card.taskId}>{card.title}</option>)}
        </select>
      </label>
      <label>协作内容<textarea className="field" rows={3} value={text} disabled={busy}
        placeholder={task?.title || "希望搭档帮忙解决什么？"} onChange={e => setText(e.target.value)} /></label>
      <strong>选择成员 · {to.length}</strong>
      {!options.length && <p>暂无可以接收消息的其他机器人。</p>}
      <div className="duo-roster">{options.map(({ bot: peer, model }) => {
        const checked = selected.includes(peer.id);
        return <label className="duo-row" key={peer.id}>
          <input type="checkbox" checked={checked} aria-label={peer.name} disabled={busy}
            onChange={() => select(checked ? selected.filter(id => id !== peer.id) : [...selected, peer.id])} />
          <BotAvatar name={peer.name} avatar={peer.avatar} size={28} />
          <div className="duo-bio"><b>{peer.name} · {model}</b><p title={peer.purpose}>{peer.purpose}</p></div>
        </label>;
      })}</div>
      {to.length !== selected.length && <p className="form-error">有成员已无法接收消息。<button type="button" className="link-btn" onClick={() => select(to.map(row => row.bot.id))}>移除不可用成员</button></p>}
      {message.length > 20000 && <p className="form-error">请将发送内容精简至 20,000 字以内。</p>}
      <details><summary>查看发送全文</summary><div className="duo-result">{message}</div></details>
      <div className="duo-row duo-footer">
        <p>每位成员将收到独立聊天邀请，关联工作只附标题，不改变任务分工。</p>
        <button type="button" className="btn-primary" disabled={!ready} onClick={() => {
          if (ready) send(to.map(({ bot: peer }) => ({ id: crypto.randomUUID(), botId: peer.id, name: peer.name, text: message })));
        }}>确认邀请</button>
      </div>
    </>}
  </div>;
}
