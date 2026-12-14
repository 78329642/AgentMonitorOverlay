import { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Info, MessageCirclePlus, MessagesSquare, Plus, Star } from "lucide-react";
import type { DeviceSession } from "@amo-studio/protocol";
import { Chat } from "./Conversation.js";
import { TaskInfo } from "./TaskInfo.js";
import type { Hub } from "./hub.js";
import { useDesk } from "./useDeviceDesk.js";
import { label, needs, threadTree, type Card } from "./model.js";
import { access, newSessionAllowed } from "./desktopModel.js";

export function DesktopTask({ hub, card, session }: { hub: Hub; card: Card; session?: DeviceSession }) {
  const desk = useDesk();
  const { prefs, change } = desk;
  const pc = card.connection;
  const [details, toggle] = useState(false);
  const favorite = prefs.favorites.includes(card.key);
  const start = () => hub.start({ card });
  const permitted = newSessionAllowed(card);
  const isTask = card.kind === "task";
  const project = pc.data?.catalog?.projects.find(p => p.id === session?.workspaceId)?.name ?? card.project;
  const title = isTask ? "任务信息" : card.kind === "bot" ? "机器人信息" : "专题信息";
  return <section className="pc-task" aria-label="远程任务详情">
    <header className="pc-heading">
      <button type="button" aria-label="返回" onClick={hub.back}><ArrowLeft size={15}/>返回</button>
      <h2 title={card.title}>{card.title}</h2>
      {isTask && <button title={favorite ? "取消收藏" : "收藏任务"} aria-pressed={favorite}
        onClick={() => change({ favorites: favorite ? prefs.favorites.filter(k => k !== card.key) : [...prefs.favorites, card.key] })}>
        <Star size={15} fill={favorite ? "currentColor" : "none"}/>
      </button>}
      <span className="pc-spacer"/><span className="pc-path" title={project}>{project}</span>
      <span className="pc-tag" title={pc.peer.name}>远程 · {pc.peer.name}</span>
      <button type="button" className="pc-toggle" title={title} aria-pressed={details} onClick={() => toggle(!details)}><Info size={16}/></button>
    </header>
    <div className="pc-split" data-details={details}>
      <div className="pc-sessions">
        <header><strong>会话</strong>{permitted && <button type="button" title="新会话" aria-label="新会话" onClick={start}><Plus size={17}/></button>}</header>
        <SessionRows card={card} hub={hub} selected={session?.id}/>
      </div>
      <div className="pc-chat rw pc-shared">
        {session ? <Chat desktop key={session.id} card={card} session={session} bridge={hub.bridge} prefs={prefs}
          back={hub.back} refresh={desk.refreshPeer} open={s => hub.open(card,s)} create={start}/> :
          <div className="pc-empty"><MessagesSquare size={28}/><strong>{card.sessions.length ? "选择一个会话" : "还没有会话"}</strong>
            {permitted && <button className="rw-primary" onClick={start}><MessageCirclePlus size={16}/>开始会话</button>}
          </div>}
      </div>
      <aside className="pc-info" aria-label={title}>
        <strong>{title}</strong>
        <dl>
          <dt>执行电脑</dt><dd>{pc.peer.name}</dd>
          <dt>所属项目</dt><dd>{project}</dd>
          {session && <><dt>会话状态</dt><dd>{label(session)}</dd></>}
          <dt>访问权限</dt><dd>{session?.readonly ? "会话只读" : access(pc)}</dd>
        </dl>
        {isTask ? <div className="rw pc-shared"><TaskInfo key={card.key} card={card} hub={hub}/></div> :
          <button className="pc-add" onClick={() => hub.open(card)}>{card.kind === "bot" ? "查看机器人" : "查看专题"}<ChevronRight size={14}/></button>}
      </aside>
    </div>
  </section>;
}

function SessionRows({ card, hub, selected }: { card: Card; hub: Hub; selected?: string }) {
  const groups = threadTree(card.sessions.filter(s => !s.archived));
  const [closed, fold] = useState<string[]>([]);
  const old = card.sessions.filter(s => s.archived);
  const [showOld, toggle] = useState(old.some(s => s.id === selected));
  const row = (s: DeviceSession, depth = 0): React.ReactNode => {
    const children = groups.get(s.id) ?? [];
    const expanded = !closed.includes(s.id);
    const model = card.connection.data?.catalog?.profiles.find(p => p.id === s.profileId)?.name ?? card.connection.data?.model;
    return <div key={s.id} className="pc-branch" data-child={depth > 0 && depth < 4}>
      <div>
        {!!children.length && <button className="pc-fold" title={expanded ? "收起分支" : "展开分支"} aria-expanded={expanded}
          onClick={() => fold(expanded ? [...closed,s.id] : closed.filter(id => id !== s.id))}>
          {expanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
        </button>}
        <button className="pc-session" aria-current={selected === s.id ? "true" : undefined} title={s.name || card.title} onClick={() => hub.open(card,s)}>
          <strong>{s.id === card.bot?.homeSessionId ? "主聊天" : s.name || card.title}</strong>
          <small data-waiting={!!needs(s)}>{s.kind === "sub" ? "子代理" : s.kind === "fork" ? "分支" : model} · {label(s)}</small>
        </button>
      </div>
      {expanded && depth < 30 && children.map(c => row(c,depth+1))}
    </div>;
  };
  return <>{groups.get("")?.map(s => row(s))}{!!old.length && <>
    <button type="button" className="pc-add" onClick={() => toggle(!showOld)}>{showOld ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}已归档 · {old.length}</button>
    {showOld && old.map(s => row(s))}
  </>}</>;
}
