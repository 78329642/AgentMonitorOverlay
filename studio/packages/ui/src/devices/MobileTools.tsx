import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, FileCode2, Folder, GitBranch, LayoutDashboard, Monitor, Search } from "lucide-react";
import type { DeviceMessage, DeviceResult, MobileCard, MobileCommand } from "@amo-studio/protocol";
import type { Hub } from "./hub.js";
import { alive, reason, requestId, when, type Bridge, type Connection } from "./model.js";
import { Busy, Sheet } from "./controls.js";
import "./phoneTools.css";

const tools=[["search","全文搜索",Search],["files","源码",Folder],["git","Git",GitBranch],["canvas","画布",LayoutDashboard],["screen","截图",Monitor]] as const;
type Mode=typeof tools[number][0];
export function MobileTools({hub}:{hub:Hub}){
  const [mode,set]=useState<Mode>(),[id,select]=useState("");
  const peers=hub.connections.filter(c=>alive(c)&&c.data?.mobileTools);
  const pc=id?peers.find(c=>c.peer.id===id):peers[0];
  useEffect(()=>{if(!pc&&id){set(undefined);select("");}},[id,pc]);
  if(!pc)return null;
  return <><div className="pt-strip">{tools.map(([k,title,Icon])=><button key={k} onClick={()=>{select(pc.peer.id);set(k);}}><Icon size={16}/>{title}</button>)}</div>
    {mode&&<Sheet title={tools.find(t=>t[0]===mode)![1]} close={()=>set(undefined)}>
      {peers.length>1&&<select aria-label="选择工作电脑" value={pc.peer.id} onChange={e=>select(e.target.value)}>{peers.map(p=><option key={p.peer.id} value={p.peer.id}>{p.peer.name} · {p.peer.address}</option>)}</select>}
      <Tool key={pc.peer.id+pc.data?.scope+mode} hub={hub} pc={pc} mode={mode} close={()=>set(undefined)}/>
    </Sheet>}</>;
}
export function ContextRows({items,item}:{items:DeviceMessage[];item:string}){
  return <div className="pt-context">{items.map(m=><section key={m.id} data-hit={m.id===item}>
    <small>{m.type==="user"?"你":"模型"} · {when(m.time)}</small><p>{m.text}</p>
  </section>)}</div>;
}
function Tool({hub,pc,mode,close}:{hub:Hub;pc:Connection;mode:Mode;close:()=>void}){
  const data=pc.data!,catalog=data.catalog;
  const sources=mode==="canvas"?catalog?.topics:catalog?.projects.filter(p=>!p.common);
  const [root,choose]=useState(sources?.[0]?.id??""),[path,cd]=useState(""),[query,edit]=useState("");
  const [result,set]=useState<DeviceResult>(),[error,warn]=useState(""),[busy,wait]=useState(false);
  const [detail,show]=useState<{title:string;response:DeviceResult;item?:string;session?:string}>();
  const [node,select]=useState<MobileCard>(),[comment,write]=useState("");
  const [ticket,ask]=useState("");
  const serial=useRef(0);
  const right=mode==="canvas"?"board":mode==="screen"?"screen":mode==="search"?undefined:"source";
  const permitted=!right||data.rights.includes(right);
  async function run(command:MobileCommand,title?:string){
    const n=++serial.current;wait(true);warn("");
    try{
      const response=await hub.bridge.run(pc.peer.id,{op:"mobile",command});
      if(n!==serial.current)return;
      if(response.scope!==data.scope)throw new Error("授权已变化，请刷新");
      if(title)show({title,response,...command.type==="context"?{item:command.item,session:command.session}:{}});
      else if(command.type==="search"&&command.before)set(old=>({...response,hits:[...old?.hits??[],...response.hits??[]]}));
      else if(command.type==="comment"){write("");select(undefined);await run({type:"canvas",topic:root});}
      else{
        set(response);
        if(command.type==="screen")ask(response.screenState==="waiting"?command.ticket:"");
      }
    }catch(e){if(n===serial.current){warn(reason(e));ask("");}}
    finally{if(n===serial.current)wait(false);}
  }
  useEffect(()=>{
    set(undefined);select(undefined);show(undefined);write("");
    if(!permitted||!root)return;
    if(mode==="files"||mode==="git")void run({type:mode,workspace:root,path});
    if(mode==="canvas")void run({type:"canvas",topic:root});
  },[root,path,mode,permitted]);
  useEffect(()=>{
    if(!ticket||busy)return;
    const timer=setTimeout(()=>void run({type:"screen",ticket}),2500);
    return()=>clearTimeout(timer);
  },[ticket,busy]);
  if(!permitted)return <p className="rw-hint">请在电脑「设备连接 → 已授权设备 → 调整权限」开启{mode==="canvas"?"我的设备下的画布批注":mode==="screen"?"窗口截图":"浏览项目源码和 Git 差异"}。</p>;
  if(detail)return <div className="pt-tool">
    <button className="rw-link" onClick={()=>show(undefined)}><ArrowLeft size={16}/>{detail.title}</button>
    {detail.item?<><button className="rw-link" onClick={()=>{
      const card=hub.cards.find(c=>c.connection.peer.id===pc.peer.id&&c.sessions.some(s=>s.id===detail.session));
      if(card){close();hub.open(card,card.sessions.find(s=>s.id===detail.session));}
    }}>进入会话 <ArrowUpRight size={15}/></button><ContextRows items={detail.response.messages??[]} item={detail.item}/></>:
      <pre>{detail.response.content?.split("\n").map((line,i)=><div key={i} data-sign={mode==="git"?line[0]:""}>{line||" "}</div>)}</pre>}
  </div>;
  return <div className="pt-tool">
    {mode==="search"?<>
      <form className="pt-search" onSubmit={e=>{e.preventDefault();if(query.trim())void run({type:"search",query});}}>
        <input placeholder="查找所有会话的消息和回答" aria-label="全文关键词" maxLength={150} value={query} onChange={e=>{edit(e.target.value);set(undefined);}} disabled={busy}/>
        <button className="rw-primary" disabled={busy||!query.trim()}>查找</button></form>
      {result?.hits?.map(hit=><button className="pf-row" key={hit.item} disabled={busy} onClick={()=>void run({type:"context",session:hit.session,item:hit.item},"返回结果")}>
        <span className="rw-expand"><small>{data.sessions?.find(s=>s.id===hit.session)?.title} · {when(hit.time)}</small><strong>{hit.text}</strong></span></button>)}
      {result?.cursor&&<button className="rw-link" disabled={busy} onClick={()=>void run({type:"search",query,before:result.cursor})}>更多结果</button>}
      {result&&!result.hits?.length&&<p>没有匹配的消息</p>}
    </>:mode==="screen"?<>
      <p className="rw-hint">向 {pc.peer.name} 请求一张截图。请在电脑「设备连接 → 允许连接本机」中选择窗口并确认，90 秒后失效。</p>
      {result?.image&&<a className="pt-shot"><img src={result.image} alt="已确认的窗口截图"/></a>}
      {result?.screenState==="denied"&&<p>对方已拒绝或请求过期。</p>}
      <button className="rw-primary" disabled={!!ticket||busy} onClick={()=>void run({type:"screen",start:true,ticket:requestId()})}>{ticket?"等待电脑确认…":"请求窗口截图"}</button>
    </>:<>
      <select aria-label={mode==="canvas"?"选择专题":"选择项目"} value={root} onChange={e=>{choose(e.target.value);cd("");}}>{sources?.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
      {!root&&<p>暂无可用的{mode==="canvas"?"专题":"项目"}</p>}
      {path&&<button className="rw-link" onClick={()=>cd(path.split("/").slice(0,-1).join("/"))}><ArrowLeft size={16}/>{path}</button>}
      {result?.content&&<p>{result.content}</p>}
      {result?.entries?.map(f=>{
        const next=[path,f.name].filter(Boolean).join("/");
        return <button className="rw-row" key={f.name} disabled={busy} onClick={()=>f.directory?cd(next):void run({type:mode==="git"&&f.state!=="??"?"diff":"source",workspace:root,path:next},f.name)}>
          {f.directory?<Folder size={17}/>:<FileCode2 size={17}/>}<span className="rw-expand">{f.name}</span><small>{f.state}</small></button>;
      })}
      {result?.entries?.length===0&&<p className="rw-hint">{mode==="git"?"没有可预览的源码变更":"没有可预览的文件"}</p>}
      {result?.board&&<CanvasList nodes={result.board} node={node} select={n=>{write("");select(n);}}/>}
      {node&&<><textarea placeholder="在这张卡片旁添加批注" maxLength={1500} value={comment} onChange={e=>write(e.target.value)}/>
        <button className="rw-primary" disabled={busy||!comment.trim()} onClick={()=>void run({type:"comment",topic:root,node:node.id,text:comment,requestId:requestId()})}>添加连线便签</button></>}
    </>}
    {busy&&!ticket&&<Busy/>}{error&&<p className="rw-alert">{error}</p>}
  </div>;
}
function CanvasList({nodes,node,select}:{nodes:MobileCard[];node?:MobileCard;select:(n?:MobileCard)=>void}){
  if(!nodes.length)return <p>画布还没有卡片</p>;
  if(!node)return <>{[...nodes].sort((a,b)=>a.y-b.y||a.x-b.x).map(n=><button className="pf-row" key={n.id} onClick={()=>select(n)}>
    <span className="rw-expand"><small>{n.group||"未分组"} · {n.task?"任务":"卡片"} · {n.links.length} 条出线</small><strong>{n.title}</strong></span></button>)}</>;
  return <><button className="rw-link" onClick={()=>select()}><ArrowLeft size={16}/>返回画布</button>
    <p style={{whiteSpace:"pre-wrap"}}>{node.title}</p>
    {nodes.filter(n=>node.links.includes(n.id)||n.links.includes(node.id)).map(n=><button key={n.id} className="rw-row" onClick={()=>select(n)}>{node.links.includes(n.id)?"→":"←"} {n.title.slice(0,50)}</button>)}</>;
}

export async function upload(bridge:Bridge,peer:string,file:{name?:string;mime?:string;data?:string}){
  if(!file.data)return;
  const token=requestId();
  for(let offset=0;offset<file.data.length;offset+=48000){
    const data=file.data.slice(offset,offset+48000);
    const result=await bridge.run(peer,{op:"mobile",command:{type:"upload",token,offset,data,name:file.name||"附件",mime:file.mime||"application/octet-stream"}});
    if(result.cursor!==offset+data.length)throw new Error("附件未完整送达");
  }
  return token;
}
