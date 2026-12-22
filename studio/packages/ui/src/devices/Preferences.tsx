import { useEffect, useState } from "react";
import { ArrowRight, CirclePlus, Download, HardDrive, Monitor, RefreshCw, ScanLine, ShieldCheck, Smartphone, Trash2, WifiOff } from "lucide-react";
import type { DeviceState } from "@amo-studio/protocol";
import type { AndroidUpdate } from "./model.js";
import { Bar, Choices, IconButton, Row, Switch, Sheet } from "./controls.js";
import { permissions, reason, type Bridge, type Connection, type Prefs } from "./model.js";

export function Pair({bridge,invite,name,back,done}:{bridge:Bridge;invite:string;name:string;back?:()=>void;done:(s:DeviceState)=>Promise<void>}) {
  const [address,edit]=useState(invite),[code,pin]=useState(""),[device,rename]=useState(name);
  const [busy,setBusy]=useState(false),[error,show]=useState("");
  const link=/^amo-studio:\/\/pair\/([\d.:]+)\/([0-9a-f]{64})\/(\d{6})$/.exec(address.trim());
  const ip=link?.[1]||address.trim();
  async function connect(){
    if(busy)return;
    setBusy(true);show("");
    try{
      const next=await bridge.change({op:"pair",address:/^[\d.]+$/.test(ip)?ip+":47862":ip,code:link?.[3]||code,pin:link?.[2],name:device.trim()});
      await done(next);
    }catch(e){show(reason(e));setBusy(false);}
  }
  return <div className="rw-layer">
    {back&&<Bar back={back} title="添加电脑"/>}
    <div className="rw-scroll rw-pair">
      <div className="rw-pair-icon"><Monitor/><span/><Smartphone/></div>
      <h1>连接工作电脑</h1>
      <p>在电脑的 Studio 打开「设置 → 设备连接」，开启连接并生成邀请。</p>
      <div className="rw-scan"><ScanLine size={20}/><span>{link?"已识别邀请，请确认电脑地址":"用手机相机扫邀请二维码，或填写下方信息"}</span></div>
      <form className="rw-form" onSubmit={e=>{e.preventDefault();void connect();}}>
        <label>电脑地址或邀请链接<input value={link?ip:address} onChange={e=>edit(e.target.value)} autoComplete="off" spellCheck={false} required placeholder="192.168.1.8:47862"/></label>
        {!link&&<label>一次性配对码<input inputMode="numeric" value={code} onChange={e=>pin(e.target.value.replace(/\D/g,"").slice(0,6))} placeholder="电脑上显示的 6 位数字" autoComplete="off"/></label>}
        <label>本设备名称<input value={device} onChange={e=>rename(e.target.value)} maxLength={50} required/></label>
        {error&&<div role="alert" className="rw-alert">{error}</div>}
        <button className="rw-primary" disabled={busy||!ip||!device.trim()||!link&&code.length!==6}>{busy?"正在请求…":"请求配对"}<ArrowRight size={18}/></button>
      </form>
      <p className="rw-hint">配对需要电脑确认。每台电脑可以单独授权和撤销。</p>
    </div>
  </div>;
}


function Address({connection,bridge,close,save}:{connection:Connection;bridge:Bridge;close():void;save:(s:DeviceState)=>Promise<void>}) {
  const [address,edit]=useState(connection.peer.address);
  const [busy,setBusy]=useState(false),[error,show]=useState("");
  const raw=address.trim();
  const target=/^[\d.]+$/.test(raw)?raw+":47862":raw;
  async function apply(){
    if(busy||!target)return;
    setBusy(true);
    try{
      const next=await bridge.change({op:"relocate",id:connection.peer.id,address:target});
      await save(next);close();
    }catch(e){show(reason(e));setBusy(false);}
  }
  return <Sheet title="更改电脑地址" close={()=>{if(!busy)close();}}>
    <form className="rw-form" onSubmit={e=>{e.preventDefault();void apply();}}>
      <p>{connection.peer.name}</p>
      <label>新地址<input value={address} onChange={e=>edit(e.target.value)} autoComplete="off" spellCheck={false} required placeholder="内网 IP 或 IP:端口"/></label>
      <p className="rw-hint">在电脑「设备连接」中先切换监听地址。验证电脑证书和现有授权通过后才会修改，失败时保留原地址。</p>
      {error&&<div role="alert" className="rw-alert">{error}</div>}
      {bridge.discover&&<button className="rw-link" type="button" disabled={busy} onClick={()=>{
        setBusy(true);show("");
        void bridge.discover!(connection.peer.id).then(v=>edit(v.address)).catch(e=>show(reason(e))).finally(()=>setBusy(false));
      }}>在局域网查找这台电脑</button>}
      <button className="rw-primary" disabled={!raw||busy}>{busy?"正在核对电脑…":"验证并保存"}</button>
    </form>
  </Sheet>;
}

export function Devices({bridge,resync,connections,refresh,busy,back,add,remove}:{bridge:Bridge;resync:(s:DeviceState)=>Promise<void>;connections:Connection[];refresh:()=>void;busy:boolean;back:()=>void;add:()=>void;remove:(id:string)=>Promise<void>}) {
  const [error,show]=useState("");
  const [target,choose]=useState<Connection>();
  return <div className="rw-layer">
    <Bar title="我的电脑" back={back} sub={connections.length+" 台已记录"}><IconButton name="刷新" icon={RefreshCw} onClick={refresh} disabled={busy}/></Bar>
    <div className="rw-scroll rw-padded">
      {connections.map(({peer,data,error,last,offline})=><section key={peer.id} className="rw-group rw-device">
        <Row icon={error?WifiOff:Monitor} title={peer.name} sub={peer.address} value={<small className={error?"danger":"live"}>{error?"未连接":offline?"正在同步":data?"在线":"连接中"}</small>}/>
        {error&&<div className="rw-alert">{error}{error.includes("校验码")&&<b className="dc-code">{peer.check}</b>}</div>}
        <dl>
          <dt>访问范围</dt><dd>{data?.directory?.personal?"我的设备 · 含新增内容":data?.directory?"指定项目":"基础连接"}</dd>
          <dt>项目</dt><dd>{data?.catalog?.projects.map(p=>p.name).join("、")||data?.project||"待确认"}</dd>
          <dt>模型渠道</dt><dd>{data?.catalog?.profiles.map(p=>p.name).join("、")||data?.model||"待确认"}</dd>
          <dt>最近同步</dt><dd>{last?new Date(last).toLocaleString("zh-CN",{hour12:false}):"尚未同步"}</dd>
          <dt>连接版本</dt><dd>{data?data.directory?"工作台直连 0.3":data.edition===2?"工作台直连 0.2":"基础直连，建议更新电脑端":"等待连接"}</dd>
        </dl>
        {data&&<><div className="rw-meta"><ShieldCheck size={16}/>当前权限</div>
          <p>{["查看会话",...data.rights.map(r=>permissions[r])].join("、")}</p></>}
        <details><summary>连接诊断与授权说明</summary>
          <p>{error?"请在电脑上确认「允许连接本机」已开启，核对地址，并确保网络互通。更换网络后可修改电脑地址。":"连接通过已配对的电脑证书校验。"} 请在电脑的「设备连接」里调整权限。移除本地记录不会代替电脑撤销授权。</p>
        </details>
        <button className="rw-link" onClick={()=>choose(connections.find(c=>c.peer.id===peer.id))}>更改电脑地址</button>
        <button className="rw-link danger" onClick={()=>{if(confirm("移除 "+peer.name+" 的本地配对、草稿和缓存？"))void remove(peer.id).catch(e=>show(reason(e)));}}>移除这台电脑</button>
      </section>)}
      {error&&<p className="rw-alert">{error}</p>}
      <button className="rw-primary" onClick={add}><CirclePlus size={19}/>添加电脑</button>
    </div>
    {target&&<Address connection={target} bridge={bridge} close={()=>choose(undefined)} save={resync}/>}
  </div>;
}

export function Update({connections,bridge,close,initial,beta,channel}:{connections:Connection[];bridge:Bridge;close:()=>void;initial:AndroidUpdate|null;beta:boolean;channel:(beta:boolean)=>void}) {
  const peers=connections.filter(c=>c.data?.edition===2&&!c.error&&!c.offline);
  const [selected,choose]=useState("");
  const [info,setInfo]=useState<AndroidUpdate|null>(initial);
  const [busy,wait]=useState(false),[note,say]=useState("");
  const [progress,setProgress]=useState(0);
  useEffect(()=>{
    const listener=(e:Event)=>setProgress((e as CustomEvent<number>).detail);
    window.addEventListener("studio-download",listener);
    return ()=>window.removeEventListener("studio-download",listener);
  },[]);
  const version=bridge.version!;
  const available=!!info?.versionCode&&info.versionCode>version.code;
  async function run(){
    if(busy)return;
    wait(true);say("");setProgress(0);
    try{
      if(available&&info&&bridge.install){
        await bridge.install(selected,info.sha256,selected?undefined:info);
        say("请在系统安装界面确认更新。");
      }else if(!selected){
        const result=await bridge.checkGithub!(beta);
        if(!result.versionCode||!result.versionName||!result.size||!result.sha256)say("当前渠道暂无可用版本");
        else if(result.versionCode<=version.code)say("已经是当前渠道的最新版本");
        else setInfo(result as AndroidUpdate);
      }else{
        const {chunk}=await bridge.run(selected,{op:"appUpdate"});
        if(!chunk?.versionCode||!chunk.versionName)throw new Error("未找到可安装的版本");
        setInfo({...chunk,versionCode:chunk.versionCode,versionName:chunk.versionName});
        if(chunk.versionCode<=version.code)say("已经是此电脑提供的最新版本");
      }
    }catch(e){say(reason(e));}finally{wait(false);}
  }
  return <Sheet title="检查更新" close={close}>
    <div className="rw-form"><p>Studio 远程 · 当前版本 {version.name}</p>
      {peers.length>0&&<label>更新来源<select disabled={busy} value={selected} onChange={e=>{choose(e.target.value);setInfo(null);say("");}}><option value="">GitHub</option>{peers.map(c=><option key={c.peer.id} value={c.peer.id}>{c.peer.name} · {c.peer.address}</option>)}</select></label>}
      {!selected&&<label>GitHub 更新渠道<select disabled={busy} value={beta?"beta":"stable"} onChange={e=>{channel(e.target.value==="beta");setInfo(null);say("");}}><option value="stable">正式版</option><option value="beta">正式版和测试版</option></select></label>}
      {available&&<strong>可更新到 {info?.versionName}{info?.preview?" 测试版":""} · {Math.ceil(info!.size/1024)} KB</strong>}
      {available&&busy&&<progress value={progress} max="100" aria-label="下载进度"/>}
      {note&&<p role="status">{note}</p>}
      <button className="rw-primary" disabled={busy||!!selected&&!peers.some(c=>c.peer.id===selected)} onClick={()=>void run()}><Download size={18}/>{busy?available?"下载并验证签名 "+progress+"%":"检查中…":available?"下载并安装":"检查版本"}</button>
      <p className="rw-hint">只接受包名和签名一致的更高版本。更新由你在系统安装界面确认。</p>
    </div>
  </Sheet>;
}

export function Preferences({connections,bridge,prefs,change,devices,add,updates}:{connections:Connection[];bridge:Bridge;prefs:Prefs;change:(p:Partial<Prefs>)=>void;devices:()=>void;add:()=>void;updates:()=>void}) {
  const [tip,say]=useState("");
  const online=connections.filter(c=>c.data&&!c.error&&!c.offline).length;
  async function clear(){
    try {
      await bridge.vault?.clear("pc/");
      change({last:undefined});
      say("已清除本机消息、草稿和上次位置。配对与收藏保留。");
    } catch {say("清理未完成，请稍后重试");}
  }
  return <>
    <header className="rw-mast"><h1>设置</h1></header>
    <div className="rw-scroll rw-settings">
      <section className="rw-group">
        <Row icon={Monitor} title="我的电脑" sub={connections.length+" 台已记录 · "+online+" 台在线"} action={devices}/>
        <Row icon={CirclePlus} title="添加电脑" action={add}/>
      </section>
      <h3>外观与阅读</h3>
      <section className="rw-group">
        <Choices title="主题" items={[["light","浅色"],["dark","深色"],["system","随系统"]]} selected={prefs.theme} choose={v=>change({theme:v})}/>
        <Choices title="正文字号" items={[["标准","标准"],["偏大","偏大"],["大号","大号"]]} selected={prefs.size} choose={v=>change({size:v})}/>
        <div className="rw-sample">消息预览　这是一条会话回复。</div>
        <Switch title="紧凑列表" value={prefs.compact} change={v=>change({compact:v})}/>
        <Switch title="任务下显示最近回复" value={prefs.preview} change={v=>change({preview:v})}/>
      </section>
      <h3>会话</h3>
      <section className="rw-group">
        <Switch title="打开时恢复上次对话" value={prefs.resume} change={v=>change({resume:v})}/>
        <Switch title="显示工具操作" sub="需电脑授权操作明细" value={prefs.showTools} change={v=>change({showTools:v})}/>
        {bridge.vault&&<><Switch title="缓存最近会话和草稿" sub="使用手机密钥加密，断网时可查看已缓存的消息" value={prefs.cache}
          change={v=>{if(v)change({cache:true});else if(confirm("关闭缓存并清除本地会话和草稿？")){change({cache:false});void clear();}}}/>
          <Row icon={Trash2} title="清除本地缓存" action={()=>{if(confirm("清除缓存和未发出的草稿？电脑上的任务不会删除。"))void clear();}}/>
          {tip&&<p role="status" className="rw-hint">{tip}</p>}</>}
      </section>
      <h3>关于</h3>
      <section className="rw-group"><Row icon={HardDrive} title="Studio 远程" sub={bridge.version?"Android · "+bridge.version.name:"Studio 桌面直连"}/>
        {bridge.version&&<Row icon={Download} title="检查更新" action={updates}/>}</section>
      <p className="rw-hint">模型和文件操作在对应电脑上执行。离开本页不会停止任务。</p>
    </div>
  </>;
}
