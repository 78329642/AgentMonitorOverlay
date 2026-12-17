import { useEffect, useMemo, useRef, useState } from "react";
import { acceptsBotMessages, type BotRequest, type ModelProfile, type Session, type StudioBot, type Task } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { BotAvatar } from "./BotAvatar.js";
import { BOT_REQUEST_STATUS } from "./BotRequests.js";
import { pending } from "./duoRound.js";
import { partnerships } from "./growthModel.js";
import { readLatestReply } from "./watchActivity.js";
import { useLab } from "./labFlags.js";
import { candidates, matchDuty, relayLabels, relayMessage, type RelayMode } from "./labRouting.js";
import "./botDuo.css";
import "./labRelay.css";

type Props = {
  bot: StudioBot; tasks: readonly Task[]; sessions: readonly Session[]; bots: readonly StudioBot[]; profiles: readonly ModelProfile[];
  link: HostLink; onChat(bot: StudioBot, session: Session): void; onClose(): void; onBusy(b: boolean): void; live: boolean;
};
type Letter = { id: string; botId: string; name: string; text: string; reply?: BotRequest; error?: string };
const modes: RelayMode[] = [67, 71, 72, 73];
const failure = (e: unknown) => e instanceof Error ? e.message : String(e);

export function LabRelay({ bot, tasks, sessions, bots, profiles, link, onChat, onBusy, live }: Props) {
  const enabled = useLab();
  const available = modes.filter(enabled);
  const [tab, setTab] = useState<RelayMode>();
  const mode = tab && enabled(tab) ? tab : available[0];
  const [text, setText] = useState("");
  const [selected, select] = useState<string[]>([]);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [recent, setRecent] = useState<BotRequest[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [back, setBack] = useState<string>();
  const [source, setSource] = useState("");
  const history = useMemo(() => new Map(partnerships(tasks, bot.id)), [tasks, bot.id]);
  const sources = sessions.filter(s => bot.taskId && s.taskId === bot.taskId && !s.archivedAt && !s.parentId && s.runtime !== "remote");
  const options = candidates(bot, bots, profiles, mode === 71).map(entry => {
    const shared = history.get(entry.bot.id)?.length ?? 0;
    const matches = mode === 67 ? matchDuty(text.slice(0, 600), entry.bot.purpose) : [];
    return { ...entry, shared, matches };
  });
  if (mode === 67) options.sort((a, b) => b.matches.length - a.matches.length || b.shared - a.shared);
  const to = selected.map(id => options.find(o => o.bot.id === id)?.bot).filter((b): b is StudioBot => !!b);
  const message = mode ? relayMessage(mode, bot.name, text) : "";
  const countReady = mode === 72 ? to.length >= 2 && to.length <= 4 : to.length === 1;
  const ready = live && !busy && countReady && to.length === selected.length && text.trim() && message.length <= 20000;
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
      <div className="duo-row"><strong>{enabled(87) && <span className="relay-pigeon" data-flight={!!waiting}>87 信鸽 · </span>}{letters.length} 封消息</strong>
        <small>关闭面板不停止已发送的请求</small></div>
      {letters.map(item => <article className="duo-turn" key={item.id}>
        <div className="duo-row"><b>{item.name}</b>
          <small role="status">{item.reply ? BOT_REQUEST_STATUS[item.reply.status] : item.error ? "未能确认" : "正在发送"}</small></div>
        {item.error && <p className="form-error">{item.error}</p>}
        {item.reply?.result && <div className="duo-result">{item.reply.result}</div>}
        {item.reply?.result?.length === 4000 && <p>回执最多显示 4000 字，完整内容请打开聊天。</p>}
        <div className="duo-row">
          {item.reply?.sessionId && <button type="button" className="btn-ghost small" disabled={!live || busy} onClick={() => open(item.reply!)}>打开聊天</button>}
          {mode === 73 && item.botId !== bot.id && item.reply?.status === "completed" && item.reply.result && <button type="button" className="btn-ghost small"
            onClick={() => setBack("请根据以下答复给出建议，不修改文件。\n\n原问题\n" + text.trim() + "\n\n" + item.name + " 的答复\n" + item.reply!.result)}>准备回传</button>}
        </div>
      </article>)}
      {back !== undefined && mode === 73 && <><label>回传给 {bot.name} · 独立新聊天<textarea rows={4} className="field" disabled={busy} value={back} onChange={e => setBack(e.target.value)} /></label>
        {back.length > 20000 && <p className="form-error">请将回传内容精简至 20,000 字以内。</p>}
        <button type="button" className="btn-primary" disabled={!live || busy || !acceptsBotMessages(bot) || !back.trim() || back.length > 20000}
          onClick={() => { send([{ botId: bot.id, id: crypto.randomUUID(), text: back.trim(), name: bot.name }]); setBack(undefined); }}>确认回传给{bot.name}</button></>}
      <div className="duo-row">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setLetters([]); setBack(undefined); setError(""); }}>返回草稿</button>
        {letters.some(l => !l.reply && l.error) && <button type="button" className="btn-ghost" disabled={busy || !live || letters.some(l => !l.reply && !acceptsBotMessages(bots.find(b => b.id === l.botId)))} onClick={() => send(letters)}>重试未确认的消息</button>}
      </div>
    </> : <>
      {mode && <>
        <div className="duo-row">{available.map(n => <button type="button" key={n} aria-pressed={mode === n} className="btn-ghost small" disabled={busy}
          onClick={() => { setTab(n); select([]); setError(""); }}><i>{n}</i>{relayLabels[n]}</button>)}</div>
        <p>{mode === 67 ? "按问题与职责的关键词匹配度、共同参与任务数推荐。只在本机计算。" :
          mode === 71 ? "选用另一渠道或型号的机器人接手分析。只发送预览文字，原会话、模型设置和权限保持不变。" :
          mode === 72 ? "选择 2 至 4 位独立作答，可逐条对照结果。不会创建代码分支。" : "问一位搭档，收到回复后可以编辑并回传。每次传递都需你确认。"}</p>
        {sources.length > 0 && <div className="duo-row">
          <select className="field" aria-label="交接来源" value={source} disabled={busy} onChange={e => setSource(e.target.value)}>
            <option value="">可选 · 从{bot.name}的聊天带入资料</option>
            {sources.map(s => <option key={s.id} value={s.id}>{s.title || "未命名聊天"}</option>)}
          </select>
          {source && <button type="button" className="btn-ghost small" disabled={busy || !live} onClick={() => void act(async () => {
            const chat = sources.find(s => s.id === source);
            if (!chat) throw new Error("聊天已不可用。");
            const answer = await readLatestReply(link, chat.id);
            if (!answer) throw new Error("最近的聊天记录里还没有可确认的完整 AI 回复。");
            setText(old => [old, "【" + (chat.title || "未命名聊天") + "】\n" + answer].filter(Boolean).join("\n\n"));
          })}>追加最近完整回复</button>}
        </div>}
        <textarea rows={3} className="field" aria-label="协作内容" placeholder={mode === 71 ? "填入目标、关键决定、已完成的修改与待验证事项…" : "希望搭档帮忙解决什么？"} disabled={busy} value={text} onChange={e => setText(e.target.value)} />
        <div className="duo-roster">{options.map(({ bot: peer, model, matches, shared }) => {
          const checked = selected.includes(peer.id);
          return <label className="duo-row" key={peer.id}>
            <input type={mode === 72 ? "checkbox" : "radio"} name="relay-peer" checked={checked} aria-label={peer.name} disabled={busy || (mode === 72 && !checked && selected.length >= 4)}
              onChange={() => select(mode !== 72 ? [peer.id] : checked ? selected.filter(id => id !== peer.id) : [...selected, peer.id])} />
            <BotAvatar name={peer.name} avatar={peer.avatar} size={28} />
            <div className="duo-bio"><b>{peer.name} · {model}</b>
              <p title={peer.purpose}>{mode === 67 ? "合作 " + shared + " 次 · " + (matches.length ? "匹配 " + matches.join("、") : peer.purpose || "暂无职责") : peer.purpose}</p></div>
          </label>;
        })}</div>
        {options.length === 0 && <p>{mode === 71 ? "没有已开启收信且使用其他渠道或型号的机器人。" : "需要另一位可接收消息的机器人。"}</p>}
        <details><summary>查看发送全文 · {message.length} 字</summary><div className="duo-result">{message}</div></details>
        {message.length > 20000 && <p className="form-error">请将全文精简至 20,000 字以内。</p>}
        <div className="duo-row duo-footer"><p>每位独立新开聊天，使用其已有权限。</p>
          <button type="button" className="btn-primary" disabled={!ready} onClick={() => {
            if (ready) send(to.map(b => ({ botId: b.id, id: crypto.randomUUID(), name: b.name, text: message })));
          }}>确认发送给 {to.length} 位</button>
        </div>
      </>}
      {enabled(87) && <><button className="btn-ghost small" type="button" disabled={!live || busy}
        onClick={() => void act(async () => setRecent((await call(link, "GET /api/bot-requests")).filter(r => r.botId === bot.id).slice(0, 5)))}>87 信鸽 · 查看{bot.name}的近期回执</button>
        {recent && !recent.length && <p>全局最近 100 条请求中暂无它的回执。</p>}
        {recent?.map(r => <div key={r.id} className="duo-row"><b>{BOT_REQUEST_STATUS[r.status]}</b><span className="duo-bio">{r.text.slice(0, 32)}</span>
          {r.sessionId && <button className="btn-ghost small" type="button" disabled={busy || !live} onClick={() => open(r)}>打开聊天</button>}</div>)}</>}
    </>}
  </div>;
}
