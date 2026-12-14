import { useEffect, useState } from "react";
import { MonitorOff, RefreshCw, ShieldAlert, WifiOff, X } from "lucide-react";
import type { DevicePeer, DeviceSession } from "@amo-studio/protocol";
import { PaneBoundary } from "../lib/ErrorBoundary.js";
import { ThemeShortcut } from "../shell/WorkbenchShortcuts.js";
import { TopBar, type useFocusToggle } from "../shell/TopBar.js";
import type { AnyViewDef } from "../shell/views.js";
import { useDesk } from "./useDeviceDesk.js";
import { ComputerSwitch, DeviceInbox, PendingButton } from "./DeviceSwitch.js";
import { DesktopBoard, DesktopNav, type Editor } from "./DesktopBoard.js";
import { DesktopTask } from "./DesktopTask.js";
import { access, threadFor, waitingForApproval } from "./desktopModel.js";
import { has, type Hub } from "./hub.js";
import { NewWork, type Start } from "./Task.js";
import { TopicEditor } from "./Directory.js";
import { BotEditor, GroupEditor, GroupPage, RobotPage } from "./Robot.js";
import { alive, type Card } from "./model.js";
import "./workbench.css";
import "./directory.css";
import "./desktopShared.css";

interface Props {
  views: AnyViewDef[];
  focus: ReturnType<typeof useFocusToggle>;
  mark?: string;
  settingsOpen: boolean;
  settings(): void;
}

export function DesktopWorkspace(props: Props) {
  const desk = useDesk();
  return <ComputerPage key={desk.current?.data?.scope ?? (desk.current?.data ? "legacy" : "waiting")} {...props}/>;
}

function ComputerPage({ views, focus, mark, settingsOpen, settings }: Props) {
  const desk = useDesk();
  const { selected, current: pc, bridge, place, trail, step, visit, inbox, setInbox, read, refreshPeer } = desk;
  const [start, compose] = useState<Start>();
  const [editor, edit] = useState<Editor>();
  const [notice, show] = useState("");
  const [entering, enter] = useState<string>();
  const cards = desk.cards.filter(t => t.connection.peer.id === selected);
  const folder = cards.find(t => t.taskId === place.folder);
  const picked = cards.find(t => t.taskId === place.card);
  const session = picked?.sessions.find(s => s.id === place.session);
  const canCreate = !!pc && (has(pc,"create") || !!pc.data?.directory?.personal && has(pc,"organize"));
  const canBack = inbox || trail.index > 0 || !!place.card || !!place.folder;
  const canForward = !inbox && trail.index < trail.places.length - 1;
  const pending = !!pc && waitingForApproval(pc);
  function back() {
    if (inbox || trail.index > 0) step(-1);
    else if (place.card || place.folder) visit({},true);
  }
  const go = (dir: -1 | 1) => dir < 0 ? back() : step(1);
  function open(card: Card, s?: DeviceSession) {
    if (card.connection.peer.id !== selected) return;
    if (!s && (card.kind === "topic" || card.kind === "project")) {
      visit({folder:card.taskId}); return;
    }
    const choice = s ?? (card.kind === "task" ? threadFor(card) : undefined);
    visit({ folder: place.folder, card: card.taskId, session: choice?.id }, !!choice && place.card === card.taskId && !!place.session);
  }
  function create() {
    if (!pc || !canCreate) return;
    setInbox(false);
    const context = picked ?? folder;
    compose({ computer: selected, workspaceId: context?.workspaceId, topicId: context?.topicId });
  }
  async function created(peer: DevicePeer, sessionId?: string) {
    compose(undefined);
    if (sessionId) enter(sessionId);
    else {
      show("已保存到 " + peer.name + " 的待办");
      visit({folder:place.folder});
    }
    await read(peer,true);
  }
  const hub: Hub = {
    cards, bridge, connections: pc ? [pc] : [], open, back, start: compose, message: show,
    sync: c => read(c.peer,true),
    enter: (c, reply) => { if (c.peer.id === selected && reply.sessionId) enter(reply.sessionId); },
  };
  useEffect(() => {
    if (!entering) return;
    const card = cards.find(row => row.sessions.some(s => s.id === entering));
    if (card) { open(card, card.sessions.find(s => s.id === entering)); enter(undefined); }
  }, [entering,desk.cards]);
  useEffect(() => {
    if (!entering) return;
    const timer = setTimeout(() => { enter(undefined); show("已提交，请刷新看板核对执行结果"); },12000);
    return () => clearTimeout(timer);
  }, [entering]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => show(""),4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const modal = () => settingsOpen || document.querySelector('dialog[open], [aria-modal="true"], [popover]:popover-open');
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || modal()) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault(); create();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault(); go(e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === "Escape" && inbox) { e.preventDefault(); setInbox(false); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !picked && !inbox) {
        e.preventDefault(); document.querySelector<HTMLInputElement>(".pc-search input")?.focus();
      }
    }
    function mouse(e: MouseEvent) {
      if (modal() || e.defaultPrevented || e.button !== 3 && e.button !== 4) return;
      e.preventDefault(); go(e.button === 3 ? -1 : 1);
    }
    window.addEventListener("keydown",key);
    window.addEventListener("mouseup",mouse);
    return () => { window.removeEventListener("keydown",key); window.removeEventListener("mouseup",mouse); };
  });
  const name = pc?.peer.name || "远程电脑";
  function page() {
    if (inbox) return <DeviceInbox/>;
    if (entering) return <div className="pc-empty" role="status">正在打开新会话…</div>;
    if (!pc?.data) {
      const loading = pc && !pc.error;
      const Icon = pc?.offline ? WifiOff : loading ? RefreshCw : ShieldAlert;
      return <div className="pc-empty" role="status">
        <Icon size={32}/><strong>{loading ? "正在连接 " + name : !pc ? "本机已移除此配对" : pending ? "等待对方确认" : pc.offline ? name + " 已离线" : "无法访问 " + name}</strong>
        {pc?.error && <p>{pc.error}</p>}
        <div>{pc && !loading && <button onClick={refreshPeer}>重新连接</button>}
          <button onClick={desk.manage}>管理设备与授权</button><button className="btn-primary" onClick={() => desk.open("")}>返回本机</button></div>
      </div>;
    }
    if (place.card && !picked || place.folder && !folder || place.session && !session) {
      return <div className="pc-empty" role="status"><MonitorOff size={30}/><strong>内容已移除或访问范围已变化</strong>
        <button onClick={() => visit({})}>回到这台电脑的看板</button></div>;
    }
    if (picked) {
      if (picked.kind === "bot" && !session) return <div className="rw pc-shared pc-profile"><RobotPage key={picked.key} card={picked} hub={hub}/></div>;
      if (picked.kind === "group") return <div className="rw pc-shared pc-profile"><GroupPage key={picked.key} card={picked} hub={hub}/></div>;
      return <DesktopTask key={picked.key} card={picked} session={session} hub={hub}/>;
    }
    return <DesktopBoard hub={hub} folder={folder} pc={pc} edit={edit} create={canCreate ? create : undefined}/>;
  }
  return <>
    <TopBar computer={<ComputerSwitch/>} mark={mark} scopeName="" focus={focus} needs={0} nav={{canBack,canForward,go}}
      onView={() => visit({})}
      bar={{
        views, view: {kind:"board"}, scope: {kind:"all"}, onView: () => visit({}), onNew: create,
        destination:name, disableNew:!canCreate, search:<div className="wb-search-tools"><PendingButton mode="toolbar"/><ThemeShortcut/></div>,
      }}/>
    <div className="body pc-workspace" data-testid="remote-desktop">
      {pc && <DesktopNav pc={pc} hub={hub} settings={settings} edit={edit}/>}
      <main className="main-col pc-main">
        {pc?.offline && pc.data && !inbox && <div className="pc-offline" role="status"><WifiOff size={15}/>
          {name} 已离线 · 显示上次同步的内容，草稿不会自动发送。<button onClick={refreshPeer}>重新连接</button>
        </div>}
        <PaneBoundary resetKey={selected + JSON.stringify(place) + inbox}>{page()}</PaneBoundary>
        {pc && <div className="rw pc-shared pc-dialog-host">
          {editor === "topic" && <TopicEditor hub={hub} targets={[pc]} project={folder?.kind === "project" ? folder.entityId : undefined} close={() => edit(undefined)}/>}
          {editor === "editTopic" && folder && <TopicEditor hub={hub} targets={[pc]} card={folder} close={() => edit(undefined)}/>}
          {editor === "bot" && <BotEditor hub={hub} targets={[pc]} close={() => edit(undefined)}/>}
          {editor === "group" && <GroupEditor hub={hub} targets={[pc]} close={() => edit(undefined)}/>}
          {start && <NewWork desktop bridge={bridge} connections={[pc]} start={start} close={() => compose(undefined)} done={created}/>}
        </div>}
        {notice && <div className="pc-notice" role="status">{notice}<button aria-label="关闭提示" onClick={() => show("")}><X size={14}/></button></div>}
      </main>
    </div>
    <footer className="pc-status">
      <i className="pc-dot" data-state={pc && alive(pc) ? "online" : "offline"}/>
      <span title={pc?.peer.address}>{name} · {pc ? access(pc) : "未连接"}</span>
      {pc?.data && <small>{pc.data.directory?.personal ? "我的设备" : "指定项目"} · {inbox ? "选择提醒后进入对应电脑" : pc.offline ? "离线只读" : "任务由这台远程电脑执行"}</small>}
      <button onClick={() => desk.open("")}>返回本机</button>
    </footer>
  </>;
}
