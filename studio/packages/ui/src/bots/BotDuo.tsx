import { useEffect, useRef, useState } from "react";
import { acceptsBotMessages, type BotGroup, type BotRequest, type StudioBot } from "@amo-studio/protocol";
import { IconArrowUp, IconBranch, IconCheck, IconPeople, IconShield, IconSparkle, IconX } from "../chat/icons.js";
import { call, type HostLink } from "../host/client.js";
import { readStoredJson, writeStoredJson } from "../lib/stored.js";
import { BotAvatar } from "./BotAvatar.js";
import { BOT_REQUEST_STATUS } from "./BotRequests.js";
import { answered, blindOrder, letter, matchingGroups, opening, pending, relayText, restoreRound, retryTurn, role, sameTeam, type Bookmark, type Round, type RoundMode, type Turn } from "./duoRound.js";
import "./botDuo.css";

type DuoProps = {
  link: HostLink; bots: readonly StudioBot[]; groups: readonly BotGroup[]; initialIds: string[];
  onBusy(value: boolean): void; onGroup(id: string): void; onClose(): void;
};
const modes = {
  team: { no: 17, label: "小队群聊", Icon: IconPeople, hint: "保存为侧栏群组，下次可以直接召集这几位。", action: "创建并打开群聊" },
  debate: { no: 18, label: "正反辩论", Icon: IconShield, hint: "按顺序交替分配正反方，各自陈述一轮。可调整出场顺序。", action: "发送辩题" },
  relay: { no: 19, label: "接力", Icon: IconBranch, hint: "先交给第一位。每一棒完成后，由你检查并传给下一位。", action: "发送第一棒" },
  blind: { no: 20, label: "盲选", Icon: IconSparkle, hint: "同题独立作答。隐藏署名，随机排列，选出喜欢的方案再揭晓。", action: "发送盲选题" },
};
const recent = new WeakMap<HostLink, Bookmark & { seed: string[] }>();
const failure = (error: unknown) => error instanceof Error ? error.message : String(error);
const scoreKey = (id: string) => `amo.bot.blind.${id}`;
function score(id: string) {
  const counts = readStoredJson(scoreKey(id));
  return Array.isArray(counts) && counts.length === 2 && counts.every(n => Number.isSafeInteger(n) && n >= 0) ? counts as [number, number] : [0, 0] as const;
}
function unavailable(bot?: StudioBot) {
  return !bot ? "已移除" : !bot.enabled ? "已暂停" : !acceptsBotMessages(bot) ? "已关闭消息" : "";
}

export function BotDuo({ link, bots, groups, initialIds, onGroup, onClose, onBusy }: DuoProps) {
  const [ids, setIds] = useState(() => [...new Set(initialIds)]);
  const [name, setName] = useState<string>();
  const [subject, setSubject] = useState("");
  const [mode, setMode] = useState<keyof typeof modes>("team");
  const [round, setRound] = useState<Round>();
  const [busy, updateBusy] = useState(false);
  function setBusy(value: boolean) { updateBusy(value); onBusy(value); }
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const byId = new Map(bots.map(bot => [bot.id, bot]));
  const matches = matchingGroups(groups, ids);
  const groupName = name ?? ids.map(id => byId.get(id)?.name).join(" × ").slice(0, 40);
  const nameTaken = groups.some(group => group.name.normalize("NFKC").toLowerCase() === groupName.trim().normalize("NFKC").toLowerCase());
  const bookmark = recent.get(link);
  const ready = ids.length >= 2 && ids.length <= 30 && ids.every(id => acceptsBotMessages(byId.get(id)));
  // 另一位刚确认送达时重新读取，避免此前发出的 GET 覆盖新回执。
  const watching = round?.turns.filter(turn => !turn.error && turn.reply && pending(turn.reply)).map(turn => turn.id).join(",");

  useEffect(() => {
    if (!watching) return;
    const watched = new Set(watching.split(","));
    let active = true;
    let timer: number;
    const refresh = async () => {
      try {
        const rows = await call(link, "GET /api/bot-requests");
        if (!active) return;
        setError("");
        setRound(now => now && ({ ...now, turns: now.turns.map(turn => {
          if (!turn.reply || !pending(turn.reply) || !watched.has(turn.id)) return turn;
          const reply = rows.find(row => row.id === turn.id && row.botId === turn.botId);
          if (reply) return { ...turn, reply };
          return { ...turn, error: "最近 100 条请求中没有这条记录，请打开聊天查看进度。" };
        }) }));
      } catch (err) {
        if (active) setError(`读取回复失败，正在重试。${failure(err)}`);
      } finally {
        if (active) timer = window.setTimeout(refresh, 1500);
      }
    };
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [link, watching]);

  function remember(next: Round) {
    recent.set(link, { seed: initialIds, mode: next.mode, ids: next.ids, requests: next.turns.map(turn => turn.id), choice: next.choice });
    setRound(next);
  }
  async function resume(saved: Bookmark) {
    setBusy(true); setError("");
    try {
      const restored = restoreRound(saved, await call(link, "GET /api/bot-requests"));
      if (!restored) throw new Error("最近 100 条请求中没有完整记录，请到各自的聊天中查看。");
      setIds(saved.ids); setMode(saved.mode); setSubject(restored.subject); setRound(restored);
    } catch (err) { setError(failure(err)); }
    finally { setBusy(false); }
  }
  async function createGroup() {
    if (busy || !ready || !groupName.trim() || nameTaken) return;
    setBusy(true); setError("");
    try {
      const saved = await call(link, "POST /api/bot-groups", {}, { name: groupName.trim(), memberIds: ids });
      if (mounted.current) onGroup(saved.id);
    } catch (err) { setError(failure(err)); }
    finally { setBusy(false); }
  }
  function send(next: Round, turns: Turn[]) {
    if (turns.some(turn => !acceptsBotMessages(byId.get(turn.botId)) || !turn.text.trim() || turn.text.trim().length > 20000)) return;
    setError(""); remember(next);
    for (const turn of turns) {
      const update = (result: Partial<Turn>) => setRound(now => now && ({ ...now, turns: now.turns.map(t => t.id === turn.id ? { ...t, ...result } : t) }));
      void call(link, "POST /api/bots/:id/requests", { id: turn.botId }, { id: turn.id, text: turn.text, destination: "new" })
        .then(reply => update({ reply }), err => update({ error: failure(err) }));
    }
  }
  function begin(kind: RoundMode) {
    if (busy || !ready || !subject.trim()) return;
    const recipients = kind === "relay" ? ids.slice(0, 1) : ids;
    const turns = recipients.map((botId, index) => ({ id: crypto.randomUUID(), botId, text: opening(kind, index, subject) }));
    // 展示顺序单独打乱，避免方案编号直接暴露发出顺序。
    const display = kind === "blind" ? blindOrder(ids).map(id => turns.find(turn => turn.botId === id)!) : turns;
    send({ subject: subject.trim(), ids, turns: display, mode: kind }, turns);
  }
  function reveal(current: Round, winner?: string) {
    if (current.choice !== undefined) return;
    if (winner && current.turns.every(answered)) {
      for (const id of current.ids) {
        const [wins, total] = score(id);
        writeStoredJson(scoreKey(id), [wins + Number(id === winner), total + 1]);
      }
    }
    remember({ ...current, choice: winner ?? "" });
  }

  if (round) {
    const hidden = round.mode === "blind" && round.choice === undefined;
    const complete = round.turns.every(answered);
    const next = round.ids[round.turns.length];
    const last = round.turns.at(-1)!;
    return <div className="bot-duo">
      <div className="duo-question"><strong><i aria-hidden="true">{modes[round.mode].no}</i>{modes[round.mode].label}</strong><span>{round.subject}</span></div>
      {hidden && <p>选出最喜欢的方案再揭晓。面板已隐藏署名，正文可能透露身份。</p>}
      {error && <div role="alert" className="form-error">{error}</div>}
      {round.turns.map((turn, index) => {
        const { reply } = turn;
        const bot = byId.get(turn.botId);
        const [wins, total] = score(turn.botId);
        const winner = round.choice === turn.botId;
        const failed = reply ? !pending(reply) && !answered(turn) : !!turn.error;
        const canRetry = failed && !round.choice;
        return <article className="duo-turn" data-status={reply?.status} data-winner={winner || undefined} key={turn.id}>
          <div className="duo-row">
            <strong>{role(round.mode, index)}</strong>
            {!hidden && <><BotAvatar name={reply?.botName ?? bot?.name ?? "机器人"} avatar={bot?.avatar} />
              <b>{reply?.botName ?? bot?.name ?? "已移除"}</b></>}
            {winner && <span className="duo-award"><IconCheck />本轮优选</span>}
            <small role="status">{reply ? BOT_REQUEST_STATUS[reply.status] : turn.error ? "未确认送达" : "正在发送"}</small>
          </div>
          {reply?.result && (!hidden || answered(turn)) && <div className="duo-result">{reply.result}</div>}
          {reply?.result?.length === 4000 && <p>这里最多显示 4000 字，完整回复请打开聊天。</p>}
          {reply?.status === "completed" && !answered(turn) && <p>没有收到文字回复。</p>}
          {hidden && reply?.status === "waiting" && <p>跳过投票并揭晓后，可打开聊天处理请求。</p>}
          {turn.error && <p className="form-error">{hidden ? "未能取得回复，揭晓后可查看详情。" : turn.error}</p>}
          <div className="duo-row">
            {hidden && complete && <button className="btn-ghost primary small" type="button" onClick={() => reveal(round, turn.botId)}>选 {letter(index)} 并揭晓</button>}
            {canRetry && <button className="btn-ghost small" type="button" disabled={!acceptsBotMessages(bot)} onClick={() => {
              const replacement = retryTurn(turn);
              send({ ...round, turns: round.turns.map(t => t === turn ? replacement : t) }, [replacement]);
            }}>{unavailable(bot) || (reply ? "重新发给这位" : "重试发送")}</button>}
            {!hidden && round.mode === "blind" && total > 0 && <p>本机盲选 · {total} 轮中获选 {wins} 次</p>}
            {!hidden && reply?.taskId && reply.sessionId && <button type="button" className="link-btn primary" onClick={() => {
              void window.amo?.openInWorkbench?.({ taskId: reply.taskId!, sessionId: reply.sessionId! }); onClose();
            }}>打开聊天 ↗</button>}
          </div>
        </article>;
      })}
      {round.mode === "relay" && complete && next && <Relay key={last.id} bot={byId.get(next)} draft={relayText(round.subject, last.reply!.result!, round.ids.length === round.turns.length + 1)}
        onSend={text => {
          const turn = { id: crypto.randomUUID(), botId: next, text };
          send({ ...round, turns: [...round.turns, turn] }, [turn]);
        }} />}
      <div className="duo-row duo-footer">
        {hidden && <button className="btn-ghost small" type="button" onClick={() => reveal(round)}>跳过投票并揭晓</button>}
        <button className="btn-ghost small" type="button" onClick={() => { setRound(undefined); setError(""); }}>返回组队</button>
      </div>
      <p>关闭面板不会停止已发请求。再次拖到一起，可从最近 100 条请求中恢复本窗口的上一轮。</p>
    </div>;
  }

  const first = mode === "team" ? "" : opening(mode, 0, subject);
  return <div className="bot-duo">
    <div className="ui-seg duo-modes" role="group" aria-label="组队玩法">
      {(Object.keys(modes) as (keyof typeof modes)[]).map(key => {
        const { label, Icon } = modes[key];
        return <button key={key} type="button" aria-pressed={key === mode} disabled={busy} onClick={() => { setMode(key); setError(""); }}><i aria-hidden="true">{modes[key].no}</i><Icon />{label}</button>;
      })}
    </div>
    <p>{modes[mode].hint}</p>
    <div className="duo-roster" aria-label="小队成员" role="group">
      {ids.map((id, index) => {
        const bot = byId.get(id);
        const title = bot?.name ?? "机器人";
        return <div key={id} className="duo-row">
          <BotAvatar name={title} avatar={bot?.avatar} size={30} />
          <div className="duo-bio"><b>{title}</b><p title={bot?.purpose}>{unavailable(bot) || bot?.purpose}</p></div>
          {(mode === "debate" || mode === "relay") && <><strong>{role(mode, index)}</strong>
            <button className="bot-icon-button" type="button" disabled={busy || index === 0} aria-label={`上移${title}`} onClick={() => {
              const changed = [...ids]; changed.splice(index, 1); changed.splice(index - 1, 0, id); setIds(changed);
            }}><IconArrowUp /></button></>}
          <button className="bot-icon-button" type="button" aria-label={`移出${title}`} disabled={busy} onClick={() => setIds(ids.filter(item => item !== id))}><IconX /></button>
        </div>;
      })}
    </div>
    {ids.length < 30 && bots.some(bot => !ids.includes(bot.id)) && <select className="field" aria-label="添加小队成员" value="" disabled={busy} onChange={event => setIds([...ids, event.target.value])}>
      <option value="" disabled>＋ 添加成员</option>
      {bots.filter(bot => !ids.includes(bot.id)).map(bot => <option key={bot.id} value={bot.id} disabled={!acceptsBotMessages(bot)}>{bot.name}{unavailable(bot) && ` · ${unavailable(bot)}`}</option>)}
    </select>}
    {!ready && <p className="form-error">请选择 2 至 30 位可以接收消息的机器人。</p>}
    {mode === "team" ? <>
      {!!matches.length && <div className="duo-row"><p><i aria-hidden="true">21</i>已有相同成员</p>{matches.map(group => <button key={group.id} disabled={busy} type="button" className="btn-ghost small" onClick={() => onGroup(group.id)}>打开 {group.name}</button>)}</div>}
      <label>小队名称<input disabled={busy} className="field" value={groupName} maxLength={40} onChange={event => setName(event.target.value)} /></label>
      {nameTaken && <p>已有同名群组，创建新小队请换个名称。</p>}
    </> : <>
      <label>讨论题目<textarea disabled={busy} className="field" rows={3} value={subject} placeholder={mode === "debate" ? "写下要讨论的主张，例如「第一次登录应跳过新手引导」" : "例如，怎样让第一次打开工作台的人学会拖动头像？"} onChange={event => setSubject(event.target.value)} /></label>
      <details><summary>预览实际发送内容</summary>
        {mode === "debate" && <b>正方</b>}<div className="duo-result">{first}</div>
        {mode === "debate" && <><b>反方</b><div className="duo-result">{opening(mode, 1, subject)}</div></>}
      </details>
      {first.length > 20000 && <p className="form-error">含提示词超过 20000 字，请缩短题目。</p>}
      <p>将新建 {mode === "relay" ? 1 : ids.length} 个独立聊天，沿用各自的项目和权限，消耗模型额度。</p>
    </>}
    {error && <div role="alert" className="form-error">{error}</div>}
    <div className="duo-row duo-footer">
      {bookmark && sameTeam(bookmark.seed, initialIds) && <button type="button" className="btn-ghost" disabled={busy} onClick={() => void resume(bookmark)}>继续上次{modes[bookmark.mode].label}</button>}
      <button className="btn-primary" type="button" disabled={busy || !ready || (mode === "team" ? !groupName.trim() || nameTaken : !subject.trim() || first.length > 20000)}
        onClick={() => mode === "team" ? void createGroup() : begin(mode)}>{modes[mode].action}</button>
    </div>
  </div>;
}

function Relay({ bot, draft, onSend }: { bot?: StudioBot; draft: string; onSend(text: string): void }) {
  const [text, setText] = useState(draft);
  return <div className="bot-duo">
    <label>将发给{bot?.name ?? "下一位"}的内容<textarea className="field" rows={5} value={text} onChange={event => setText(event.target.value)} /></label>
    {text.trim().length > 20000 && <p className="form-error">超过 20000 字，请先精简。</p>}
    <div className="duo-row duo-footer"><p>将按接收方的项目和权限新建聊天。</p>
      <button className="btn-primary" type="button" disabled={!acceptsBotMessages(bot) || !text.trim() || text.trim().length > 20000} onClick={() => onSend(text.trim())}>{unavailable(bot) || `传给${bot?.name}`}</button>
    </div>
  </div>;
}
