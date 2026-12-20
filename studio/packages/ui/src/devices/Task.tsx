import { ModelPicker } from "./ModelPicker.js";
import { TaskInfo } from "./TaskInfo.js";
import { BatchBar, type Hub } from "./hub.js";
import { useState } from "react";
import { useReceipt } from "./useDevices.js";
import { ChevronRight, ChevronDown, MessageSquare, Star, Folder, CirclePlus, ArrowRight } from "lucide-react";
import type { DeviceTuning, DeviceSession, DevicePeer, RemoteAction } from "@amo-studio/protocol";
import { Bar, IconButton, Sheet, State } from "./controls.js";
import { alive, threadTree, reason, requestId, when, type Card, type Connection, type Bridge } from "./model.js";

export interface Start {card?:Card; computer?:string;workspaceId?:string;topicId?:string;botId?:string}

export function Task({hub,card,open,back,create,star,favorite}:{hub:Hub;card:Card;open:(s:DeviceSession)=>void;back:()=>void;create:()=>void;star:()=>void;favorite:boolean}){
  const [expanded,expand]=useState<string[]>([]);
  const [showOld,older]=useState(false);
  const {data,peer,error}=card.connection;
  const live=card.sessions.filter(s=>!s.archived), old=card.sessions.filter(s=>s.archived);
  const groups=threadTree(live);
  function row(s:DeviceSession,depth=0):React.ReactNode {
    const children=groups.get(s.id)||[];
    const shown=expanded.includes(s.id);
    return <div key={s.id} className="rw-tree" data-child={depth>0&&depth<=3}>
      <div className="rw-line">
        {children.length?<IconButton name={shown?"收起分支":"展开分支"} icon={shown?ChevronDown:ChevronRight} onClick={()=>expand(shown?expanded.filter(k=>k!==s.id):[...expanded,s.id])}/>:<MessageSquare size={18}/>}
        <button className="rw-expand" onClick={()=>open(s)}>
          <span className="rw-rowtitle"><b>{s.name||card.title}</b><time>{when(s.updatedAt)}</time></span>
          <span className="rw-meta"><State s={s}/>{s.kind==="sub"?"子代理":s.kind==="fork"?"分支":data?.catalog?.profiles.find(p=>p.id===s.profileId)?.name||data?.model}{children.length?" · "+children.length+" 个子会话":""}</span>
        </button>
      </div>
      {shown&&depth<30&&children.map(c=>row(c,depth+1))}
    </div>;
  }
  return <div className="rw-layer">
    <Bar title="任务详情" back={back} sub={peer.name}><IconButton icon={Star} name={favorite?"取消收藏":"收藏任务"} flag={favorite} onClick={star}/></Bar>
    <BatchBar batch={hub.batch}/>
    <div className="rw-scroll rw-board">
      <div className="rw-taskhead"><h2>{card.title}</h2><span className="rw-meta"><Folder size={15}/>{card.project}{card.topic?" / "+card.topic:""}</span></div>
      <TaskInfo card={card} hub={hub}/>
      {error&&<p className="rw-alert">{error}</p>}
      <h3>会话<span>{live.length}</span></h3>
      {groups.get("")?.map(s=>row(s))}
      {!!old.length&&<><button className="rw-line" onClick={()=>older(!showOld)}><span className="rw-expand">已归档 · {old.length}</span>{showOld?<ChevronDown/>:<ChevronRight/>}</button>{showOld&&old.map(s=>row(s))}</>}
      {!data?.edition&&<p className="rw-hint">当前电脑为基础直连版。更新电脑端后可查看会话树、新建会话和授权更多功能。</p>}
    </div>
    {data?.edition===2&&data.rights.includes("create")&&!card.task?.archived&&(!(card.task?.holder||card.task?.managerId||card.task?.lead)||data.rights.includes("dispatch"))&&!error&&<button className="rw-fab" onClick={create}><CirclePlus size={20}/>新会话</button>}
  </div>;
}


export function NewWork({start,connections,bridge,close,done,desktop=false}:{desktop?:boolean;start:Start;connections:Connection[];bridge:Bridge;close:()=>void;done:(peer:DevicePeer,sessionId?:string)=>Promise<void>}) {
  const card=start.card;
  const [selected,choose]=useState(card?.connection.peer.id||start.computer||connections[0]?.peer.id);
  const [title,name]=useState(""),[text,edit]=useState(""),[workspace,project]=useState(start.workspaceId||card?.workspaceId||""),[profile,model]=useState(""),[topic,category]=useState(start.topicId||"");
  const [botId,assign]=useState(start.botId||"");
  const [saveOnly,file]=useState(false);
  const [busy,lock]=useState(false),[error,show]=useState("");
  const target=connections.find(c=>c.peer.id===selected);
  const [uncertain,check]=useState<{peer:DevicePeer;id:string}>();
  useReceipt(bridge,uncertain?.peer.id??"",uncertain?.id,!busy&&!!uncertain&&connections.some(c=>c.peer.id===uncertain.peer.id&&alive(c)),()=>{
    if(uncertain){check(undefined);void done(uncertain.peer);}
  });
  const data=target?.data,catalog=data?.catalog;
  const creating=!!data?.rights.includes("create");
  const organize=data?.rights.includes("organize")&&data.directory?.personal;
  const later=!card&&(saveOnly||!creating&&organize);
  const topicChat=card?.kind==="topic",botChat=card?.kind==="bot";
  const projects=catalog?.projects.filter(p=>!topicChat||p.common||card?.section?.workspaceIds.includes(p.id))||[];
  const workspaceId=workspace||projects.find(w=>!w.common)?.id||projects[0]?.id;
  const profileId=profile||card?.sessions[0]?.profileId||catalog?.profiles.find(p=>!p.unavailable)?.id;
  const tuningKey=[selected,profileId].join("/");
  const [selection,tune]=useState<{key:string;value:DeviceTuning}>();
  const options=selection?.key===tuningKey?selection.value:undefined;
  const choices=data?.rights.includes("dispatch")&&creating?data.directory?.bots.filter(b=>b.enabled)??[]:[];
  const executor=choices.find(b=>b.id===botId);
  const topics=catalog?.topics.filter(t=>data?.directory?.personal||t.workspaceIds.includes(workspaceId!))??[];
  const valid=!!target&&alive(target)&&!uncertain&&!busy&&(later?!!title.trim():creating&&!!text.trim()&&(!botId||!!executor))&&(!catalog||!!workspaceId||botChat);
  async function submit(){
    if(!target||!valid)return;
    if(!later&&executor&&!confirm("确认在 "+target.peer.name+" 上把任务派给「"+executor.name+"」？将按该机器人的模型和执行权限运行。"))return;
    lock(true);
    const id=requestId();
    try{
      const input={text:text.trim(),requestId:id,profileId,options};
      const args={workspaceId:workspaceId!,topicId:topic||undefined,title:title.trim()||undefined};
      let action:RemoteAction;
      if(topicChat) action={op:"desk",requestId:input.requestId,command:{type:"topicChat",id:card!.entityId,workspaceId:workspaceId!,profileId:profileId!,text,options}};
      else if(botChat)action={op:"desk",requestId:input.requestId,command:{type:"botChat",id:card!.entityId,newChat:true,text}};
      else if(card)action={...input,op:"start",taskId:card.taskId,profileId:profileId!};
      else if(later)action={op:"desk",requestId:input.requestId,command:{type:"fileTask",...args,title,description:text.trim().slice(0,2000)}};
      else if(executor)action={op:"desk",requestId:input.requestId,command:{type:"dispatch",id:executor.id,...args,text}};
      else action={...input,op:"create",...args};
      const result=await bridge.run(target.peer.id,action);
      await done(target.peer,result.sessionId);
    }catch(e){
      if(!desktop&&/未能连接|超时|连接失败|断开|连接中断|网络/.test(reason(e)))check({peer:target.peer,id});
      show(reason(e)+"。请先核对工作台，避免重复创建。");lock(false);
    }
  }
  return <Sheet title={topicChat?"新建专题会话":card?"新会话":botId?"派任务":"新建任务"} close={()=>{if(!busy)close();}}>
    <form className="rw-form" onSubmit={e=>{e.preventDefault();void submit();}}>
      {uncertain&&<p className="rw-hint">提交结果未确认，将向「{uncertain.peer.name}」查询，不会自动重发。</p>}
      {desktop&&target&&<div className={alive(target)?"pc-executor":"rw-alert"}>执行电脑 · {target.peer.name} （{target.peer.address}）{!alive(target)&&" · 已断开，重连后请手动提交"}</div>}
      {card?<strong>{card.title}</strong>:<>
        {!desktop&&<label>执行电脑<select value={selected} onChange={e=>{choose(e.target.value);project("");model("");category("");assign("");file(false);}}>{connections.map(c=><option key={c.peer.id} value={c.peer.id}>{c.peer.name} · {c.peer.address}</option>)}</select></label>}
        {organize&&creating&&<div className="rw-segments"><button type="button" aria-pressed={!later} onClick={()=>file(false)}>立即执行</button><button type="button" aria-pressed={!!later} onClick={()=>file(true)}>放入待办</button></div>}
      </>}
      {catalog&&(!card||topicChat)&&<label>项目<select aria-label="选择项目" value={workspaceId} onChange={e=>{project(e.target.value);if(!data?.directory?.personal)category("");}}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {!card&&<>
        {topics.length>0&&<label>专题<select aria-label="选择专题" value={topic} onChange={e=>category(e.target.value)}><option value="">无专题</option>{topics.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
        {!later&&choices.length>0&&<label>执行人<select aria-label="执行人" value={botId} onChange={e=>assign(e.target.value)}><option value="">直接使用模型</option>{choices.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        {catalog&&<label>{later?"任务名称":"标题（选填）"}<input value={title} maxLength={100} placeholder={later?"输入任务名称":"默认取第一条消息"} onChange={e=>name(e.target.value)}/></label>}
      </>}
      {!later&&(executor||botChat?<p>机器人 · {executor?.name||card?.title}　{catalog?.profiles.find(p=>p.id===(executor?.profileId||card?.bot?.profileId))?.name}</p>:catalog?<label>模型渠道<select aria-label="模型渠道" value={profileId} onChange={e=>{model(e.target.value);tune(undefined);}}>{catalog.profiles.map(p=><option key={p.id} disabled={p.unavailable} value={p.id}>{p.name}</option>)}</select></label>:<p>{data?.project} · {data?.model}</p>)}
      {!later&&!executor&&!botChat&&profileId&&target&&target.data?.modelPicker&&<ModelPicker bridge={bridge} target={target} profileId={profileId} value={options??{}} onChange={value=>tune({key:tuningKey,value})}/>}
      {!later&&(executor||botChat)&&<small>型号、推理强度和执行权限沿用机器人设置。</small>}
      {!later&&!executor&&!botChat&&!target?.data?.modelPicker&&<small>当前电脑使用默认型号和强度。升级电脑端后可在此选择。</small>}
      <label>{later?"任务说明（选填）":"第一条消息"}<textarea rows={3} aria-label="消息" placeholder="描述要做的任务" value={text} maxLength={later?2000:12000} onChange={e=>edit(e.target.value)}/></label>
      {error&&<p className="rw-alert" role="alert">{error}</p>}
      {uncertain&&<button className="rw-link" type="button" onClick={()=>{if(confirm("已确认电脑上没有这项任务或会话？再次提交可能重复执行。")){check(undefined);show("");}}}>已核对，允许重新提交</button>}
      <button className="rw-primary" type="submit" aria-label={later?"保存待办":"发送"} disabled={!valid}><ArrowRight size={20}/>{busy?"正在提交…":later?"保存待办":executor?"确认派工":desktop?"发送到 "+target?.peer.name:"发送并开始"}</button>
    </form>
  </Sheet>;
}
