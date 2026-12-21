import { useEffect, useState } from "react";
import type { ReleaseRequest, ReleaseProgress, ReleaseRole, Session, Task } from "@amo-studio/protocol";
import { call } from "../host/client.js";
import { Modal } from "../lib/Modal.js";
import { BotAvatar } from "./BotAvatar.js";
import type { LeadDirectory } from "./LeadAppointment.js";
import "./release-plan.css";

const titles = {fix:"修复与验证",git:"提交与推送",publish:"发布与回读"};
const labels:Record<string,string> = { waiting:"等待推送验收",uploading:"上传结果待核对",preview:"已核对公开测试版",promoting:"转正结果待核对",published:"已核对正式版" };
const products = ["studio","android"] as const;
export function ReleasePlan({directory,task,session,draft,selected,onConfirmed}:{
  directory:LeadDirectory; task:Task; session:Session; draft:string; selected:readonly {botId:string}[]; onConfirmed:()=>void;
}) {
  const {link,bots,tasks,onTask}=directory;
  const [open,show]=useState(false), [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [progress,setProgress]=useState<ReleaseProgress|null>(null);
  const [preview,setPreview]=useState<ReleaseProgress|null>(null);
  const [form,setForm]=useState<ReleaseRequest>();
  const [files,setFiles]=useState("");
  const [picking,pick]=useState<ReleaseRole>();
  const [fresh,startOver]=useState(false);
  const manager = task.lead ? task.id : task.managerTaskId ?? undefined;
  const status = () => call(link,"POST /api/sessions/:id/release-plan",{id:session.id},{action:"status"});
  useEffect(()=>{
    let active=true;
    const read=()=>void status().then(row=>{ if(active) setProgress(row); }).catch(e=>{if(active && open)setError(e.message);});
    read();
    const timer=progress && !progress.stopped ? window.setInterval(read,4000) : undefined;
    return ()=>{active=false;window.clearInterval(timer);};
  },[session.id,link,open,progress?.operation,progress?.stopped]);
  const identity=(id:string)=>{
    const bot=bots.find(b=>b.id===id);
    return bot ? <span className="bot-identity"><BotAvatar name={bot.name} avatar={bot.avatar} size={20}/>{bot.name}</span> : id?"成员不可用":"选择机器人";
  };
  const change=(patch:Partial<ReleaseRequest>)=>{setForm(old=>old && {...old,...patch});setPreview(null);setError("");};
  const setup=()=>{
    setError("");setPreview(null);setFiles("");pick(undefined);
    setForm({operation:crypto.randomUUID(),managerId:manager,request:draft.trim(),commit:false,push:false,notes:"",paths:[],releases:[],
      members:{fix:selected[0]?.botId??"",git:selected[1]?.botId??"",publish:(!task.lead && task.holderBot?.id) || selected[2]?.botId || ""}});
    show(true);
  };
  async function submit(action:"preview"|"confirm"|"retry"|"stop") {
    if(!form || busy)return;
    setBusy(true);setError("");
    try {
      const input={...form,paths:files.split(/\r?\n/).map(p=>p.trim()).filter(Boolean)};
      const row=await call(link,"POST /api/sessions/:id/release-plan",{id:session.id},
        action==="preview" || action==="confirm" ? {action,input,preview:preview?.preview} : {action,operation:progress?.operation});
      if(row?.preview) setPreview(row);
      else {
        startOver(false);setProgress(row);setPreview(null);
        if (action==="confirm" && row?.stages.length && form.request===draft.trim()) onConfirmed();
      }
    } catch(e) {setError(e instanceof Error?e.message:String(e));setPreview(null);}
    finally {setBusy(false);}
  }
  const enabled=progress?.stages.find(s=>s.status!=="已验收");
  const relevant=/发版|发布|推送|提交代码|修复.*测试/.test(draft) || selected.length>1;
  return <>
    <button type="button" className={"link-btn release-entry"+(relevant?" suggested":"")} onClick={setup}>
      {progress ? progress.stopped?"协作已停止":progress.error?"协作待核对":enabled?<>{identity(progress.request.members[enabled.role])} · {enabled.status}</>:"查看协作记录" : "安排协作"}
    </button>
    {open && form && <Modal portal busy={busy} label="安排发布协作" className="release-plan" backdropClassName="release-layer" onClose={()=>show(false)}>
      <header><strong>{progress && !fresh?"发布协作进度":"安排发布协作"}</strong><button type="button" className="link-btn" onClick={()=>show(false)}>关闭</button></header>
      <div className="release-body">
        {progress && !fresh ? <>
          <p>{progress.request.request}</p>
          <div className="release-links">
            {progress.managerId && <button className="link-btn" onClick={()=>onTask(progress.managerId!)}>打开只读主控</button>}
            {progress.source!==session.id && <button className="link-btn" onClick={()=>onTask(progress.original,progress.source)}>返回原任务</button>}
          </div>
          {progress.stages.map((s,i)=><article key={s.taskId}>
            <div><b>{i+1}　{s.role==="git" && !progress.request.push?"仅提交":titles[s.role]} · {identity(progress.request.members[s.role])}</b><button type="button" className="link-btn" onClick={()=>onTask(s.taskId,s.sessionId)}>打开任务</button></div>
            <span>{s.status}</span>
            {s.evidence && <details><summary>交付凭据</summary>{s.resultId}<pre>{s.evidence}</pre></details>}
          </article>)}
          {progress.publications.map(row=><p key={row.product}>{row.product} · {labels[row.status]} {row.url && <a target="_blank" rel="noreferrer" href={row.url}>查看发布</a>}</p>)}
          <details><summary>本人确认的授权范围</summary>
            <p>确认时间 {new Date(progress.authorizedAt).toLocaleString()} · {progress.operation}</p>
            <p>{progress.repository || "本地"} · {progress.branch} · {progress.base}</p>
            <p>{progress.request.paths.join("、")}</p>
            <p>{progress.request.commit?"允许提交":"不提交"} · {progress.request.push?"允许推送":"不推送"}</p>
            {progress.request.releases.map(r=><p key={r.product}>{r.product} {r.version} · {r.promote?"公开测试版并转正式":"仅公开测试版"}</p>)}
            {progress.sha && <p>本地提交 {progress.sha}</p>}{progress.pushed && <p>远端回读 {progress.pushed}</p>}
          </details>
          {progress.error && <p role="alert" className="form-error">{progress.error}</p>}
        </> : <>
          <label>本次要求<textarea className="field" value={form.request} onChange={e=>change({request:e.target.value})}/></label>
          <label>独立只读主控<select className="field" disabled={!!manager} value={form.managerId??""} onChange={e=>change({managerId:e.target.value||undefined})}>
            <option value="">新建关联主控 · 沿用当前渠道与项目目录</option>
            {tasks.filter(t=>t.lead && !t.archivedAt && !t.remote && t.workspaceId===task.workspaceId && (!task.topicId || t.topicId===task.topicId)).map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
          </select></label>
          <div className="release-roles">{(["fix","git","publish"] as ReleaseRole[]).map((role,i)=><div key={role}>{i+1} · {titles[role]}
            <button type="button" className="field" aria-label={titles[role]} aria-expanded={picking===role} disabled={role==="publish" && !!task.holderBot && !task.lead}
              onClick={()=>pick(picking===role?undefined:role)}>{identity(form.members[role])}</button>
          </div>)}</div>
          {picking && <div className="release-roster" aria-label="选择机器人">{bots.map(b=><button key={b.id} type="button" className="link-btn" disabled={!b.enabled}
            onClick={()=>{ change({members:{...form.members,[picking]:b.id}});pick(undefined); }}>{identity(b.id)}</button>)}</div>}
          <small>{task.holderBot && !task.lead?"保留原卡和发版机器人，推送验收后在这里继续。":"主控按顺序派卡，验收通过后才启动下一步。"}修复卡可写项目，Git 和发版操作由 Host 逐项核对授权。</small>
          <label>允许修复和提交的已跟踪文件<textarea className="field" placeholder="每行一个仓库相对路径，排除已有修改" value={files} onChange={e=>{setFiles(e.target.value);setPreview(null);}}/></label>
          <div className="release-links">
            <label><input type="checkbox" checked={form.commit} onChange={e=>change(e.target.checked?{commit:true}:{commit:false,push:false,releases:[]})}/>允许提交</label>
            <label><input type="checkbox" disabled={!form.commit} checked={form.push} onChange={e=>change({push:e.target.checked,releases:[]})}/>允许推送同名分支</label>
          </div>
          {products.map(product=>{
            const item=form.releases.find(p=>p.product===product);
            const others=form.releases.filter(p=>p.product!==product);
            const update=(patch:Partial<NonNullable<typeof item>>)=>change({releases:[...others,{product,version:"",promote:false,publish:true,...item,...patch}]});
            return <div className="release-links" key={product}>
              <label><input type="checkbox" checked={!!item} disabled={!form.push} onChange={e=>e.target.checked?update({}):change({releases:others})}/>公开上传 {product==="studio"?"Studio":"Android"} 测试版</label>
              {item && <><input aria-label={product+" 版本"} className="field" placeholder="X.Y.Z" value={item.version} onChange={e=>update({version:e.target.value})}/>
                <label><input type="checkbox" checked={item.promote} onChange={e=>update({promote:e.target.checked})}/>验收附件后转正式</label></>}
            </div>;
          })}
          {!!form.releases.length && <label>公开发布说明<textarea className="field" value={form.notes} onChange={e=>change({notes:e.target.value})}/></label>}
          {preview && <article><b>确认范围 · {preview.repository || "本地"} / {preview.branch}</b><p>基线 {preview.base}</p>
            <p>{preview.request.paths.length} 个文件 · 修复{form.commit?" → 提交":""}{form.push?" → 推送":""}{preview.request.releases.map(r=>" → "+r.product+" "+r.version+(r.promote?" 公开并转正式":" 公开测试版")).join("")}</p>
            <small>仅授权本次安排。变更范围、成员或提交后会暂停核对。</small></article>}
        </>}
      </div>
      {error && <div role="alert" className="form-error">{error}</div>}
      <footer>{progress && !fresh ? progress.stopped ? <button className="link-btn" type="button" onClick={()=>{setup();startOver(true);}}>重新安排</button> : <>
        <button disabled={busy} type="button" className="link-btn" onClick={()=>void submit("stop")}>停止后续工作</button>
        <button disabled={busy} type="button" className="btn-primary small" onClick={()=>void submit("retry")}>核对并恢复</button>
      </> : <button disabled={busy} type="button" className="btn-primary small" onClick={()=>void submit(preview?"confirm":"preview")}>{busy?"正在核对…":preview?"本人确认并安排":"预览协作"}</button>}</footer>
    </Modal>}
  </>;
}
