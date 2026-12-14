import { useEffect, useState } from "react";
import { ChevronRight, Monitor, Pencil, Plus, RefreshCw } from "lucide-react";
import type { DeviceState } from "@amo-studio/protocol";
import { access, waitingForApproval } from "./desktopModel.js";
import { alive, permissions, reason, type Connection } from "./model.js";
import { useDesk } from "./useDeviceDesk.js";

export function ComputerList() {
  const desk = useDesk();
  const [adding, add] = useState(false);
  const [editing, edit] = useState("");
  const { devices, reload } = desk;
  useEffect(() => { void reload(); }, [reload]);
  if (!devices) return <p role="status">{desk.warning || "正在读取已配对电脑…"}</p>;
  const first = !devices.peers.length;
  return <div className="dc-host dc-client">
    <div className="dc-line">
      <div className="dc-grow"><h3>本机 · {desk.names.local || devices.name}</h3>
        <p>从左上角切换工作电脑。连接对方后，对方仍需单独配对才能访问本机。</p>
      </div>
      <button type="button" onClick={() => edit(editing === "local" ? "" : "local")}><Pencil size={14}/>本机备注</button>
    </div>
    {editing === "local" && <EditComputer close={() => edit("")}/>}
    {!first && <div className="dc-line"><strong className="dc-grow">已配对的电脑 · {desk.peers.length}</strong>
      <button type="button" aria-label="刷新" disabled={desk.loading} onClick={() => void desk.refresh()}><RefreshCw size={14}/>刷新</button>
      <button type="button" onClick={() => add(!adding)}><Plus size={15}/>{adding ? "收起" : "添加电脑"}</button>
    </div>}
    {(first || adding) && <PairComputer name={desk.names.local || devices.name} done={async state => { await desk.resync(state); add(false); edit(""); }}/>}
    {desk.peers.map(c => <ComputerRow key={c.peer.id} c={c} editing={editing === c.peer.id} edit={on => edit(on ? c.peer.id : "")}/>)}
    {desk.warning && <p role="alert">{desk.warning}</p>}
  </div>;
}

function PairComputer({ name, done }: { name: string; done(next: DeviceState): Promise<void> }) {
  const { manager } = useDesk();
  const [address, setAddress] = useState(""), [code, setCode] = useState(""), [label, rename] = useState(name);
  const [busy, setBusy] = useState(false), [error, warn] = useState("");
  const invitation = /^amo-studio:\/\/pair\/([\d.:]+)\/([0-9a-f]{64})\/(\d{6})$/.exec(address.trim());
  const ip = invitation?.[1] || address.trim();
  const pin = invitation?.[3] || code;
  const valid = !!ip && pin.length === 6 && !!label.trim() && !busy;
  async function pair() {
    if (!valid) return;
    setBusy(true);
    warn("");
    try {
      await done(await manager.change({ op: "pair", address: /^[\d.]+$/.test(ip) ? ip + ":47862" : ip,
        pin: invitation?.[2], code: pin, name: label.trim() }));
    } catch (e) { warn(reason(e)); setBusy(false); }
  }
  return <form className="dc-editor" onSubmit={e => { e.preventDefault(); void pair(); }}>
    <header><h3>连接工作电脑</h3><p>请在对方的 Studio 里打开「允许连接本机」，开启连接后生成配对邀请。</p></header>
    <label>电脑地址或邀请链接<input autoComplete="off" spellCheck={false} value={ip === address.trim() ? address : ip}
      placeholder="粘贴邀请链接，或输入 192.168.1.8:47862" onChange={e => setAddress(e.target.value)}/></label>
    {!invitation ? <label>一次性配对码<input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
      autoComplete="off" inputMode="numeric" placeholder="对方屏幕上的 6 位数字"/></label> : <small>已识别邀请链接，请核对电脑地址。</small>}
    <label>本设备名称<input maxLength={50} value={label} onChange={e => rename(e.target.value)} required/></label>
    {error && <p role="alert">{error}</p>}
    <div className="dc-line"><small className="dc-grow">发出请求后，还需要对方核对校验码并授权。</small>
      <button className="dc-primary" disabled={!valid}>{busy ? "正在请求…" : "请求配对"}</button></div>
  </form>;
}

function ComputerRow({ c, editing, edit }: { c: Connection; editing: boolean; edit(on: boolean): void }) {
  const desk = useDesk();
  const { peer, data } = c;
  const [busy, setBusy] = useState(false), [error, warn] = useState("");
  async function forget() {
    if (busy || !confirm("移除「" + peer.name + "」的本地配对、会话缓存和草稿？\n若要撤销访问权限，请同时在对方电脑上撤销授权。")) return;
    setBusy(true);
    try {
      await desk.resync(await desk.manager.change({ op: "forget", id: peer.id }));
      desk.remember(peer.id, "");
    } catch (e) { warn(reason(e)); setBusy(false); }
  }
  return <section className="dc-computer">
    <div className="dc-line">
      <Monitor size={19}/>
      <div className="dc-grow"><strong>{peer.name}</strong><small>{peer.address} · {alive(c) ? "在线 · " : ""}{access(c)}</small></div>
      <button type="button" onClick={() => edit(!editing)}>{editing ? "收起" : "管理"}</button>
      {data && <button className="dc-primary" type="button" onClick={() => desk.open(peer.id, {})}>{alive(c) ? "打开看板" : "查看缓存"}<ChevronRight size={15}/></button>}
    </div>
    {waitingForApproval(c) ? <div className="dc-alert"><p>请在对方电脑输入下方校验码，核对设备名称和授权范围。</p><b className="dc-code">{peer.check}</b></div> :
      c.error && <p role="alert">{c.error}{c.offline && "。请确认对方已开启连接，并核对地址。"}</p>}
    {data && <div><p>{data.directory?.personal ? "我的设备 · 含以后新增的项目、专题和机器人" : "指定项目 · " + (data.catalog?.projects.map(p => p.name).join("、") || data.project)}</p>
      <p>{["查看会话", ...data.rights.map(r => permissions[r])].join("、")}</p></div>}
    {editing && <>
      {data && <p>模型渠道 · {data.catalog?.profiles.map(p => p.name).join("、") || data.model}</p>}
      <EditComputer c={c} close={() => edit(false)}/>
      <div className="dc-line"><small className="dc-grow">更改地址会重新核对电脑身份。访问权限由对方电脑管理。</small>
        <button type="button" disabled={busy} onClick={() => void forget()}>移除这台电脑</button></div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function EditComputer({ c, close }: { c?: Connection; close(): void }) {
  const desk = useDesk();
  const id = c?.peer.id ?? "local";
  const [alias, setAlias] = useState(desk.names[id] ?? ""), [address, setAddress] = useState(c?.peer.address ?? "");
  const [busy, setBusy] = useState(false), [error, warn] = useState("");
  const ip = address.trim();
  const changed = !!c && ip !== c.peer.address;
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      if (changed) await desk.resync(await desk.manager.change({ op: "relocate", id, address: /^[\d.]+$/.test(ip) ? ip + ":47862" : ip }));
      desk.remember(id, alias);
      close();
    } catch (e) { warn(reason(e)); setBusy(false); }
  }
  return <form className="dc-editor" onSubmit={e => { e.preventDefault(); void save(); }}>
    <label>备注名称<input maxLength={32} value={alias} placeholder={c ? "例如，工作电脑 A" : "例如，笔记本 B"} onChange={e => setAlias(e.target.value)}/></label>
    {c && <label>电脑地址<input value={address} onChange={e => setAddress(e.target.value)} spellCheck={false} required/></label>}
    {error && <p role="alert">{error}</p>}
    <div className="dc-line"><small className="dc-grow">备注仅在本机显示，留空恢复原名。</small>
      <button type="button" onClick={close} disabled={busy}>取消</button>
      <button className="dc-primary" disabled={busy || !!c && !ip}>{changed ? "验证并保存" : "保存备注"}</button></div>
  </form>;
}
