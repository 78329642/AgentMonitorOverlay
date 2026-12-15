import { useId, useRef, useState } from "react";
import { ArrowLeft, Bell, Check, ChevronDown, ChevronRight, Inbox, Monitor, MonitorCog } from "lucide-react";
import { alive } from "./model.js";
import { access, waitingForApproval } from "./desktopModel.js";
import { useDesk } from "./useDeviceDesk.js";
import "./desktop.css";

export function ComputerSwitch() {
  const desk = useDesk();
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const { current: pc, selected, localName } = desk;
  // 远程工作台断线后仍需能切回本机。
  if (!selected && !desk.peers.some(alive)) return null;
  const label = pc?.peer.name ?? (selected ? "远程电脑" : localName);
  const status = pc ? access(pc) : selected ? "已断开" : "当前电脑";
  const dot = !selected || pc && alive(pc) ? "online" : pc && !pc.error ? "connecting" : "offline";
  return <>
    <button type="button" className="pc-switch" popoverTarget={id} aria-controls={id} aria-expanded={open}
      aria-label={"切换电脑，当前为" + (selected ? "远程 · " : "") + label} title={label + " · " + status} data-remote={!!selected}>
      <Monitor size={15}/><span>{label}</span><i className="pc-dot" data-state={dot}/><ChevronDown size={13}/>
    </button>
    <div id={id} className="pc-pop" ref={panel} popover="auto" role="group" aria-label="选择工作电脑"
      onToggle={e => setOpen(e.newState === "open")} onClick={e => { if ((e.target as Element).closest("button")) panel.current?.hidePopover(); }}>
      <button type="button" aria-pressed={!selected} onClick={() => desk.open("")}>
        <i className="pc-dot" data-state="online"/><span><b>{localName}</b><small>{desk.devices?.name || "当前使用的电脑"}</small></span>{!selected && <Check size={16}/>}
      </button>
      {desk.peers.map(c => {
        const current = c.peer.id === selected;
        return <button key={c.peer.id} type="button" aria-pressed={current} title={c.peer.name + " · " + c.peer.address}
          onClick={() => waitingForApproval(c) ? desk.manage() : desk.open(c.peer.id)}>
          <i className="pc-dot" data-state={alive(c) ? "online" : c.error ? "offline" : "connecting"}/>
          <span><b>{c.peer.name}</b><small>{alive(c) ? "在线 · " : ""}{access(c)} · {c.peer.address}</small></span>
          {current && <Check size={16}/>}
        </button>;
      })}
      <button type="button" className="pc-config" onClick={desk.manage}><MonitorCog size={16}/>管理设备与授权</button>
    </div>
  </>;
}

export function PendingButton({ mode }: { mode: "toolbar" | "sidebar" | "rail" }) {
  const desk = useDesk();
  const toolbar = mode === "toolbar", rail = mode === "rail";
  return <button type="button" className={toolbar ? "pc-bell" : rail ? "nav-rail-btn" : "nav-row nav-shortcut"}
    aria-label={toolbar ? "待处理通知" : "跨设备待处理"} aria-pressed={desk.inbox} title={"跨设备待处理（" + desk.count + "）"}
    onClick={() => desk.setInbox(!desk.inbox)}>
    <Bell size={16}/>{!rail && <span className="name">{toolbar ? "待你处理" : "跨设备待处理"}</span>}
    {desk.count > 0 && <span className={toolbar ? "pc-badge" : rail ? "nav-rail-pip attention" : "nav-count"}>{desk.count}</span>}
  </button>;
}

export function DeviceInbox() {
  const desk = useDesk();
  const rows = [
    ...desk.notices.map(n => ({
      ...n, name: desk.peers.find(p => p.peer.id === n.peer)!.peer.name, pick: () => desk.open(n.peer, n.place),
    })),
    ...desk.localItems.map(item => ({
      ...item, id: "local/" + item.id, name: desk.localName, pick: () => { desk.open(""); item.pick(); },
    })),
  ];
  const offline = desk.peers.filter(c => !alive(c));
  return <section className="pc-inbox" aria-label="跨设备待处理">
    <header className="pc-heading">
      <button onClick={() => desk.setInbox(false)}><ArrowLeft size={15}/>返回</button><h2>待你处理</h2><span className="pc-tag">全部设备</span>
    </header>
    <div className="pc-list">
      {offline.length > 0 && <p className="pc-missing">未同步 · {offline.map(c => c.peer.name + "（" + access(c) + "）").join("、")}</p>}
      {rows.length > 0 ? <div>{rows.map(row =>
        <button type="button" className="pc-reminder" key={row.id} onClick={row.pick}>
          <span className="pc-tag" title={row.name}>{row.name}</span><strong>{row.title}</strong><small>{row.detail}</small><ChevronRight size={15}/>
        </button>)}</div> :
        <div className="pc-empty"><Inbox size={32}/><strong>{offline.length ? "已连接的电脑暂无待处理事项" : "暂无待处理事项"}</strong></div>}
    </div>
  </section>;
}
