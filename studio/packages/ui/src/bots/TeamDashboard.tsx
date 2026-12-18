import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronRight, MessageCircle, Plus } from "lucide-react";
import type { StudioBot } from "@amo-studio/protocol";
import type { ViewContext } from "../shell/views.js";
import { BotAvatar } from "./BotAvatar.js";
import { BotCreation } from "./BotCreation.js";
import { statusLabels, useBotActivity } from "./BotActivity.js";
import { openStation } from "./botSurface.js";
import type { BotNavStatus, BotNavTicket } from "./botNavStatus.js";
import { summarizePurpose } from "./purpose.js";
import { currentWork, finished, personal, problem, roleText, stepText, uniqueWork, watching, workAlerts } from "./workDisplay.js";
import { RunClock, WorkProgress } from "./WorkThread.js";

type Member = { bot: StudioBot; status: BotNavStatus; tickets: BotNavTicket[]; category: string };

export function TeamDashboard({ context, all, shown, onMember }: {
  context: ViewContext; all: Member[]; shown: Member[]; onMember(id: string, work: boolean): void;
}) {
  const { state, online, setView, link } = context;
  const { detail } = useBotActivity();
  const [create, setCreate] = useState(false);
  const [more, setMore] = useState(false);
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date().toDateString()), 60000);
    return () => clearInterval(timer);
  }, []);
  const work = online === false ? {} : detail.work ?? {};
  const rows = uniqueWork(work);
  const tasks = new Map(state.tasks.map(t => [t.id, t]));
  const open = (taskId: string) => setView({ kind: "task", taskId, back: { kind: "bots" }, nav: Date.now() });
  const chat = (bot: StudioBot) => setView({ kind: "bots", botId: bot.id, chat: "empty-home" });
  const people = new Map(all.map(({ bot }) => [bot.id, bot]));
  const partners = new Map<string, string>();
  for (const [botId, cards] of Object.entries(work)) {
    const bot = people.get(botId);
    if (bot) for (const card of cards) if (!partners.has(card.taskId) || !watching(card)) partners.set(card.taskId, bot.name);
  }
  const owner = (id: string) => tasks.get(id)?.holderBot?.name ?? partners.get(id);
  const alerts = rows.filter(personal).map(c => ({
    id: c.taskId, name: owner(c.taskId), title: c.title, reason: c.status, action: c.status === "等你验收" ? "去验收" : "去处理", go: () => open(c.taskId),
  }));
  const working = all.filter(({ bot, status, tickets }) => status === "working" || tickets.some(t => t.status === "working") ||
    work[bot.id]?.some(c => c.activity === "running" && !watching(c)) ||
    bot.taskId && state.sessions.some(s => s.taskId === bot.taskId && !s.archivedAt && s.status === "running"));
  for (const { bot, tickets } of all) {
    for (const { job, status, label } of tickets) {
      if (status !== "help" && status !== "review" || alerts.some(a => a.id === job.taskId || a.id === job.rootTaskId)) continue;
      alerts.push({ id: job.id, name: bot.name, title: job.item.title, reason: label, action: "看工单", go: () => openStation(bot.id, "团队工单", job.id) });
    }
  }
  const accepted = rows.filter(r => r.acceptedAt && new Date(r.acceptedAt).toDateString() === today);
  const issues = rows.filter(c => !personal(c) && problem(c));
  const reports = workAlerts(work).filter(({ card }) => card.unread && !alerts.some(a => a.id === card.taskId) && !issues.some(i => i.taskId === card.taskId));
  const pending = [...alerts, ...issues.map(c => ({ id: c.taskId, name: owner(c.taskId), title: c.title,
    reason: c.inactiveDays ? stepText(c) : c.status, action: "查看原因", go: () => open(c.taskId) })),
    ...reports.map(({ card, ids }) => ({ id: card.taskId, name: people.get(ids[0]!)?.name, title: card.title,
      reason: "跟进有新汇报", action: "查看汇报", go: () => onMember(ids[0]!, true) }))];
  return <section className="team-overview" data-testid="team-dashboard" aria-label="团队工作概览">
    <header>
      <h2>团队工作</h2>
      <button type="button" className="btn-primary small" disabled={online === false} onClick={() => setCreate(true)}><Plus size={15}/>添加成员</button>
    </header>
    {online === false && <p role="status">已离线，工作进度暂不可用。</p>}
    <div className="team-totals">
      <div>团队成员<b>{all.length}</b></div>
      <div>工作中<b>{online === false ? "—" : working.length}</b></div>
      <div data-alert={alerts.length > 0}>需要你<b>{online === false ? "—" : alerts.length}</b></div>
      <div title="按正式交付通过验收的时间统计，同一任务只计一次">今日验收通过<b>{detail.work && online !== false ? accepted.length : "—"}</b></div>
    </div>
    {!!pending.length && <section className="team-attention" aria-label="需要处理和异常">
      <h3>{alerts.length ? "需要你处理" : issues.length ? "工作异常" : "新汇报"}{issues.length > 0 && <small>{issues.length} 项需关注</small>}</h3>
      {(more ? pending : pending.slice(0, 4)).map(a => <button key={a.id} type="button" onClick={a.go}>
        <span>{a.name}</span><b title={a.title}>{a.title}</b><span>{a.reason}</span><strong>{a.action}<ChevronRight size={14}/></strong>
      </button>)}
      {pending.length > 4 && <button className="link-btn" type="button" onClick={() => setMore(!more)}>{more ? "收起" : `全部 ${pending.length} 项`}</button>}
    </section>}
    <h3>成员动态 <small>{shown.length}</small></h3>
    <div className="team-cards">
      {shown.map(({ bot, status, category, tickets }) => {
        const cards = work[bot.id] ?? [];
        const card = currentWork(cards);
        const ticket = tickets[0];
        const count = cards.filter(c => !finished(c)).length;
        return <article key={bot.id} className="team-person" data-category={category} aria-label={`${bot.name}的工作`}>
          <header>
            <BotAvatar name={bot.name} avatar={bot.avatar} size={40} />
            <div><b>{bot.name}</b><small title={bot.purpose}>{summarizePurpose(bot.purpose, bot.name) || "暂无职责说明"}</small></div>
            <span className="bot-team-state" data-category={category}><i/>{statusLabels[status]}</span>
          </header>
          {card ? <button type="button" className="team-assignment" onClick={() => open(card.taskId)} title={card.title}>
            <small>{roleText(card)} · {card.project} <RunClock card={card}/></small>
            <b>{card.title}</b>
            <WorkProgress card={card}/>
            <small>{stepText(card)}</small>
          </button> : ticket ? <button type="button" className="team-assignment" onClick={() => openStation(bot.id, "团队工单", ticket.job.id)}>
            <small>工单 · {ticket.job.item.number}</small><b>{ticket.job.item.title}</b><small>{ticket.label}</small>
          </button> : <div className="team-available">{!bot.enabled ? "已暂停接收新工作" : status === "idle" ? "暂无工作，可以交办任务" :
            status === "unread" ? "主聊天有新回复" : status === "working" ? "正在处理消息" : "打开聊天查看详情"}</div>}
          <footer>
            <button type="button" disabled={!bot.enabled || online === false} onClick={() => chat(bot)}><MessageCircle size={14}/>聊天</button>
            <button type="button" onClick={() => onMember(bot.id, true)}>查看工作{count > 0 && ` · ${count}`}<ArrowUpRight size={13}/></button>
          </footer>
        </article>;
      })}
    </div>
    {!shown.length && <p className="team-available">{all.length ? "当前筛选下没有成员" : "添加第一位成员，开始交办工作。"}</p>}
    {!!rows.length && <details className="employee-team">
      <summary>全部任务<span>{rows.length} 项 · 按任务合并</span></summary>
      {rows.map(row => <button type="button" key={row.taskId} onClick={() => open(row.taskId)}>
        <span>{row.title}</span><small>{owner(row.taskId)} · {row.status}</small>
      </button>)}
    </details>}
    {create && <BotCreation entry="blank" link={link} bots={all.map(m => m.bot)} profiles={state.profiles} workspaces={state.workspaces}
      onClose={() => setCreate(false)} onBot={bot => { setCreate(false); onMember(bot.id, false); }} />}
  </section>;
}
