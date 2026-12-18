import { useEffect, useState } from "react";
import type { StudioBot } from "@amo-studio/protocol";
import { showError } from "../lib/toast.js";
import type { BotActionProps } from "./BotActions.js";
import { useLab, labNames, setLab } from "./labFlags.js";
import { LabGuide } from "./LabGuide.js";
import { LabRelay } from "./LabRelay.js";
import { LabTools } from "./LabTools.js";
import { LabStatus } from "./LabStatus.js";
import type { Stop } from "./guideStops.js";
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
import { readStored, writeStored } from "../lib/stored.js";
import { toyKey } from "./botToys.js";
import "./labPanel.css";
import "./station.css";

const sections = [
  ["工作状态", [66,75,77,78,79,80,81,82,83,84,86,89,91,92]],
  ["协作交接", [67,71,72,73,87]],
  ["记忆与工具", [68,70,88,90]],
  ["带我看", [65,93]],
  ["玩法开关", []],
] as const;
function Switches() {
  const enabled = useLab();
  const all = labNames.map((_,i)=>62+i);
  function change(ids:number[], yes:boolean) { if (!setLab(ids,yes)) showError("本机无法保存玩法设置。"); }
  return <div className="bot-brief">
    <div className="bot-pocket-footer">
      <label className="bot-toys"><input type="checkbox" defaultChecked={readStored(toyKey) !== "0"} onChange={event => writeStored(toyKey, event.target.checked ? "1" : "0")} /> 趣味动作 · 牵引线、状态气泡和碰头动画</label>
      <details className="bot-pocket-tips"><summary>拖动小抄</summary><p>拖到回复上获取第二意见，拖到另一位机器人中间组队。按住 Shift 在不同资料上停留收集。进入画布后按住 Ctrl 圈住卡片中心。拖动头像时按住右键移到「框选截图」，看到紫色遮罩就松开鼠标，再按住左键框选，松手加入草稿。按 Esc 或右键取消。</p></details>
    </div>
    <p>开关保存在本机。关闭会隐藏相应入口，不删除已保存的记忆，也不会停止已经发出的请求。原有 01–33 保留。</p>
    <div className="bot-brief-picks"><button className="btn-ghost small" onClick={()=>change(all,false)}>关闭全部新增玩法</button>
      <button className="btn-ghost small" onClick={()=>change(all,true)}>全部开启</button></div>
    <div className="lab-switches">{labNames.map((name,i)=><label key={i}><input type="checkbox" checked={enabled(i+62)} onChange={e=>change([62+i],e.target.checked)}/><b>{62+i}</b>{name}</label>)}</div>
    <p>94 允许把单个头像拖出窗口，松手后读取落点信息。96 同时截取落点附近的可见画面供本机预览。两项都开启时，拖动头像并按住右键移到「框选截图」，紫色遮罩随即淡入。松开鼠标后，按住左键框选，松手加入草稿。移入「框选截图」时按住 Shift 可隐藏工作台。发送前请检查隐私内容。</p>
  </div>;
}
type Props = BotActionProps & {bot:StudioBot; onClose():void; onBusy(b:boolean):void; busy:boolean; start(stops:Stop[]):void; seed?:string; members?:string[]; target?:StationTarget;
  embedded?: { model: string; status: string; page: StationPage; setPage(page: StationPage): void };
};

const tabs = [
  { name: "概览", icon: LayoutGrid, pages: ["概览"] },
  { name: "工作", icon: Activity, pages: ["工作状态","待办与任务","团队工单","请求记录","自动化"] },
  { name: "成长", icon: Orbit, pages: ["成长"] },
  { name: "资料与记忆", icon: BookOpen, pages: ["资料目录","职责与记忆","记忆与工具"] },
  { name: "协作", icon: Users, pages: ["协作交接","组队","带我看"] },
  { name: "设置", icon: Settings2, pages: ["设置","接收与接单","玩法开关"] },
] as const;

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
  const groups = tabs.map(tab => ({ ...tab, pages: tab.pages.filter((page: StationPage) => {
    if (page === "团队工单") return context.teamTasksEnabled;
    const section = sections.find(([title]) => page === title);
    return !section || !section[1].length || section[1].some(enabled);
  }) }));
  const selected = embedded?.page ?? choice.page;
  const active = groups[tabs.findIndex(group => group.pages.some(p => p === selected))] ?? groups[0]!;
  const page: StationPage = active.pages.some(p=>p===selected) ? selected : active.pages[0]!;
  const [seed, setSeed] = useState(props.seed);
  function go(page: StationPage, jobKey?: string) {
    if (page !== "记忆与工具") setSeed(undefined);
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
      case "记忆与工具": return <LabTools {...props} seed={seed}/>;
      case "协作交接": return <LabRelay {...props}/>;
      case "组队": return <StationTeam {...props} />;
      case "带我看": return <LabGuide {...props}/>;
      case "玩法开关": return <Switches/>;
      default: return <StationSettings key={choice.access ? "access" : page} props={props} page={page} go={go} access={choice.access}/>;
    }
  }
  return <div className="lab-panel" data-page={page}>
    {embedded && <TeamStationHeader {...props} model={embedded.model} status={embedded.status} />}
    <nav aria-label="工位分区" className="station-tabs">{groups.map(({ name, icon: Icon, pages }) =>
      <button type="button" key={name} disabled={busy} aria-current={active.name===name?"page":undefined} onClick={()=>go(pages[0]!)}><Icon/>{name}</button>
    )}</nav>
    {active.pages.length > 1 && <div className="bot-brief-picks lab-tabs">{active.pages.map(name=>
      <button className="btn-ghost small" type="button" key={name} disabled={busy} aria-pressed={name===page} onClick={()=>go(name)}>{name==="设置"?"机器人配置":name}</button>
    )}</div>}
    <div key={page} className="lab-content">{body()}</div>
  </div>;
}
