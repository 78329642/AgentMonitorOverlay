import { botItemClosed, BOT_ITEM_STATUS_LABEL, type StudioBot } from "@amo-studio/protocol";
import { useState } from "react";
import { Markdown } from "../lib/markdown.js";
import { isLongPurpose, summarizePurpose } from "./purpose.js";
import { call } from "../host/client.js";
import { Orbit, ArrowUpRight, Users, BookOpen, MessageSquare, CalendarClock, ListChecks, History, MessagesSquare } from "lucide-react";
import { useDuty } from "../duty/duty.js";
import { SESSION_LOOK } from "../lib/status.js";
import { useBotWork, workGroup, workStatus } from "./BotWork.js";
import { scheduleText } from "../settings/DutyPage.js";
import { BotJobSummary, usePlaneJobs } from "../teamtasks/PlaneBotJobs.js";
import type { BotActionProps } from "./BotActions.js";
import { BotAvatar } from "./BotAvatar.js";
import { BotDesktop } from "./BotDesktop.js";
import { useBotItems } from "./BotItems.js";
import type { StationPage } from "./botSurface.js";
import { botChatName } from "./roster.js";
import { useDeliverySummary, useStationRequests } from "./stationData.js";

type StationProps = BotActionProps & { bot: StudioBot; busy: boolean; onBusy(value: boolean): void; onClose(): void };

function StationChatButton({ bot, tasks, context, link, busy, onChat, onBusy, primary }: StationProps & { primary?: boolean }) {
  const [error, setError] = useState("");
  const archived = tasks.find(t => t.id === bot.taskId && t.archivedAt);
  async function openHome() {
    onBusy(true);
    setError("");
    try {
      if (archived) await call(link, "POST /api/tasks/:id/unarchive", { id: archived.id });
      const session = await call(link, "POST /api/bots/:id/home", { id: bot.id }, {});
      onChat(bot, session);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { onBusy(false); }
  }
  return <div className="station-chat-action">
    <button type="button" className={primary ? "btn-primary" : "btn-ghost small"} disabled={busy || !bot.enabled || context.online === false}
      onClick={openHome}>{primary && <MessageSquare size={16} aria-hidden="true" />}{archived ? "恢复任务并打开主聊天" : "打开主聊天"}</button>
    {error && <p role="alert" className="form-error">{error}</p>}
  </div>;
}

export function TeamStationHeader(props: StationProps & { model: string; status: string }) {
  const { bot, model, status, context } = props;
  return <header className="team-station-header">
    <BotAvatar name={bot.name} avatar={bot.avatar} size={60} />
    <div>
      <h2 title={bot.name}>{bot.name}</h2>
      <span title={model}>{context.online === false ? "离线" : status} · {model}</span>
    </div>
    <StationChatButton {...props} primary />
  </header>;
}

export function StationOverview(props: StationProps & { embedded: boolean; go(page: StationPage, jobKey?: string): void }) {
  const { bot, context, link, tasks, sessions, workspaces, onTask, onChat, onClose, go, embedded } = props;
  const { stats, badge } = useDeliverySummary(link, bot.id);
  const [items] = useBotItems(link, bot.id);
  const [requests] = useStationRequests(link, bot);
  const jobs = usePlaneJobs(link, bot.id, context.teamTasksEnabled);
  const duties = useDuty()?.items.filter(d => d.action.kind === "bot" && d.action.botId === bot.id);
  const [expanded, expand] = useState(false);
  const purpose = summarizePurpose(bot.purpose, bot.name);
  const pending = items?.filter(item => !botItemClosed(item.status));
  const work = useBotWork(link, bot.id, context.online !== false);
  const recent = (work.board?.cards ?? []).filter(t => !jobs.visible.some(j => j.taskId === t.taskId || j.rootTaskId === t.taskId))
    .sort((a, b) => Number(workGroup(b) === "需要你") - Number(workGroup(a) === "需要你") || b.updatedAt.localeCompare(a.updatedAt));
  const chats = sessions.filter(s => bot.taskId && s.taskId === bot.taskId && !s.archivedAt && s.kind === "main" && !s.parentId &&
    s.id !== bot.homeSessionId && !jobs.visible.some(j => j.botSessionId === s.id)).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  return <div className="station-overview">
    <div className="station-identity">
      {!embedded && <BotAvatar name={bot.name} avatar={bot.avatar} size={48} />}
      <div>
        <strong>{embedded ? "职责" : bot.name}</strong> <span className="ui-pill">{badge}</span>
        {isLongPurpose(bot.purpose) && <button className="link-btn" type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? "收起职责" : "查看完整职责"}</button>}
        <p title={purpose}>{purpose || "暂无职责说明"}</p>
      </div>
      <span><b>{stats?.accepted ?? "—"}</b>验收通过</span><span><b>{stats?.returned ?? "—"}</b>退回修改</span>
      <span><b>{bot.skills?.length ?? 0}</b>生效技能</span>
    </div>
    {expanded && <section className="station-card" aria-label="完整职责说明"><Markdown source={bot.purpose} /></section>}
    <div className="station-columns">
      <div>
        {context.teamTasksEnabled && <BotJobSummary source={jobs} workspaces={workspaces} onOpen={key => go("团队工单",key)} onSetup={() => go("接收与接单")} />}
        <section className="station-card">
          <button className="station-link" type="button" onClick={() => go("待办与任务")}>{embedded && <ListChecks />}工作清单 <ArrowUpRight /></button>
          {pending?.slice(0,3).map(item => <button className="station-row" key={item.id} type="button" onClick={() => go("待办与任务")}><span>{item.title}</span><small>{BOT_ITEM_STATUS_LABEL[item.status]}</small></button>)}
          {workStatus(work.board) && <p className="settings-hint">{workStatus(work.board)}</p>}
          {recent.slice(0,3).map(task => <button className="station-row" key={task.taskId} type="button" onClick={() => onTask(task.taskId)}><span>{task.title}</span><small>{task.status}</small></button>)}
          {!recent.length && !pending?.length && <p className="settings-hint">{work.error || (pending && work.board ? "暂无待办或关联任务" : "正在读取待办…")}</p>}
        </section>
        <section className="station-card">
          <div className="station-chat-head"><strong>{embedded && <MessagesSquare />}最近聊天</strong>
            {!embedded && <StationChatButton {...props} />}
          </div>
          {embedded && !chats.length && <p className="settings-hint">暂无其他聊天</p>}
          {chats.slice(0,4).map(chat => <button className="station-row" key={chat.id} type="button" onClick={() => onChat(bot,chat)}>
            <span>{botChatName(chat,bot.homeSessionId)}</span><small>{SESSION_LOOK[chat.status].label}</small></button>)}
        </section>
        <button className="station-card station-link" type="button" onClick={() => go("请求记录")}>{embedded && <History />}请求记录 · {requests.length}<ArrowUpRight /></button>
      </div>
      <div>
        <button className="station-card station-sky" type="button" onClick={() => go("成长")}>
          <span className="station-link"><Orbit /> 技能星盘 <ArrowUpRight /></span>
          <span className="station-orbit">
            {embedded && <svg className="station-stars" viewBox="0 0 320 152" fill="none" aria-hidden="true">
              <g stroke="currentColor">
                <ellipse cx="160" cy="76" rx="125" ry="39" transform="rotate(-17 160 76)" />
                <ellipse cx="160" cy="76" rx="96" ry="32" transform="rotate(30 160 76)" opacity=".5" />
                <circle cx="160" cy="76" r="60" strokeDasharray="2 5" />
                <circle cx="160" cy="76" r="42" opacity=".45" />
              </g>
              <g fill="currentColor">{[[47,97,3],[69,122,4],[215,30,3],[263,25,4],[230,123,3],[87,33,3],[119,113,2],[276,68,2],[211,68,2],[125,25,2]].map(([cx,cy,r]) =>
                <circle key={cx} cx={cx} cy={cy} r={r} />)}</g>
              <path fill="currentColor" d="M45 27l2 7 7 2-7 2-2 7-2-7-7-2 7-2zm220 70 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
            </svg>}
            <BotAvatar name={bot.name} avatar={bot.avatar} size={44} /></span>
          <span className="station-row"><span>{bot.skills?.[0]?.name ?? "去星库选择技能"}</span><small>{bot.skills?.length ?? 0} 项生效</small></span>
        </button>
        <div className="station-actions">
          <button type="button" className="btn-ghost small" onClick={() => go("职责与记忆")}><BookOpen />记忆管理</button>
          <button type="button" className="btn-ghost small" onClick={() => go("协作交接")}><Users />邀请协作</button>
        </div>
        <section className="station-card"><button className="station-link" type="button" onClick={() => go("自动化")}>{embedded && <CalendarClock />}自动化 <ArrowUpRight /></button>
          {duties?.slice(0,3).map(d => <div className="station-row" key={d.id}><span title={d.title}>{d.title}</span><small>{d.enabled ? scheduleText(d.schedule) : "未启用"}</small></div>)}
          {!duties?.length && <p className="settings-hint">暂无自动化计划</p>}
        </section>
        <BotDesktop link={link} bot={bot} onClose={onClose} onCollect={() => go("资料收集")} />
      </div>
    </div>
  </div>;
}
