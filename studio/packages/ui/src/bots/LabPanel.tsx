import { useEffect, useState } from "react";
import type { StudioBot } from "@amo-studio/protocol";
import { showError } from "../lib/toast.js";
import type { BotActionProps } from "./BotActions.js";
import { useLab } from "./labFlags.js";
import { LabRelay } from "./LabRelay.js";
import { MemoryAppend } from "./LabTools.js";
import { LabStatus } from "./LabStatus.js";
import { StationMaterials } from "./StationMaterials.js";
import { Activity, LayoutGrid, Orbit, Users, Settings2, BookOpen } from "lucide-react";
import { OPEN_SETTINGS_EVENT } from "../mcp/shared.js";
import { useDuty } from "../duty/duty.js";
import { openGorillaSettings } from "../platforms/gorilla/navigation.js";
import { PlaneBotJobs } from "../teamtasks/PlaneBotJobs.js";
import { BotDuo } from "./BotDuo.js";
import { BotGrowth } from "./BotGrowth.js";
import { BotHeldCards } from "./BotHeldCards.js";
import { BotItemList, useBotItems } from "./BotItems.js";
import { BotRequestList } from "./BotRequests.js";
import { BotShare } from "./BotShare.js";
import { BotWorkspaceFiles } from "./BotWorkspaceFiles.js";
import { BotWorkspaceSettings } from "./BotsPage.js";
import type { StationPage, StationTarget } from "./botSurface.js";
import { useBotGroups } from "./roster.js";
import { useStationRequests } from "./stationData.js";
import { StationOverview, TeamStationHeader } from "./StationOverview.js";
import { BotWorkList, useBotWork } from "./BotWork.js";
import "./labPanel.css";
import "./station.css";

type Props = BotActionProps & {bot:StudioBot; onClose():void; onBusy(b:boolean):void; busy:boolean; seed?:string; members?:string[]; target?:StationTarget;
  embedded?: { model: string; status: string; page: StationPage; setPage(page: StationPage): void };
};

const tabs = [
  { name: "概览", icon: LayoutGrid, pages: ["概览"] },
  { name: "工作", icon: Activity, pages: ["待办与任务","工作状态","团队工单","请求记录","自动化"] },
  { name: "成长", icon: Orbit, pages: ["成长"] },
  { name: "资料与记忆", icon: BookOpen, pages: ["资料目录","职责与记忆","资料收集"] },
  { name: "协作", icon: Users, pages: ["协作交接","组队"] },
  { name: "设置", icon: Settings2, pages: ["设置","接收与接单"] },
] as const;

// 保留既有路由兼容旧入口，记忆追加和编辑共用一个导航项。
const pageLabels: Partial<Record<StationPage, string>> = {
  "工作状态": "执行记录",
  "待办与任务": "工作清单",
  "职责与记忆": "记忆管理",
  "协作交接": "邀请协作",
  "组队": "群组",
  "设置": "机器人配置",
};

function Requests({ link, bot, context, bots, onCanvas, open }: Props & { open(id:string, session?:string):void }) {
  const [rows,,reload] = useStationRequests(link,bot);
  const { tasks, topics, profiles, workspaces } = context.state;
  const filters = {
    "全部": rows,
    "待处理": rows.filter(row => row.status !== "completed" && row.status !== "stopped"),
    "已完成": rows.filter(row => row.status === "completed"),
  };
  const [filter, setFilter] = useState<keyof typeof filters>("全部");
  const shown = filters[filter];
  return rows.length ? <>
    <div className="bot-brief-picks" role="group" aria-label="筛选请求记录">
      {(["全部", "待处理", "已完成"] as const).map(name => <button key={name} className="btn-ghost small" type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>{name} ({filters[name].length})</button>)}
    </div>
    {!shown.length && <p className="settings-hint">当前筛选下没有请求记录。</p>}
    <BotRequestList rows={shown} bots={bots} onOpen={open} onChanged={reload}
    leadDirectory={{ link, bots, tasks, topics, profiles, workspaces, decisions: context.data.openDecisions, onCanvas, onTask: open }} />
  </> : <p className="settings-hint">暂无请求记录</p>;
}

function Tasks(props: Props) {
  const { bot, link, onChat, sessions, tasks, workspaces, onTask } = props;
  const [items,reload] = useBotItems(link,bot.id);
  const work = useBotWork(link, bot.id);
  return <>
    <BotWorkList work={work} link={link} bot={bot} items={items ?? []} online={props.context.online} onOpen={onTask}
      directory={{ link, bots: props.bots, tasks, topics: props.context.state.topics, profiles: props.context.state.profiles, workspaces, onCanvas: props.onCanvas, onTask }} />
    <BotItemList link={link} bot={bot} items={items ?? []} reload={reload} work={work.board?.cards} onOpenTask={onTask} onOpenChat={id => {
      const chat = sessions.find(s => s.id === id && s.taskId === bot.taskId);
      if (chat) onChat(bot,chat); else showError("这个聊天已经不在了。");
    }}/>
    {items && !items.length && <p className="settings-hint">暂无待办事项</p>}
    <BotHeldCards link={link} bot={bot} tasks={tasks} workspaces={workspaces} onOpen={onTask} />
  </>;
}

function StationTeam(props: Props) {
  const groups = useBotGroups(props.link);
  return <BotDuo {...props} groups={groups} initialIds={props.members ?? [props.bot.id]} />;
}

function StationSettings({ props, page, go, access }: { props: Props; page: StationPage; go(page: StationPage): void; access?: boolean }) {
  const { bot, link, context, onChat, onClose } = props;
  const [sharing,share] = useState(false);
  const duty = useDuty();
  const initialSection = access ? "access" : page === "自动化" ? "automation" : page === "职责与记忆" ? "memory" : page === "接收与接单" ? "reception" : "overview";
  return <>
    <BotWorkspaceSettings bot={bot} link={link} state={context.state} initialSection={initialSection}
      onBack={() => go(page === "设置" && !access ? "概览" : "设置")} onDeleted={() => { onClose(); context.setView({kind:"bots"}); }} onOpenChat={s=>onChat(bot,s)}
      onOpenConnectors={() => { onClose(); openGorillaSettings({ section: "chat", botId: bot.id }); }} onShare={() => share(true)} />
    {sharing && <BotShare bot={bot} runtime={props.profiles.find(p=>p.id===bot.profileId)?.runtime}
      jobs={duty?.items.filter(d=>d.action.kind==="bot" && d.action.botId===bot.id) ?? []} onClose={()=>share(false)} />}
  </>;
}

export function LabPanel(props: Props) {
  const { bot, busy, context, target, embedded, onChat, onTask, onClose } = props;
  useEffect(() => {
    if (embedded) return;
    window.addEventListener(OPEN_SETTINGS_EVENT, onClose);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, onClose);
  }, [onClose, embedded]);
  const enabled = useLab();
  const [choice,choose] = useState<StationTarget>(target ?? {page:props.seed ? "记忆与工具" : "概览"});
  const groups = tabs.map(tab => ({ ...tab, pages: tab.pages.filter(page => page !== "团队工单" || context.teamTasksEnabled) }));
  const route = embedded?.page ?? choice.page;
  const selected = route === "记忆与工具" ? "职责与记忆" : route;
  const active = groups[tabs.findIndex(group => group.pages.some(p => p === selected))] ?? groups[0]!;
  const page: StationPage = active.pages.some(p=>p===selected) ? selected : active.pages[0]!;
  const [seed, setSeed] = useState(props.seed);
  function go(page: StationPage, jobKey?: string) {
    setSeed(undefined);
    embedded?.setPage(page);
    choose({page,jobKey});
  }
  function open(taskId:string, sessionId?:string) {
    const chat = props.sessions.find(s=>s.id===sessionId && s.taskId===taskId && taskId===bot.taskId);
    if (chat) onChat(bot,chat); else onTask(taskId,sessionId);
  }
  function body() {
    switch (page) {
      case "概览": return <StationOverview {...props} embedded={!!embedded} go={go} />;
      case "工作状态": return <LabStatus {...props}/>;
      case "团队工单": return <PlaneBotJobs link={props.link} botId={bot.id} initialJob={choice.jobKey} onOpen={open} onLeave={onClose} station showEmpty />;
      case "请求记录": return <Requests {...props} open={open} />;
      case "待办与任务": return <Tasks {...props} />;
      case "成长": return <BotGrowth {...props} partner={props.bots.find(b => b.id === props.members?.[1])}/>;
      case "资料目录": return <BotWorkspaceFiles link={props.link} bot={bot} />;
      case "资料收集": return <StationMaterials {...props} onRemember={enabled(70) ? text => { go("职责与记忆"); setSeed(text); } : undefined} />;
      case "协作交接": return <LabRelay {...props}/>;
      case "组队": return <StationTeam {...props} />;
      default:
        if (page === "职责与记忆" && seed !== undefined) return <MemoryAppend {...props} seed={seed} />;
        return <StationSettings key={choice.access ? "access" : page} props={props} page={page} go={go} access={choice.access}/>;
    }
  }
  return <div className="lab-panel" data-page={page}>
    {embedded && <TeamStationHeader {...props} model={embedded.model} status={embedded.status} />}
    <nav aria-label="工位分区" className="station-tabs">{groups.map(({ name, icon: Icon, pages }) =>
      <button type="button" key={name} disabled={busy} aria-current={active.name===name?"page":undefined} onClick={()=>go(pages[0]!)}><Icon/>{name}</button>
    )}</nav>
    {active.pages.length > 1 && <div className="bot-brief-picks lab-tabs">{active.pages.map(name=>
      <button className="btn-ghost small" type="button" key={name} disabled={busy} aria-pressed={name===page} onClick={()=>go(name)}>{pageLabels[name] ?? name}</button>
    )}</div>}
    <div key={page} className="lab-content">{body()}</div>
  </div>;
}
