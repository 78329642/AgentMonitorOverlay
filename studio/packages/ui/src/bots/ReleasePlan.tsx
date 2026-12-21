import { ArrowUpRight, Check, CircleAlert, CircleCheck, CirclePause, CircleStop, Clock3, Hourglass, LoaderCircle } from "lucide-react";
import { collaborationStatus, type StepTone } from "./collaborationStatus.js";
import { useEffect, useRef, useState } from "react";
import { type ReleaseDelegationRoutes, type ReleaseProgress, type Session } from "@amo-studio/protocol";
import { call } from "../host/client.js";
import { BotAvatar } from "./BotAvatar.js";
import type { LeadDirectory } from "./LeadAppointment.js";
import "./release-plan.css";

type Command=ReleaseDelegationRoutes["POST /api/sessions/:id/release-plan"]["req"];
const labels:Record<string,string> = { waiting:"等待推送验收",uploading:"上传结果待核对",preview:"已核对公开测试版",promoting:"转正结果待核对",published:"已核对正式版" };
export function useChatCollaboration(directory:LeadDirectory|undefined,session:Session|undefined,lastItem:string|undefined,onError?:(message:string)=>void) {
  const [row,setRow]=useState<ReleaseProgress|null>(null);
  const [busy,setBusy]=useState(false);
  const version=useRef(0);
  const link=directory?.link, id=session?.id;
  const [scope,setScope]=useState(id);
  const progress=scope===id && !row?.preview?row:null;
  const settledItem=session?.status==="idle"?lastItem:undefined;
  const polling=progress && !progress.stopped && (!progress.stages.length || progress.stages.some(s=>s.status!=="已验收"));
  const interval=polling ? progress.queued || !progress.stages.length ? 700 : 2500 : 0;
  useEffect(()=>{
    if (!id || !link || busy) return;
    let active=true;
    let timer:number|undefined;
    const read=async()=>{
      const token=version.current;
      try {
        const result=await call(link,"POST /api/sessions/:id/release-plan",{id},{action:"status"});
        if (active && token===version.current) { setRow(result);setScope(id); }
      } catch { /* A remote, archived or otherwise ineligible session has no local plan. */ }
      if (active && interval) timer=window.setTimeout(read,interval);
    };
    void read();
    return ()=>{ active=false;window.clearTimeout(timer); };
  },[id,link,session?.status,settledItem,interval,busy]);
  async function send(cmd:Command) {
    if (!link || !id || busy) return false;
    const token=++version.current;
    setBusy(true);
    try {
      const result=await call(link,"POST /api/sessions/:id/release-plan",{id},cmd);
      if (token===version.current) {setRow(result);setScope(id);}
      return true;
    } catch(e) {onError?.(e instanceof Error?e.message:String(e));return false;}
    finally {version.current++;setBusy(false);}
  }
  function command(text:string):Command|undefined {
    if (!progress) return;
    const {operation,stopped}=progress;
    if (!stopped && /^(停止|取消|恢复)协作[。！!]?$/.test(text)) return {action:text.startsWith("恢复")?"retry":"stop",operation};
  }
  return {send,command,busy,card:progress && directory && session && <CollaborationProgress key={progress.operation} row={progress} directory={directory} source={session.id===progress.source}
    busy={busy} act={text=>{const cmd=command(text);if (cmd) void send(cmd);}}/>};
}

const icons={queued:Clock3,waiting:Hourglass,running:LoaderCircle,review:CirclePause,done:CircleCheck,blocked:CircleAlert,stopped:CircleStop};
const publicationTone:Record<string,StepTone>={waiting:"waiting",uploading:"review",preview:"done",promoting:"review",published:"done"};

function CollaborationProgress({row,directory,busy,act,source}:{source:boolean;row:ReleaseProgress;directory:LeadDirectory;busy:boolean;act:(text:string)=>void}) {
  const {bots,onTask}=directory;
  const {request:r,stopped}=row;
  const {steps,current,count,complete,tone,label,error,canRetry}=collaborationStatus(row);
  const Icon=icons[tone];
  return <section className="chat-collaboration" aria-label="协作进度" data-tone={tone}>
    <header>
      <div className="collaboration-headline" role="status">
        <Icon aria-hidden size={17}/>
        <strong>{label}</strong>
        {current>=0 && !row.queued && <span>第 {current+1} 步</span>}
      </div>
      <span className="collaboration-count">已验收 {count}/{steps.length}</span>
      {row.managerId && <button type="button" className="link-btn" onClick={()=>onTask(row.managerId!)}>查看主控</button>}
      {!source && <button type="button" className="link-btn" onClick={()=>onTask(row.original,row.source)}>原任务</button>}
    </header>
    <div className="collaboration-meter" aria-hidden>{steps.map(s=><span key={s.role} data-tone={s.tone}/>)}</div>
    {error && <p className="collaboration-reason" role={stopped?"status":"alert"}>{error}</p>}
    {steps.map(({role,stage,tone:state,label:status,detail},i)=>{
      const bot=bots.find(b=>b.id===r.members[role]),job=r.jobs?.[i];
      const title=job?.instruction??(role==="fix"?"修复与验证":role==="git"?r.push?"提交并推送同名分支":"仅本地提交":"发布与回读");
      const StateIcon=icons[state];
      const badge=<><StateIcon size={14} aria-hidden/>{status}</>;
      return <div key={role} className="collaboration-step" data-tone={state} aria-current={i===current?"step":undefined}>
        <div className="collaboration-line">
          <span className="collaboration-index" aria-hidden>{state==="done"?<Check size={14}/>:i+1}</span>
          <span className="bot-identity"><BotAvatar name={bot?.name??"成员不可用"} avatar={bot?.avatar} size={21}/>{bot?.name??"成员不可用"}</span>
          <span className="collaboration-work">{title}{job && <small> · {job.write?"可写项目":"只读"}</small>}</span>
          {stage ? <button type="button" className="collaboration-badge" title={stage.status+" · 打开任务"} onClick={()=>onTask(stage.taskId,stage.sessionId)}>{badge}<ArrowUpRight size={12} aria-hidden/></button> :
            <span className="collaboration-badge">{badge}</span>}
        </div>
        {detail && detail!==error && <p className="collaboration-reason">{detail}</p>}
        {stage?.evidence && <details><summary>验证证据</summary><pre>{stage.evidence}</pre></details>}
      </div>;
    })}
    {r.releases.map((release,i)=>{
      const proof=row.publications[i];
      return <p className="collaboration-publication" key={release.product}>{release.product==="studio"?"Studio":"Android"} {release.version} · {release.promote?"公开测试版并转正式":"仅公开测试版"}
        {proof && <><span data-tone={publicationTone[proof.status]}>{labels[proof.status]}</span>{proof.url && <a target="_blank" rel="noreferrer" href={proof.url}>查看发布</a>}</>}</p>;
    })}
    <footer>
      <details><summary>原要求与授权记录</summary>
        <p>{r.request}</p>
        {r.paths.length>0 && <><p>{row.repository || "本地"} / {row.branch} · {row.base.slice(0,10)}</p><p>修复范围 · {r.paths.join("、")}</p></>}
        {r.notes && <p>公开说明 · {r.notes}</p>}
        {row.authorizedAt && <p>安排时间 · {new Date(row.authorizedAt).toLocaleString()}</p>}
        {row.sha && <p>提交 · {row.sha}</p>}{row.pushed && <p>远端回读 · {row.pushed}</p>}
        <small>协作编号 · {row.operation}</small>
      </details>
      {!stopped && !complete && <div className="collaboration-actions">
        <button type="button" disabled={busy} className="link-btn" onClick={()=>act("停止协作")}>停止后续工作</button>
        {canRetry && <button type="button" disabled={busy} className="link-btn" onClick={()=>act("恢复协作")}>核对并恢复</button>}
      </div>}
    </footer>
  </section>;
}
