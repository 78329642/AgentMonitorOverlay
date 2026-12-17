import { botItemClosed, BOT_ITEM_STATUS_LABEL, type StudioBot } from "@amo-studio/protocol";
import { Orbit, ArrowUpRight, Users, BookOpen } from "lucide-react";
import { useDuty } from "../duty/duty.js";
import { COLUMN_NAMES, SESSION_LOOK } from "../lib/status.js";
import { scheduleText } from "../settings/DutyPage.js";
import { BotJobSummary, usePlaneJobs } from "../teamtasks/PlaneBotJobs.js";
import type { BotActionProps } from "./BotActions.js";
import { BotAvatar } from "./BotAvatar.js";
import { BotDesktop } from "./BotDesktop.js";
import { useBotItems } from "./BotItems.js";
import type { StationPage } from "./botSurface.js";
import { botChatName } from "./roster.js";
import { useDeliverySummary, useStationRequests } from "./stationData.js";

export function StationOverview({ bot, context, link, tasks, sessions, workspaces, onTask, onChat, onClose, go }: BotActionProps & {
  bot: StudioBot; onClose(): void; go(page: StationPage, jobKey?: string): void;
}) {
  const { stats, badge } = useDeliverySummary(link, bot.id);
  const [items] = useBotItems(link, bot.id);
  const [requests] = useStationRequests(link, bot);
  const jobs = usePlaneJobs(link, bot.id, context.teamTasksEnabled);
  const duties = useDuty()?.items.filter(d => d.action.kind === "bot" && d.action.botId === bot.id);
  const pending = items?.filter(item => !botItemClosed(item.status));
  const recent = tasks.filter(t => !t.archivedAt && !t.remote && !t.botId && !jobs.visible.some(j => j.taskId === t.id || j.rootTaskId === t.id) &&
    (t.holderBot?.id === bot.id || t.capabilityBots?.some(b => b.id === bot.id) || t.botParticipation?.some(b => b.id === bot.id)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const chats = sessions.filter(s => bot.taskId && s.taskId === bot.taskId && !s.archivedAt && s.kind === "main" && !s.parentId &&
    !jobs.visible.some(j => j.botSessionId === s.id)).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  return <div className="station-overview">
    <div className="station-identity">
      <BotAvatar name={bot.name} avatar={bot.avatar} size={48} />
      <div><strong>{bot.name}</strong> <span className="ui-pill">{badge}</span><p title={bot.purpose}>{bot.purpose || "暂无职责说明"}</p></div>
      <span><b>{stats?.accepted ?? "—"}</b>验收通过</span><span><b>{stats?.returned ?? "—"}</b>退回修改</span>
      <span><b>{bot.skills?.length ?? 0}</b>生效技能</span>
    </div>
    <div className="station-columns">
      <div>
        {context.teamTasksEnabled && <BotJobSummary source={jobs} workspaces={workspaces} onOpen={key => go("团队工单",key)} onSetup={() => go("接收与接单")} />}
        <section className="station-card">
          <button className="station-link" type="button" onClick={() => go("待办与任务")}>待办与任务 <ArrowUpRight /></button>
          {pending?.slice(0,3).map(item => <button className="station-row" key={item.id} type="button" onClick={() => go("待办与任务")}><span>{item.title}</span><small>{BOT_ITEM_STATUS_LABEL[item.status]}</small></button>)}
          {recent.slice(0,3).map(task => <button className="station-row" key={task.id} type="button" onClick={() => onTask(task.id)}><span>{task.title}</span><small>{COLUMN_NAMES[task.column]}</small></button>)}
          {!recent.length && !pending?.length && <p className="settings-hint">{pending ? "暂无待办或关联任务" : "正在读取待办…"}</p>}
        </section>
        {!!chats.length && <section className="station-card"><strong>最近聊天</strong>
          {chats.slice(0,4).map(chat => <button className="station-row" key={chat.id} type="button" onClick={() => onChat(bot,chat)}>
            <span>{botChatName(chat,bot.homeSessionId)}</span><small>{SESSION_LOOK[chat.status].label}</small></button>)}
        </section>}
        <button className="station-card station-link" type="button" onClick={() => go("请求记录")}>请求记录 · {requests.length}<ArrowUpRight /></button>
      </div>
      <div>
        <button className="station-card station-sky" type="button" onClick={() => go("成长")}>
          <span className="station-link"><Orbit /> 技能星盘 <ArrowUpRight /></span>
          <span className="station-orbit"><BotAvatar name={bot.name} avatar={bot.avatar} size={44} /></span>
          <span className="station-row"><span>{bot.skills?.[0]?.name ?? "去星库选择技能"}</span><small>{bot.skills?.length ?? 0} 项生效</small></span>
        </button>
        <div className="station-actions">
          <button type="button" className="btn-ghost small" onClick={() => go("职责与记忆")}><BookOpen />职责与记忆</button>
          <button type="button" className="btn-ghost small" onClick={() => go("组队")}><Users />找搭档</button>
        </div>
        <section className="station-card"><button className="station-link" type="button" onClick={() => go("自动化")}>自动化 <ArrowUpRight /></button>
          {duties?.slice(0,3).map(d => <div className="station-row" key={d.id}><span title={d.title}>{d.title}</span><small>{d.enabled ? scheduleText(d.schedule) : "未启用"}</small></div>)}
          {!duties?.length && <p className="settings-hint">暂无自动化计划</p>}
        </section>
        <BotDesktop link={link} bot={bot} onClose={onClose} />
      </div>
    </div>
  </div>;
}
