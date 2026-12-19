import { botItemClosed, BOT_ITEM_STATUS_LABEL, type StudioBot } from "@amo-studio/protocol";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "../lib/markdown.js";
import { isLongPurpose, summarizePurpose } from "./purpose.js";
import { call } from "../host/client.js";
import "./stationDialogOverview.css";
import { ChevronRight, CircleCheck, Folder, Orbit, ArrowUpRight, Users, BookOpen, MessageSquare, CalendarClock, ListChecks, History, MessagesSquare } from "lucide-react";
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

const requestLabels = { queued: "排队中", running: "执行中", waiting: "等待中", completed: "已完成", stopped: "已停止", failed: "失败" };
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", hour12: false });

function Entry({ title, status, time, icon: Icon, done, open }: {
  title: string; status: string; time?: string; icon: typeof MessageSquare; done?: boolean; open(): void;
}) {
  return <button type="button" className="entry" onClick={open}>
    <span className={done ? "disc done" : "disc"}><Icon /></span>
    <span><strong title={title}>{title}</strong><small>{status}{time && "　·　" + dateFormat.format(new Date(time))}</small></span>
    <ChevronRight />
  </button>;
}

function PurposePreview({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = paragraph.current!;
    const measure = () => setOverflow(el.scrollHeight > 3 * parseFloat(getComputedStyle(el).lineHeight) + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return <>
    <p id={id} ref={paragraph} className={expanded ? undefined : "clamped"}>{text || "暂无职责说明"}</p>
    {overflow && <button type="button" className="purpose-toggle" aria-controls={id} aria-expanded={expanded}
      onClick={() => {
        if (expanded) paragraph.current?.closest(".lab-content")?.scrollTo(0,0);
        setExpanded(!expanded);
      }}>{expanded ? "收起职责 ↑" : "展开全部 ↓"}</button>}
  </>;
}

function SkillSky({ bot, open }: { bot: StudioBot; open(): void }) {
  const skills = bot.skills ?? [];
  const [index, select] = useState(0);
  return <section className="universe">
    <svg className="dust" width="100%" height="100%" aria-hidden="true">
      {Array.from({ length: 119 }, (_, i) => <circle key={i} cx={i * 39.127 % 100 + "%"} cy={i * i * 15.329 % 100 + "%"} r="1" fill="white" opacity={.12 + i % 5 * .1} />)}
    </svg>
    <div className="pair"><h3><Orbit />技能星盘</h3><button type="button" onClick={open}>查看成长 <ArrowUpRight /></button></div>
    <div className="cosmos">
      <svg viewBox="0 0 340 181" fill="none" stroke="#afbfff" strokeOpacity=".52" aria-hidden="true">
        <ellipse cx="170" cy="90.5" rx="143" ry="71" />
        <ellipse cx="170" cy="90.5" rx="162" ry="41" transform="rotate(-16 170 90.5)" />
        <ellipse cx="170" cy="90.5" rx="106" ry="54" transform="rotate(27 170 90.5)" strokeOpacity=".29" />
        <circle cx="170" cy="90.5" r="56" strokeDasharray="2 5" /><circle cx="170" cy="90.5" r="44" strokeOpacity=".22" />
      </svg>
      <BotAvatar name={bot.name} avatar={bot.avatar} size={56} />
      {skills.map((skill,i) => {
        const angle = i / skills.length * Math.PI * 2;
        return <button type="button" key={skill.id} title={skill.name} aria-label={skill.name} className={i === index ? "lit" : ""}
          style={{ left: 50 + 42 * Math.cos(angle) + "%", top: 50 + 39 * Math.sin(angle) + "%" }}
          onMouseEnter={() => select(i)} onFocus={() => select(i)} onClick={open} />;
      })}
    </div>
    <div className="starfoot"><strong>{skills[index]?.name ?? skills[0]?.name ?? "尚未分配技能"}</strong><button type="button" onClick={open}>{skills.length} 项生效　›</button></div>
  </section>;
}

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
  const jobSummary = context.teamTasksEnabled && <BotJobSummary source={jobs} workspaces={workspaces} onOpen={key => go("团队工单",key)} onSetup={() => go("接收与接单")} />;
  const preview = embedded ? [] : [...(pending ?? []), ...recent].map(row => ({
    row, attention: "taskId" in row ? workGroup(row) === "需要你" : row.status === "needs_you",
  })).sort((a,b) => Number(b.attention) - Number(a.attention) || b.row.updatedAt.localeCompare(a.row.updatedAt));
  if (!embedded) return <div className="station-dialog-overview">
    <div className="brief">
      <div><h3>职责 <span className="ui-pill">{badge}</span></h3><PurposePreview key={bot.id} text={bot.purpose} /></div>
      <div className="digits">
        <button type="button" onClick={() => go("成长")}><b>{stats?.accepted ?? "—"}</b>验收通过</button>
        <button type="button" onClick={() => go("成长")}><b>{stats?.returned ?? "—"}</b>退回修改</button>
        <button type="button" onClick={() => go("成长")}><b>{bot.skills?.length ?? 0}</b>生效技能</button>
      </div>
    </div>
    <div className="columns">
      <div className="entries">
        {jobSummary}
        <section className="work-preview">
          <div className="pair"><h3><ListChecks />工作清单 <span className="num">{pending && work.board ? preview.length : "—"}</span></h3><button type="button" onClick={() => go("待办与任务")}>全部工作 <ChevronRight /></button></div>
          {preview.slice(0,3).map(({row}) => "taskId" in row
            ? <Entry key={row.taskId} title={row.title} icon={ListChecks} status={row.status} time={row.updatedAt} open={() => onTask(row.taskId)} />
            : <Entry key={row.id} title={row.title} icon={ListChecks} status={BOT_ITEM_STATUS_LABEL[row.status]} time={row.updatedAt} open={() => go("待办与任务")} />)}
          {!recent.length && !pending?.length && <div className="nil"><Folder />{work.error || (pending && work.board ? "暂无待办或关联任务" : "正在读取待办…")}</div>}
        </section>
        <section>
          <div className="pair"><h3><MessagesSquare />最近聊天 <span className="num">{chats.length}</span></h3><StationChatButton {...props} /></div>
          {chats.slice(0,4).map(chat => <Entry key={chat.id} title={botChatName(chat,bot.homeSessionId)} icon={MessageSquare} status={SESSION_LOOK[chat.status].label}
            time={chat.updatedAt} open={() => onChat(bot,chat)} />)}
          {!chats.length && <div className="nil">暂无其他聊天</div>}
        </section>
        <section>
          <div className="pair"><h3><History />请求记录 <span className="num">{requests.length}</span></h3><button type="button" aria-label="查看所有请求记录" onClick={() => go("请求记录")}>查看全部 <ChevronRight /></button></div>
          {requests.slice(0,4).map(row => <Entry key={row.id} title={row.text} status={requestLabels[row.status]} time={row.createdAt}
            icon={row.status === "completed" ? CircleCheck : History} done={row.status === "completed"} open={() => go("请求记录")} />)}
          {!requests.length && <div className="nil">暂无请求记录</div>}
        </section>
      </div>
      <div>
        <SkillSky bot={bot} open={() => go("成长")} />
        <section className="utility">
          <div className="pair"><h3><CalendarClock />自动化</h3><button type="button" onClick={() => go("自动化")}>查看计划 <ChevronRight /></button></div>
          {duties?.slice(0,3).map(d => <button className="plan" type="button" key={d.id} onClick={() => go("自动化")}><span title={d.title}>{d.title}</span><small>{d.enabled ? scheduleText(d.schedule) : "未启用"}</small></button>)}
          {!duties?.length && <p className="settings-hint">暂无自动化计划</p>}
          <div className="station-tools">
            <button type="button" onClick={() => go("职责与记忆")}><BookOpen />记忆管理</button>
            <button type="button" onClick={() => go("协作交接")}><Users />邀请协作</button>
            <BotDesktop compact link={link} bot={bot} onClose={onClose} onCollect={() => go("资料收集")} />
          </div>
        </section>
      </div>
    </div>
  </div>;
  return <div className="station-overview">
    <div className="station-identity">
      <div>
        <strong>职责</strong> <span className="ui-pill">{badge}</span>
        {isLongPurpose(bot.purpose) && <button className="link-btn" type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? "收起职责" : "查看完整职责"}</button>}
        <p title={purpose}>{purpose || "暂无职责说明"}</p>
      </div>
      <span><b>{stats?.accepted ?? "—"}</b>验收通过</span><span><b>{stats?.returned ?? "—"}</b>退回修改</span>
      <span><b>{bot.skills?.length ?? 0}</b>生效技能</span>
    </div>
    {expanded && <section className="station-card" aria-label="完整职责说明"><Markdown source={bot.purpose} /></section>}
    <div className="station-columns">
      <div>
        {jobSummary}
        <section className="station-card">
          <button className="station-link" type="button" onClick={() => go("待办与任务")}><ListChecks />工作清单 <ArrowUpRight /></button>
          {pending?.slice(0,3).map(item => <button className="station-row" key={item.id} type="button" onClick={() => go("待办与任务")}><span>{item.title}</span><small>{BOT_ITEM_STATUS_LABEL[item.status]}</small></button>)}
          {workStatus(work.board) && <p className="settings-hint">{workStatus(work.board)}</p>}
          {recent.slice(0,3).map(task => <button className="station-row" key={task.taskId} type="button" onClick={() => onTask(task.taskId)}><span>{task.title}</span><small>{task.status}</small></button>)}
          {!recent.length && !pending?.length && <p className="settings-hint">{work.error || (pending && work.board ? "暂无待办或关联任务" : "正在读取待办…")}</p>}
        </section>
        <section className="station-card">
          <div className="station-chat-head"><strong><MessagesSquare />最近聊天</strong>
            </div>
          {!chats.length && <p className="settings-hint">暂无其他聊天</p>}
          {chats.slice(0,4).map(chat => <button className="station-row" key={chat.id} type="button" onClick={() => onChat(bot,chat)}>
            <span>{botChatName(chat,bot.homeSessionId)}</span><small>{SESSION_LOOK[chat.status].label}</small></button>)}
        </section>
        <button className="station-card station-link" type="button" onClick={() => go("请求记录")}><History />请求记录 · {requests.length}<ArrowUpRight /></button>
      </div>
      <div>
        <button className="station-card station-sky" type="button" onClick={() => go("成长")}>
          <span className="station-link"><Orbit /> 技能星盘 <ArrowUpRight /></span>
          <span className="station-orbit">
            <svg className="station-stars" viewBox="0 0 320 152" fill="none" aria-hidden="true">
              <g stroke="currentColor">
                <ellipse cx="160" cy="76" rx="125" ry="39" transform="rotate(-17 160 76)" />
                <ellipse cx="160" cy="76" rx="96" ry="32" transform="rotate(30 160 76)" opacity=".5" />
                <circle cx="160" cy="76" r="60" strokeDasharray="2 5" />
                <circle cx="160" cy="76" r="42" opacity=".45" />
              </g>
              <g fill="currentColor">{[[47,97,3],[69,122,4],[215,30,3],[263,25,4],[230,123,3],[87,33,3],[119,113,2],[276,68,2],[211,68,2],[125,25,2]].map(([cx,cy,r]) =>
                <circle key={cx} cx={cx} cy={cy} r={r} />)}</g>
              <path fill="currentColor" d="M45 27l2 7 7 2-7 2-2 7-2-7-7-2 7-2zm220 70 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
            </svg>
            <BotAvatar name={bot.name} avatar={bot.avatar} size={44} /></span>
          <span className="station-row"><span>{bot.skills?.[0]?.name ?? "去星库选择技能"}</span><small>{bot.skills?.length ?? 0} 项生效</small></span>
        </button>
        <div className="station-actions">
          <button type="button" className="btn-ghost small" onClick={() => go("职责与记忆")}><BookOpen />记忆管理</button>
          <button type="button" className="btn-ghost small" onClick={() => go("协作交接")}><Users />邀请协作</button>
        </div>
        <section className="station-card"><button className="station-link" type="button" onClick={() => go("自动化")}><CalendarClock />自动化 <ArrowUpRight /></button>
          {duties?.slice(0,3).map(d => <div className="station-row" key={d.id}><span title={d.title}>{d.title}</span><small>{d.enabled ? scheduleText(d.schedule) : "未启用"}</small></div>)}
          {!duties?.length && <p className="settings-hint">暂无自动化计划</p>}
        </section>
        <BotDesktop link={link} bot={bot} onClose={onClose} onCollect={() => go("资料收集")} />
      </div>
    </div>
  </div>;
}
