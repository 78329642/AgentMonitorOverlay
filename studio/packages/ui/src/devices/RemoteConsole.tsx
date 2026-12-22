import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScanLine, ArrowRight, Bot, Layers, Bookmark, ChevronDown, Folder, Inbox, LayoutList, Monitor, Plus, RefreshCw, Search, Settings2, Star, WifiOff, X, MessagesSquare, type LucideIcon } from "lucide-react";
import type { DevicePeer, DeviceSession } from "@amo-studio/protocol";
import { MobileTools } from "./MobileTools.js";
import { FocusPage, type FocusPageName } from "./FocusPage.js";
import { focusRows } from "./focusModel.js";
import { cardsFor, focusLocation, type Inbox as PhoneInbox, type FocusTarget, when, type AndroidUpdate, type Bridge, type Card, type Location } from "./model.js";
import { Bar, Busy, Empty, IconButton, State } from "./controls.js";
import { useDevices } from "./useDevices.js";
import { Chat } from "./Conversation.js";
import { Task, NewWork, type Start } from "./Task.js";
import { Devices, Pair, Preferences, Update } from "./Preferences.js";
import { Directory, FolderPage, type DirectoryKind } from "./Directory.js";
import { RobotPage, GroupPage } from "./Robot.js";
import { CardGlyph, type Hub } from "./hub.js";
import { boardLabels, projectKey } from "./model.js";
import "./workbench.css";
import "./directory.css";
export type { Bridge } from "./model.js";
export { reason } from "./model.js";

type Tab="home"|"saved"|"settings"|DirectoryKind;
const tabs:[Tab,string,LucideIcon][]=[["home","工作台",LayoutList],["project","项目",Folder],["topic","专题",Layers],["bot","机器人",Bot],["settings","设置",Settings2]];
const root:Location={peer:"",task:""};

export function RemoteConsole({bridge,mobile=false,invite=""}:{bridge:Bridge;mobile?:boolean;invite?:string}) {
  const {devices,connections,prefs,warning,notify,loading,change,resync,refresh,read}=useDevices(bridge);
  const [tab,select]=useState<Tab>("home");
  const [update,showUpdate]=useState<AndroidUpdate|null>();
  const manualUpdate=useRef(false);
  const ready=!!devices;
  useEffect(()=>{
    if(!ready||manualUpdate.current||!bridge.checkGithub||!bridge.version)return;
    let active=true;
    const current=bridge.version.code;
    // Startup is best-effort. Only manual checks surface network errors.
    void bridge.checkGithub(!!prefs.betaUpdates).then(info=>{
      if(active&&!manualUpdate.current&&info.versionCode&&info.versionCode>current&&info.versionName&&info.sha256&&info.size)
        showUpdate(info as AndroidUpdate);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[ready,bridge,prefs.betaUpdates]);
  const openUpdates=()=>{manualUpdate.current=true;showUpdate(null);};
  const [location,go]=useState<Location>(root);
  const stack=useRef<Location[]>([]);
  const [pairing,pair]=useState(!!invite);
  const [managing,manage]=useState(false);
  const [waiting,wait]=useState("");
  const [start,compose]=useState<Start>();
  const [filter,filterBy]=useState("");
  const [query,search]=useState("");
  const [searching,showSearch]=useState(false);
  const [mode,sort]=useState<"全部"|"进行中"|"待处理">("全部");
  const [project,setProject]=useState("");
  const [systemDark,system]=useState(()=>matchMedia("(prefers-color-scheme: dark)").matches);
  const [awaiting,setAwaiting]=useState<{peer:string;sessionId:string}>();
  const began=useRef(false);
  const [focus,setFocus]=useState<{target:FocusTarget;previous?:typeof connections[string]}>();
  const [jump,setJump]=useState<FocusTarget>();
  const [panel,setPanel]=useState<FocusPageName>();
  const [shared,markShared]=useState(false);
  useEffect(()=>{
    if(!mobile||!bridge.phone)return;
    const check=()=>void bridge.phone!("hasShare").then(r=>markShared(!!r.enabled)).catch(()=>{});
    check();window.addEventListener("studio-shared",check);document.addEventListener("visibilitychange",check);
    return()=>{window.removeEventListener("studio-shared",check);document.removeEventListener("visibilitychange",check);};
  },[bridge,mobile]);
  const [queue,setQueue]=useState<FocusTarget[]>([]);
  const [inbox,setInbox]=useState<PhoneInbox>({items:[],settings:{}});
  const inboxRead=useRef(0);
  const configure=useCallback((input:Parameters<NonNullable<Bridge["inbox"]>>[0]={})=>{
    if(!bridge.inbox)return;
    const seq=++inboxRead.current;
    void bridge.inbox(input).then(result=>{
      if(seq===inboxRead.current&&result.items)setInbox({...result,items:result.items.sort((a,b)=>b.time-a.time)});
    }).catch(()=>{if(Object.keys(input).length)notify("未能保存提醒设置，请重试");});
  },[bridge,notify]);
  useEffect(()=>{
    if(!mobile||!devices)return;
    const read=()=>{if(!document.hidden)configure();};
    read();window.addEventListener("studio-inbox",read);document.addEventListener("visibilitychange",read);
    return ()=>{window.removeEventListener("studio-inbox",read);document.removeEventListener("visibilitychange",read);};
  },[mobile,devices,configure]);
  const list=Object.values(connections);
  const connected=list.filter(c=>c.data&&!c.error&&!c.offline);
  const active=connected.filter(c=>(c.data?.rights.includes("create")||c.data?.rights.includes("organize")));
  const cards=useMemo(()=>cardsFor(Object.values(connections)),[connections]);
  const picked=cards.find(t=>t.key===location.peer+"/"+location.task);
  const session=picked?.sessions.find(s=>s.id===location.session);
  const current=connections[location.peer];
  const target=connections[waiting];
  const visible=filter?list.filter(c=>c.peer.id===filter):list;
  const projects=cards.filter(t=>t.kind==="project"&&(!filter||t.connection.peer.id===filter));
  const taskCards=cards.filter(t=>t.kind==="task"&&!t.task?.archived);
  const filtered=taskCards.filter(t=>(!filter||t.connection.peer.id===filter)&&(!project||!projects.some(p=>p.key===project)||projectKey(t.connection.peer.id,t.workspaceId||"")===project)&&
    (tab!=="saved"||prefs.favorites.includes(t.key))&&(!query||[t.title,t.project,t.topic,t.snippet,...t.sessions.map(s=>s.name)].join(" ").toLowerCase().includes(query.trim().toLowerCase())));
  const pending=[...filtered,...cards.filter(t=>tab==="home"&&(t.kind==="bot"||t.kind==="topic")&&(!filter||t.connection.peer.id===filter)&&(!project||project===projectKey(t.connection.peer.id,t.workspaceId||"")))].flatMap(t=>t.pending.map(s=>({t,s})));
  const botItems=tab==="home"?cards.filter(t=>t.bot?.waiting&&(!filter||t.connection.peer.id===filter)&&(!project||project===projectKey(t.connection.peer.id,t.workspaceId||""))):[];
  const running=filtered.filter(t=>t.running);
  const showing=mode==="全部"?filtered:mode==="进行中"?running:filtered.filter(t=>t.pending.length);
  const isPair=pairing||!!devices&&!devices.peers.length&&!managing&&tab!=="settings";
  const open=(card:Card,s?:DeviceSession)=>{
    const next={peer:card.connection.peer.id,task:card.taskId,session:s?.id};
    if(location.task&&location.task!==next.task&&!location.session)stack.current.push(location);
    setFocus(undefined);setJump(undefined);go(next);notify(""); if(s)change({last:next});
  };
  const star=(key:string)=>change({favorites:prefs.favorites.includes(key)?prefs.favorites.filter(k=>k!==key):[...prefs.favorites,key]});
  const home=()=>{setPanel(undefined);setQueue([]);setJump(undefined);setFocus(undefined);stack.current=[];go(root);pair(false);manage(false);wait("");setAwaiting(undefined);};
  const switchTab=(next:Tab)=>{home();select(next);sort("全部");search("");showSearch(false);setProject("");filterBy("");};
  const feed={...inbox,items:inbox.items.filter(i=>connections[i.peer]?.data?.scope===i.scope)};
  function visit(t:FocusTarget){
    if(t.id)configure({mark:t.id});
    if(!t.session&&!t.task){setPanel("focus");return;}
    const next=focusLocation(cards,t);
    if(!next){notify("电脑离线、内容已移除或授权已变化");return;}
    go(next);setJump(t);if(next.session)change({last:next});
  }
  function advance(remaining:FocusTarget[]){
    const available=focusRows(cards,Number(inbox.settings.stall??15),Date.now()).filter(r=>r.kind==="waiting");
    const live=remaining.filter(t=>available.some(({target:r})=>r.peer===t.peer&&r.task===t.task&&r.session===t.session&&r.item===t.item));
    setQueue(live);
    if(live.length)visit(live[0]!);
    else{go(root);setPanel("focus");setJump(undefined);notify("本次队列已结束，请查看最新待处理");}
  }
  const batch=queue.length?{current:queue[0]!,count:queue.length,next:()=>advance(queue.slice(1)),exit:()=>{setQueue([]);setJump(undefined);go(root);}}:undefined;
  const updateCurrent=useCallback(()=>{if(current)void read(current.peer,true);},[read,current?.peer.id]);
  useEffect(()=>{
    const m=matchMedia("(prefers-color-scheme: dark)");
    const update=()=>system(m.matches);
    m.addEventListener("change",update);return()=>m.removeEventListener("change",update);
  },[]);
  useEffect(()=>{
    if(began.current||!devices)return;
    began.current=true;
    const last=prefs.last;
    if(!invite&&last&&prefs.resume&&devices.peers.some(p=>p.id===last.peer))go(last);
    else if(!invite&&devices.peers.length===1)wait(devices.peers[0]!.id);
  },[devices,prefs.last,prefs.resume,invite]);
  useEffect(()=>{if(target?.data)wait("");},[target]);
  useEffect(()=>{
    if(!devices||!bridge.takeFocus)return;
    function receive(){
      const t=bridge.takeFocus?.();
      if(!t)return;
      if(t.page==="focus"){
        if(!start||confirm("离开新建表单，打开 Focus？")){compose(undefined);switchTab("home");setPanel("focus");}
        return;
      }
      if(t.id)configure({mark:t.id});
      const peer=devices?.peers.find(p=>p.id===t.peer);
      if(!peer){notify("提醒对应的电脑已移除");return;}
      setFocus({target:t,previous:connections[t.peer]});
      if(connections[t.peer]?.data||connections[t.peer]?.error)void read(peer,true);
    }
    window.addEventListener("studio-focus",receive);
    receive();
    return ()=>window.removeEventListener("studio-focus",receive);
  },[devices,connections,bridge,read,notify,configure,start]);
  useEffect(()=>{
    if(!focus)return;
    const c=connections[focus.target.peer];
    if(c===focus.previous)return;
    if(c?.offline){
      if(!focus.previous?.error)notify("电脑暂时离线，恢复连接后可查看提醒");
      return;
    }
    setFocus(undefined);
    const next=focusLocation(cards,focus.target);
    if(!next){notify("提醒已失效，或电脑授权已变化");return;}
    if(start&&!confirm("离开当前新建表单，查看任务提醒？"))return;
    compose(undefined);showUpdate(undefined);switchTab("home");
    go(next);setJump(focus.target);notify("");
    if(next.session)change({last:next});
  },[focus,connections,cards]);
  useEffect(()=>{
    if(focus||!location.task||!current?.data||current.offline)return;
    if(!picked||location.session&&!session){go(root);notify("会话已移除或权限已变化");change({last:undefined});}
  },[current,picked,session,location,notify,change,focus]);
  function back() {
    if(start)compose(undefined);
    else if(pairing&&devices?.peers.length)pair(false);
    else if(waiting){wait("");manage(true);}
    else if(managing)manage(false);
    else if(panel&&location.task){setQueue([]);go(root);setJump(undefined);}
    else if(panel)setPanel(panel==="focus"?undefined:"focus");
    else if(location.session)go({...location,session:undefined});
    else if(location.task)go(stack.current.pop()??root);
    else if(searching){showSearch(false);search("");}
    else if(tab!=="home")switchTab("home");
    else return false;
    return true;
  }
  useEffect(()=>{
    const handler=(event:Event)=>{if(!event.defaultPrevented&&back())event.preventDefault();};
    window.addEventListener("studio-back",handler);
    return()=>window.removeEventListener("studio-back",handler);
  });
  async function created(peer:DevicePeer,sessionId?:string) {
    compose(undefined);
    if(sessionId)setAwaiting({peer:peer.id,sessionId});
    await read(peer,true);
  }
  useEffect(()=>{
    if(!awaiting)return;
    const t=cards.find(c=>c.connection.peer.id===awaiting.peer&&c.sessions.some(s=>s.id===awaiting.sessionId));
    if(t){open(t,t.sessions.find(s=>s.id===awaiting.sessionId));setAwaiting(undefined);}
  },[awaiting,cards]);
  const hub:Hub={batch,delivery:jump?.delivery&&!location.session?jump.item:undefined,bridge,cards,connections:list,back,open,start:compose,message:notify,
    sync:c=>read(c.peer,true),enter:(c,reply)=>{if(reply.sessionId)setAwaiting({peer:c.peer.id,sessionId:reply.sessionId});}};
  useEffect(()=>{if(!warning)return;const timer=setTimeout(()=>notify(""),5000);return()=>clearTimeout(timer);},[warning,notify]);
  const page=()=>{
    if(!devices)return warning?null:<Busy/>;
    if(isPair)return <Pair bridge={bridge} name={devices.name} invite={pairing?invite:""} back={devices.peers.length?()=>pair(false):undefined}
      done={async next=>{await resync(next);switchTab("home");wait(next.peers[0]!.id);}}/>;
    if(target&&!target.data)return <div className="rw-layer">
      <Bar back={back} title={target.peer.name} sub={target.peer.address}><IconButton name="刷新" icon={RefreshCw} onClick={()=>void refresh()} disabled={loading}/></Bar>
      {!target.error?<Busy/>:<div className="rw-center dc-alert">
        {target.error.includes("校验码")?<><div className="rw-mark"><Monitor/></div><h2>在电脑上确认</h2><p>在电脑上输入下面的校验码，核对访问范围和操作权限。</p>
          <b className="dc-code">{target.peer.check}</b><p>确认后会自动进入工作台</p></>:<>
          <WifiOff size={32}/><h2>{target.offline?"电脑暂时离线":"需要重新授权"}</h2><p>{target.error}</p>
          <button className="rw-primary" onClick={()=>{wait("");manage(true);}}>管理电脑</button></>}
      </div>}
    </div>;
    if(managing)return <Devices bridge={bridge} resync={resync} connections={list} refresh={refresh} busy={loading} back={()=>manage(false)} add={()=>pair(true)}
      remove={async id=>{await resync(await bridge.change({op:"forget",id}));if(id===filter)filterBy("");}}/>;
    if(location.task){
      if(!picked)return <div className="rw-layer"><Bar title="远程任务" back={back}/>{current?.error?<Empty icon={WifiOff} title="暂时无法打开" hint={current.error}><button onClick={home}>返回工作台</button></Empty>:<Busy text="正在同步会话"/>}</div>;
      if(session)return <Chat shared={shared} consumed={()=>markShared(false)} batch={batch} focus={jump?.peer===location.peer&&jump.session===session.id?jump:undefined} key={picked.key+"/"+session.id+"/"+current?.data?.scope} card={picked} session={session} prefs={prefs} bridge={bridge}
        back={back} refresh={updateCurrent} open={s=>open(picked,s)} create={()=>compose({card:picked})}/>;
      if(picked.kind==="bot")return <RobotPage key={picked.key+"/"+current?.data?.scope} card={picked} hub={hub}/>;
      if(picked.kind==="group")return <GroupPage key={picked.key+"/"+current?.data?.scope} card={picked} hub={hub}/>;
      if(picked.kind!=="task")return <FolderPage key={picked.key+"/"+current?.data?.scope} card={picked} hub={hub}/>;
      return <Task hub={hub} key={picked.key+(hub.delivery||"")} card={picked} back={back} open={s=>open(picked,s)} create={()=>compose({card:picked})} favorite={prefs.favorites.includes(picked.key)} star={()=>star(picked.key)}/>;
    }

    if(panel)return <FocusPage hub={hub} page={panel} show={setPanel} back={back} inbox={feed} configure={configure} refresh={()=>void refresh()} visit={visit} begin={advance}/>;
    return <>
      {tab==="project"||tab==="topic"||tab==="bot"?<Directory key={tab} hub={hub} kind={tab}/>:tab==="settings"?<Preferences bridge={bridge} connections={list} prefs={prefs} change={change} devices={()=>manage(true)} add={()=>pair(true)} updates={openUpdates}/>:
      <>
        <header className="rw-mast">
          <div className="rw-expand"><h1>{tab==="saved"?"收藏":"工作台"}</h1>
            <button className="rw-connection" onClick={()=>manage(true)}><i className={connected.length?"live":""}/><span>{list.length===1?list[0]?.peer.name:connected.length+" / "+list.length+" 台在线"}</span><ChevronDown size={14}/></button>
          </div>
          {mobile&&<button className="rw-icon pf-launch" aria-label="Focus 工作台" onClick={()=>setPanel("focus")}><ScanLine size={22}/>{feed.items.some(i=>!i.read)&&<i/>}</button>}
          <IconButton name={tab==="saved"?"返回全部任务":"收藏"} icon={Bookmark} flag={tab==="saved"} onClick={()=>switchTab(tab==="saved"?"home":"saved")}/>
          <IconButton name="搜索任务" icon={Search} onClick={()=>{showSearch(!searching);search("");}} flag={searching}/>
          <IconButton name="刷新" icon={RefreshCw} onClick={()=>void refresh()} disabled={loading}/>
        </header>
        {searching&&<div className="rw-search"><Search size={17}/><input autoFocus aria-label="搜索" placeholder="任务、项目、会话或最近回复" value={query} onChange={e=>search(e.target.value)}/><IconButton name="关闭搜索" icon={X} onClick={()=>{showSearch(false);search("");}}/></div>}
        {(list.length>1||projects.length>1)&&<div className="rw-filters">
          {list.length>1&&<select aria-label="筛选电脑" value={filter} onChange={e=>{filterBy(e.target.value);setProject("");}}><option value="">全部电脑</option>{list.map(({peer})=><option key={peer.id} value={peer.id}>{peer.name} · {peer.address}</option>)}</select>}
          {projects.length>1&&<select aria-label="筛选项目" value={project} onChange={e=>setProject(e.target.value)}><option value="">全部项目</option>{projects.map(p=><option key={p.key} value={p.key}>{p.title}{list.length>1?" · "+p.connection.peer.name:""}</option>)}</select>}
        </div>}
        <div className="rw-counters" aria-label="远程任务">{(["全部","进行中","待处理"] as const).map((m,i)=><button key={m} aria-pressed={mode===m} onClick={()=>sort(m)}>{m}<b>{[filtered.length,running.length,pending.length+botItems.reduce((n,t)=>n+(t.bot?.waiting??0),0)][i]}</b></button>)}</div>
        <div className="rw-scroll rw-board">
          {mobile&&tab==="home"&&shared&&<p className="rw-alert">已收到分享，请进入会话后点「导入分享」。</p>}
          {mobile&&tab==="home"&&<MobileTools hub={hub}/>}
          {visible.map(c=>c.error&&<button key={c.peer.id} className="rw-alert" onClick={()=>{if(c.error?.includes("校验码"))wait(c.peer.id);else manage(true);}}>
            <WifiOff size={16}/>{c.peer.name} · {c.error}{c.data?"，显示上次同步的内容":""}</button>)}
          {(pending.length>0||botItems.length>0)&&mode!=="进行中"&&<section className="rw-incoming"><h3>等你处理<span>{pending.length+botItems.reduce((n,t)=>n+(t.bot?.waiting??0),0)}</span></h3>
            {botItems.map(t=><button key={t.key} className="rw-line" onClick={()=>open(t)}><CardGlyph row={t} size={17}/><span className="rw-expand">{t.title} · {t.bot?.waiting} 项等你决定</span><ArrowRight size={17}/></button>)}
            {pending.map(({t,s})=><button key={t.key+s.id} className="rw-line" onClick={()=>open(t,s)}><State s={s}/><span className="rw-expand">{s.name||t.title}<small>{t.project} · {when(s.updatedAt)}</small></span><ArrowRight size={18}/></button>)}</section>}
          {tab==="home"&&!query&&mode==="全部"&&<div className="hub-quick">
            {([["project","项目",Folder],["topic","专题",Layers],["bot","机器人",Bot]] as const).map(([k,title,Icon])=><button key={k} aria-label={"浏览"+title} onClick={()=>switchTab(k)}><Icon size={17}/><span>{title}</span><b>{cards.filter(t=>t.kind===k&&(!filter||t.connection.peer.id===filter)&&!t.connection.data?.catalog?.projects.some(p=>k==="project"&&p.id===t.entityId&&p.common)).length}</b></button>)}
          </div>}
          {showing.length>0?<><h3>{mode==="全部"?"最近任务":mode+"的任务"}<span>{showing.length}</span></h3>
            {showing.map(t=><TaskRow key={t.key} card={t} multi={list.length>1} favorite={prefs.favorites.includes(t.key)} star={()=>star(t.key)} open={()=>open(t)} preview={prefs.preview}/>)}</>:
            <Empty icon={tab==="saved"?Bookmark:Inbox} title={tab==="saved"?"暂无收藏":query||mode!=="全部"?"没有匹配的任务":"这里会显示电脑上的任务"}
              hint={tab==="saved"?"在任务右侧点星标，方便下次打开。":query||mode!=="全部"?"试试其他关键词或切换筛选条件。":connected.length?"当前授权范围还没有普通任务会话。":"检查电脑是否在线，连接后会自动同步。"}>
              {!!active.length&&tab==="home"&&mode==="全部"&&!query&&<button className="rw-link" onClick={()=>compose({computer:filter,workspaceId:projects.find(p=>p.key===project)?.entityId})}>创建第一条任务 <ArrowRight size={16}/></button>}
            </Empty>}
        </div>
        {tab==="home"&&active.length>0&&<button className="rw-fab" aria-label="新建任务" onClick={()=>compose({computer:projects.find(p=>p.key===project)?.connection.peer.id||(active.some(c=>c.peer.id===filter)?filter:""),workspaceId:projects.find(p=>p.key===project)?.entityId})}><Plus size={21}/>新建</button>}
      </>}
      <footer className="rw-tabs">{tabs.map(([key,title,Icon])=><button aria-current={tab===key||key==="home"&&tab==="saved"?"page":undefined} key={key} onClick={()=>switchTab(key)}><Icon size={21}/>{title}</button>)}</footer>
    </>;
  };
  return <div className="rw" data-mobile={mobile} data-theme={prefs.theme==="system"?(systemDark?"dark":"light"):prefs.theme} data-size={prefs.size} data-compact={prefs.compact}>
    {page()}
    {update!==undefined&&<Update connections={list} bridge={bridge} initial={update} beta={!!prefs.betaUpdates} channel={betaUpdates=>change({betaUpdates})} close={()=>showUpdate(undefined)}/>}
    {warning&&<div className="rw-alert rw-toast" role="alert">{warning}<IconButton name="关闭提示" icon={X} onClick={()=>notify("")}/></div>}
    {start&&<NewWork bridge={bridge} connections={list.filter(c=>c.data&&(c.data.rights.includes("create")||c.data.rights.includes("organize")))} start={start} close={()=>compose(undefined)} done={created}/>}
  </div>;
}

function TaskRow({card:t,multi,open,favorite,star,preview}:{card:Card;multi:boolean;open:()=>void;favorite:boolean;star:()=>void;preview:boolean}){
  const latest=t.pending[0]||t.sessions.find(s=>!s.archived&&s.status==="running")||t.sessions.find(s=>!s.archived)||t.sessions[0]!;
  const snippet=t.snippet.replace(/[\x60#>*_~\n]+/g," ").replace(/\s+/g," ").trim();
  return <div className="rw-taskrow">
    <button className="rw-expand" onClick={open}>
      <span className="rw-rowtitle">{latest?<State s={latest}/>:<span className="rw-state"><i/>{boardLabels[t.task?.column||"todo"]}</span>}<time>{when(t.time)}</time></span>
      <strong>{t.title}</strong>{(t.task?.lead||t.task?.holder)&&<small>{t.task?.lead?"主控 · ":""}{t.task?.holder?.name||"本地主控"}</small>}
      {preview&&snippet&&snippet!==t.title&&<span className="rw-snippet">{snippet}</span>}
      <span className="rw-meta"><Folder size={14}/><span>{t.project}{multi?" · "+t.connection.peer.name:""}{t.topic?" / "+t.topic:""}</span><MessagesSquare size={14}/>{t.sessions.length} 个会话{t.running>0?" · "+t.running+" 在跑":""}</span>
    </button>
    <IconButton name={favorite?"取消收藏":"收藏任务"} onClick={star} icon={Star} flag={favorite}/>
  </div>;
}
