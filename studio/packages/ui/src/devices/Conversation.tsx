import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, ArrowUpRight, File, ListFilter, MoreHorizontal, PencilLine, Plus, RefreshCw, Square, X } from "lucide-react";
import type { DeviceMessage, DeviceRight, DeviceSession, RemoteAction } from "@amo-studio/protocol";
import { active, label, reason, requestId, type Bridge, type Card, type Prefs } from "./model.js";
import { Bar, Busy, IconButton, Row, Sheet } from "./controls.js";
import { grouped, Message, Operations } from "./Content.js";
import { Viewer, type Source } from "./Viewer.js";
import { ChangeModel, tuningLabel } from "./ModelPicker.js";
import { useFeed } from "./useDevices.js";

export function Chat({card,session:s,bridge,prefs,back,refresh,open,create,desktop=false}:{desktop?:boolean;card:Card;session:DeviceSession;bridge:Bridge;prefs:Prefs;back:()=>void;refresh:()=>void;open:(s:DeviceSession)=>void;create:()=>void}) {
  const {peer,data,error}=card.connection;
  const {rows,outstanding,older,more,busy,pageBusy,loaded,ready,send,error:problem,fetchLatest}=useFeed(bridge,card.connection,s.id,prefs.cache,refresh);
  const [menu,toggle]=useState<"actions"|"rename"|"files"|"pending">();
  const [editModel,modelPanel]=useState(false);
  const [file,view]=useState<Source>();
  const [note,say]=useState(""),[draft,write]=useState(""),[unsure,uncertain]=useState(false);
  const [title,rename]=useState(s.name||card.title);
  const [above,up]=useState(false),[unread,arrive]=useState(false);
  const [find,search]=useState(false),[q,query]=useState("");
  const pending=data?.edition===2 ? outstanding:rows.filter(r=>r.pending);
  const [limit,extend]=useState(90);
  const scroll=useRef<HTMLDivElement>(null), field=useRef<HTMLTextAreaElement>(null);
  const pinned=useRef(true), touched=useRef(false);
  const anchor=useRef(0);
  const draftKey="pc/"+peer.id+"/draft/"+s.id;
  const readingKey="pc/"+peer.id+"/reading/"+s.id;
  const restore=useRef<number | undefined>(undefined);
  const scrollPos=useRef({top:0,limit:90});
  useLayoutEffect(()=>{
    if(!desktop||!bridge.vault)return;
    let live=true;
    const vault=bridge.vault;
    void vault.read<{top:number;limit:number}>(readingKey).then(value=>{
      if(live&&value){restore.current=value.top;extend(value.limit);}
    });
    return ()=>{
      live=false;
      void vault.save(readingKey,pinned.current?null:scrollPos.current);
    };
  },[desktop,bridge,readingKey]);
  const groups=useMemo(()=>grouped(q?rows.filter(r=>r.text.toLowerCase().includes(q.toLowerCase())):rows.slice(-limit),prefs.showTools),[rows,q,prefs.showTools,limit]);
  const model=data?.catalog?.profiles.find(p=>p.id===s.profileId)?.name||data?.model||"模型";
  const can=(r:DeviceRight)=>!!data?.rights.includes(r);
  const writable=can("send")&&!s.readonly&&!s.archived&&(!card.bot||card.bot.enabled)&&(!(card.task?.lead||card.task?.holder||card.task?.managerId)||can("dispatch"));
  const bottom=useCallback(()=>{
    if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;
    pinned.current=true;up(false);arrive(false);
  },[]);
  function jump(id:string) {
    const target=document.getElementById("rw-item-"+id);
    if(target)target.scrollIntoView({block:"center"});
    else toggle("pending");
  }
  useLayoutEffect(()=>{
    const el=scroll.current;
    if(!el)return;
    if(restore.current!==undefined&&rows.length){
      el.scrollTop=restore.current;
      restore.current=undefined;
      pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<64;
      scrollPos.current={top:el.scrollTop,limit};
      up(!pinned.current);
      return;
    }
    if(anchor.current){el.scrollTop=el.scrollHeight-anchor.current;anchor.current=0;return;}
    if(pinned.current)bottom();
    else arrive(true);
  },[rows,bottom,limit]);
  useEffect(()=>{
    if(!file)return;
    const listener=(e:Event)=>{e.preventDefault();e.stopImmediatePropagation();view(undefined);};
    window.addEventListener("studio-back",listener,true);
    return()=>window.removeEventListener("studio-back",listener,true);
  },[file]);
  useEffect(()=>{
    const el=scroll.current;if(!el)return;
    const observer=new ResizeObserver(()=>{if(pinned.current)bottom();});
    observer.observe(el);
    return()=>observer.disconnect();
  },[bottom]);
  useEffect(()=>{
    if(!bridge.vault||!prefs.cache)return;
    let live=true;
    void bridge.vault.read<{draft:string;unsure:boolean}>(draftKey).then(saved=>{
      if(live&&saved&&!touched.current){write(saved.draft);uncertain(saved.unsure);}
    }).catch(()=>say("未能读取草稿"));
    return()=>{live=false;};
  },[prefs.cache,bridge,draftKey]);
  function saveDraft(text:string,waiting:boolean) {
    touched.current=true;write(text);uncertain(waiting);
    if(prefs.cache&&bridge.vault)void bridge.vault.save(draftKey,text?{draft:text,unsure:waiting}:null).catch(()=>say("草稿未能保存到本机"));
  }
  useLayoutEffect(()=>{
    const ta=field.current;if(!ta)return;
    ta.style.height="auto";ta.style.height=Math.min(ta.scrollHeight,144)+"px";
  },[draft]);
  async function perform(action:RemoteAction) {
    if(busy||!ready)return;
    say("");
    if(action.op==="send")saveDraft(draft,true);
    if(menu==="pending")toggle(undefined);
    try{
      await send(action);
      if(action.op==="send"){saveDraft("",false);bottom();}
      if(action.op==="archive")back();
      toggle(undefined);
    }catch(e){say(reason(e)+"。请先刷新核实结果。");}
  }
  const doc=(m:DeviceMessage,index:number)=>{toggle(undefined);view({itemId:m.id,index,name:m.documents?.find(d=>d.index===index)?.name||"文件"});};
  const image=(m:DeviceMessage,index:number)=>{toggle(undefined);view({itemId:m.id,index,image:true,name:"图片 "+(index+1)});};
  const linked=rows.flatMap(r=>r.documents?.map(d=>({r,d}))??[]);
  const pics=rows.flatMap(r=>Array.from({length:r.images||0},(_,i)=>({r,i})));
  const target=pending[0];
  const version=data?.edition===2;
  const botHome=card.bot?.homeSessionId===s.id;
  const canTune=data?.modelPicker&&s.profileId&&!botHome&&can("manage")&&!s.readonly&&!s.archived&&(!(card.task?.lead||card.task?.holder||card.task?.managerId)||can("dispatch"));
  return <div className="rw-layer rw-chat">
    <Bar title={s.name||card.title} back={desktop?undefined:back} sub={<>{peer.name} · {card.project} · {label(s)}</>}>
      {desktop&&<>
        <IconButton icon={ListFilter} name="查找消息" flag={find} onClick={()=>{search(!find);query("");}}/>
        <IconButton icon={File} name="会话文件" onClick={()=>toggle("files")}/>
      </>}
      <IconButton icon={MoreHorizontal} name="会话操作" onClick={()=>toggle("actions")}/>
    </Bar>
    {((error&&!desktop)||problem||note)&&<div role="alert" className="rw-alert">{note||problem||error}
      <IconButton icon={RefreshCw} name="重新连接" onClick={()=>{say("");refresh();void fetchLatest();}}/></div>}
    {find&&<div className="rw-search"><ListFilter size={18}/><input autoFocus placeholder="在已加载的消息中查找" aria-label="查找" value={q} onChange={e=>query(e.target.value)}/><IconButton name="关闭搜索" icon={X} onClick={()=>{search(false);query("");}}/></div>}
    <div className="rw-scroll rw-log" ref={scroll} onScroll={e=>{
      const el=e.currentTarget;scrollPos.current={top:el.scrollTop,limit}; pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<64;
      up(!pinned.current);if(pinned.current)arrive(false);
    }}>
      {(older||!q&&rows.length>limit)&&<button className="rw-link" disabled={pageBusy||!ready&&(!!q||rows.length<=limit)} onClick={()=>{
        const el=scroll.current;anchor.current=el?el.scrollHeight-el.scrollTop:0;
        if(rows.length<=limit||q)void more();extend(n=>n+60);
      }}>{pageBusy?"加载中…":"查看更早消息"}</button>}
      {!loaded&&!problem&&!error&&<Busy text="同步对话…"/>}
      {!loaded&&desktop&&!ready&&<p className="rw-note">尚未缓存这段对话，重新连接后可查看。</p>}
      {loaded&&!groups.length&&<div className="rw-note">{q?"目前没有匹配结果":"这个会话还没有消息"}</div>}
      {groups.map(g=>{
        const m=g.items[0]!;
        return <div key={m.id} id={"rw-item-"+m.id} className="rw-entry">
          {g.ops?<Operations items={g.items} open={doc} bridge={bridge}/>:<Message target={desktop?peer.name:undefined} m={m} model={model} session={s} can={can} busy={busy||!ready||!!s.readonly} act={a=>void perform(a)} bridge={bridge} open={doc} image={image} child={id=>{const x=card.sessions.find(x=>x.id===id);if(x)open(x);}}/>}
        </div>;
      })}
    </div>
    {above&&<button className="rw-down" aria-label="回到最新" onClick={bottom}>{unread?"新消息":""}<ArrowDown size={18}/></button>}
    {target&&<button className="rw-prompt" onClick={()=>jump(target.id)}>{pending.length} 项等待处理 · {target.type==="approval"?"审批请求":"模型提问"}<ArrowUpRight size={17}/></button>}
    {unsure&&<div className="rw-alert">上次发送结果未确认，请先核对历史。<button className="rw-link" onClick={()=>saveDraft(draft,false)}>已核对</button></div>}
    <div className="rw-composewrap">
      {canTune&&!can("send")&&<small>消息为只读权限，仅可调整会话设置。</small>}
      <div className="rw-composer-meta">{canTune?<button className="rw-model-link" aria-label={"调整模型与推理强度，"+model+" · "+tuningLabel(s.tuning)} disabled={!ready||busy} onClick={()=>modelPanel(true)}>{model} · {tuningLabel(s.tuning)}</button>:<span>{model} · {botHome?"跟随机器人设置":s.archived?"已归档":s.readonly?"只读会话":!can("send")?"只读权限":ready?active(s)?"正在处理":"已连接":"离线草稿"}</span>}
        {active(s)&&can("stop")&&!s.readonly&&<button className="danger" disabled={busy||!ready} onClick={()=>{if(confirm("停止 "+peer.name+" 上的当前会话？"))void perform({op:"stop",sessionId:s.id,requestId:requestId()});}}><Square size={13}/>停止</button>}
      </div>
      {writable&&<div className="rw-compose"><textarea ref={field} aria-label="消息" rows={1} maxLength={12000} disabled={busy||unsure} value={draft} placeholder={desktop?(ready?"向 "+peer.name+" 发送消息":"离线草稿 · 重连后请手动发送"):"发送消息到电脑"} onChange={e=>saveDraft(e.target.value,false)}
          onKeyDown={e=>{
            if(!desktop||e.nativeEvent.isComposing||e.key!=="Enter"||e.shiftKey||e.altKey)return;
            e.preventDefault();
            if(!e.repeat&&ready&&!busy&&!unsure&&draft.trim())void perform({op:"send",sessionId:s.id,text:draft,requestId:requestId()});
          }}/>
        <button aria-label="发送" title={desktop?"发送到 "+peer.name+"（Enter 发送，Shift+Enter 换行）":undefined} disabled={busy||!ready||unsure||!draft.trim()} onClick={()=>void perform({op:"send",sessionId:s.id,text:draft,requestId:requestId()})}>{desktop?<span>{"发送到 "+peer.name}</span>:<ArrowUp size={20}/>}</button>
      </div>}
    </div>
    {editModel&&canTune&&<ChangeModel session={s} bridge={bridge} card={card} back={()=>modelPanel(false)} refresh={refresh}/>}
    {menu==="pending"&&<Sheet title="等待处理" close={()=>toggle(undefined)}>
      <div className="rw-log">{pending.map(m=><Message key={m.id} target={desktop?peer.name:undefined} m={m} model={model} session={s} can={can} busy={busy||!ready||!!s.readonly} act={a=>void perform(a)} bridge={bridge} open={doc} image={image} child={()=>{}}/>)}{!pending.length&&<p>此请求已处理。</p>}</div>
    </Sheet>}
    {menu&&menu!=="pending"&&<Sheet title={menu==="files"?"会话文件":menu==="rename"?"重命名会话":"会话操作"} close={()=>toggle(undefined)}>
      {menu==="actions"?<>
        {canTune&&<Row icon={PencilLine} title="模型与推理强度" sub={model+" · "+tuningLabel(s.tuning)} action={()=>{toggle(undefined);modelPanel(true);}}/>}
        {botHome&&<p className="rw-hint">主聊天跟随机器人设置，请返回机器人页，点右上角编辑按钮修改型号和强度。</p>}
        <Row icon={RefreshCw} title="刷新会话" action={()=>{refresh();void fetchLatest();toggle(undefined);}}/>
        <Row icon={ListFilter} title="查找消息" action={()=>{search(true);toggle(undefined);}}/>
        <Row icon={File} title="会话文件" sub={"已加载 "+(linked.length+pics.length)+" 个文件"} action={()=>toggle("files")}/>
        {version&&ready&&can("create")&&(!card.bot||card.bot.enabled&&can("send"))&&<Row icon={Plus} title="新会话" action={()=>{toggle(undefined);create();}}/>}
        {version&&ready&&can("manage")&&!s.readonly&&<Row icon={PencilLine} title="重命名会话" action={()=>toggle("rename")}/>}
        {version&&ready&&can("manage")&&can("details")&&(!s.readonly||s.archived)&&s.kind==="main"&&!s.parentId&&<Row icon={s.archived?ArchiveRestore:Archive} title={s.archived?"恢复会话":"归档会话"} action={()=>{
          if(confirm((s.archived?"恢复":"归档")+"这个会话及其分支？")){toggle(undefined);void perform({op:"archive",sessionId:s.id,archived:!s.archived,requestId:requestId()});}
        }}/>}
        {!can("details")&&<p className="rw-hint">在电脑端「调整权限」中开启历史分支和操作明细，即可查看工具记录。</p>}
      </>:menu==="rename"?<div className="rw-form">
        <label>会话名称<input value={title} maxLength={100} onChange={e=>rename(e.target.value)}/></label>
        <button className="rw-primary" disabled={!title.trim()||busy} onClick={()=>{toggle(undefined);void perform({op:"rename",sessionId:s.id,title,requestId:requestId()});}}>保存</button>
      </div>:<>
        {linked.map(({r,d})=><Row key={r.id+"/"+d.index} icon={File} title={d.name} action={()=>doc(r,d.index)}/>)}
        {pics.map(({r,i})=><Row key={r.id+"/img/"+i} icon={File} title={"图片 "+(i+1)} action={()=>image(r,i)}/>)}
        {!linked.length&&!pics.length&&<p className="rw-hint">已加载的消息里暂无可预览的文件。请确认电脑已授权查看图片或项目文件。</p>}
      </>}
    </Sheet>}
    {file&&<Viewer source={file} bridge={bridge} peer={peer.id} sessionId={s.id} close={()=>view(undefined)}/>}
  </div>;
}
