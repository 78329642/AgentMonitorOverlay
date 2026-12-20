import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Bell, BellOff, CheckCheck, ChevronRight, ListChecks, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { Bar, Empty, IconButton, Switch } from "./controls.js";
import { alive, when, type FocusSettings, type FocusTarget, type Inbox } from "./model.js";
import type { Hub } from "./hub.js";
import { focusRows, type FocusRow } from "./focusModel.js";
import "./phoneFocus.css";

export type FocusPageName="focus"|"history"|"options";
export function FocusPage({hub,page,show,back,visit,begin,inbox,configure,refresh}:{
  hub:Hub;page:FocusPageName;show:(p:FocusPageName)=>void;back:()=>void;visit:(target:FocusTarget)=>void;
  begin:(targets:FocusTarget[])=>void;inbox:Inbox;configure:(input:{snooze?:string;minutes?:number;settings?:FocusSettings;markAll?:boolean;clearHistory?:boolean})=>void;refresh:()=>void;
}){
  const [now,tick]=useState(Date.now),[filter,select]=useState<string>("all");
  useEffect(()=>{const id=setInterval(()=>tick(Date.now()),30000);return()=>clearInterval(id);},[]);
  const settings=inbox.settings,minutes=Number(settings.stall??15);
  const rows=useMemo(()=>focusRows(hub.cards,minutes,now),[hub.cards,minutes,now]);
  const waiting=rows.filter(r=>r.kind==="waiting"),online=hub.connections.filter(alive).length;
  const unread=inbox.items.filter(i=>!i.read).length;
  const groups=[["waiting","待处理"],["running","执行中"],["error","异常"],["done","最近结束"]] as const;
  const set=(key:string,value:boolean|number)=>configure({settings:{...settings,[key]:value}});
  const choice=(key:string,title:string,initial=true)=><Switch key={key} title={title} value={Boolean(settings[key]??initial)} change={v=>set(key,v)}/>;
  const hour=(key:string,initial:number)=><select aria-label={key==="from"?"免打扰开始":"免打扰结束"} value={Number(settings[key]??initial)} onChange={e=>set(key,Number(e.target.value))}>
    {Array.from({length:24},(_,h)=><option key={h} value={h}>{String(h).padStart(2,"0")}:00</option>)}</select>;
  const elapsed=(r:FocusRow)=>Math.max(0,Math.floor((now-Date.parse(r.time))/60000));
  if(page==="options")return <div className="rw-layer">
    <Bar title="提醒设置" back={back}/>
    <div className="rw-scroll rw-settings">
      <h3>系统通知</h3>
      <section className="rw-group">{choice("waiting","审批、回复和验收")}{choice("error","异常与电脑离线")}{choice("done","会话和任务完成")}{choice("reply","允许从通知栏直接回复")}</section>
      <p className="rw-hint">静音期间仍记录通知。Android 12 及以上可在解锁后直接回答单个简短的非敏感文本问题。其他问题请进入会话回答。</p>
      <h3>免打扰</h3>
      <section className="rw-group">{choice("quiet","按手机本地时间静音",false)}
        {!!settings.quiet&&<div className="pf-select">{hour("from",22)}至{hour("to",8)}</div>}
      </section>
      <p className="rw-hint">开始与结束时间相同表示全天静音。</p>
      <h3>异常提醒</h3>
      <section className="rw-group"><label className="pf-select">执行中未更新
        <select value={minutes} onChange={e=>set("stall",Number(e.target.value))}>{[1,5,10,15,30,60].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label></section>
      <h3>悬浮工作台</h3><section className="rw-group">
        <Switch title="显示 Focus 悬浮球" value={!!settings.ball} change={async on=>{
          if(on){
            const r=await hub.bridge.phone?.("overlay").catch(()=>undefined);
            if(!r?.enabled){hub.message("请允许显示在其他应用上层，返回后再开启");return;}
          }
          set("ball",on);
        }}/>
        {choice("autoHide","没有待办或运行任务时隐藏")}
        {choice("economy","省电或按流量计费时降低后台刷新频率")}
      </section><p className="rw-hint">需允许系统通知。切到其他应用后显示，拖动可贴边，点击可展开。悬浮窗会展示任务标题和问题。</p>
      <h3>电脑</h3><section className="rw-group">
        {choice("discover","离线时自动查找已配对电脑")}
        {hub.connections.map(c=>choice("mute-"+c.peer.id,"静音 · "+c.peer.name,false))}
      </section>
    </div>
  </div>;
  if(page==="history")return <div className="rw-layer">
    <Bar title="通知中心" back={back} sub={unread?unread+" 条未读":"已全部阅读"}>
      <IconButton name="全部已读" icon={CheckCheck} disabled={!unread} onClick={()=>configure({markAll:true})}/>
      <IconButton name="清空通知" icon={Trash2} disabled={!inbox.items.length} onClick={()=>{if(confirm("清空这台手机的通知记录？"))configure({clearHistory:true});}}/>
      <IconButton name="提醒设置" icon={Settings2} onClick={()=>show("options")}/>
    </Bar>
    <div className="rw-scroll pf-feed">{inbox.items.map(n=>{
      const peer=hub.connections.find(c=>c.peer.id===n.peer);
      return <div key={n.id} className="pt-notice"><button className="pf-row" data-kind={n.kind} data-read={!!n.read} onClick={()=>visit(n)}>
        <i/><span className="rw-expand"><strong>{n.text}</strong><small>{peer?.peer.name} · {when(n.at||new Date(n.time).toISOString())}</small></span><ChevronRight size={16}/>
      </button><select aria-label="稍后提醒" value="" onChange={e=>configure({snooze:n.id,minutes:Number(e.target.value)})}><option disabled value="">{n.due?new Date(n.due).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"}):"稍后"}</option><option value="10">10 分钟后</option><option value="60">1 小时后</option><option value="1440">明天此时</option>{n.due&&<option value="0">取消提醒</option>}</select></div>;
    })}{!inbox.items.length&&<Empty icon={BellOff} title="暂无通知" hint="开启 Android 通知后，可在这里回看每台电脑最近 100 条提醒。"/>}</div>
  </div>;
  return <div className="rw-layer">
    <Bar title="Focus" back={back} sub={online+" / "+hub.connections.length+" 台在线"}>
      <IconButton name="同步状态" icon={RefreshCw} onClick={refresh}/>
      <IconButton name="通知中心" flag={!!unread} icon={Bell} onClick={()=>show("history")}/>
      <IconButton name="提醒设置" icon={Settings2} onClick={()=>show("options")}/>
    </Bar>
    <div className="pf-totals">{groups.slice(0,3).map(([kind,title])=><button key={kind} aria-pressed={filter===kind} data-kind={kind} onClick={()=>select(filter===kind?"all":kind)}><b>{rows.filter(r=>r.kind===kind).length}</b>{title}</button>)}</div>
    {waiting.length>0&&<button className="rw-primary pf-next" onClick={()=>begin(waiting.map(r=>r.target))}><ListChecks size={19}/>连续处理 {waiting.length} 项<ArrowRight size={17}/></button>}
    <div className="rw-scroll pf-feed">
      {hub.connections.filter(c=>!alive(c)).map(c=><button key={c.peer.id} className="rw-alert" onClick={()=>void hub.sync(c)}>{c.peer.name} · {c.error?"离线，点此重连":"同步中"}</button>)}
      {groups.map(([kind,title])=>{
        const items=rows.filter(r=>r.kind===kind).slice(0,kind==="done"?20:undefined);
        if(filter!=="all"&&filter!==kind||!items.length)return null;
        return <section key={kind}><h3>{title}</h3>{items.map(r=><button className="pf-row" data-kind={kind} key={r.key} onClick={()=>visit(r.target)}>
          <i/><span className="rw-expand"><small><b>{r.status}</b>{kind==="running"?(elapsed(r)?elapsed(r)+" 分钟":"刚开始"):when(r.time)}</small>
          <strong>{r.title}</strong><small>{r.sub}</small>{r.hint&&<span className="pf-hint">{r.hint}</span>}</span><ChevronRight size={16}/>
        </button>)}</section>;
      })}
      {!rows.some(r=>filter==="all"||filter===r.kind)&&<Empty icon={ListChecks} title="暂无匹配的会话" hint="在线电脑的进度和待处理事项会自动出现。"/>}
    </div>
  </div>;
}
