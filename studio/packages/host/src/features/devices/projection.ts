import type { DeviceMessage, DeviceRight, SessionItem, FileDiff } from "@amo-studio/protocol";
import type { Store } from "../../store/store.js";
import { documentRefs } from "./documents.js";

type Visibility = { extended: boolean; rights: DeviceRight[]; root: string; children: Set<string> };
const trim = (text: string | undefined, max=16000) => !text || text.length<=max ? text : text.slice(0,max)+"\n…请在电脑上查看剩余内容";
// Tool output can include environment dumps. Restrict it to opt-in clients and mask common credential formats.
const mask = (s?: string) => trim(s)?.replace(/\b(Bearer|Basic)\s+[a-z0-9._+/=-]+/gi,"$1 •••")
  .replace(/((?:[\w-]*(?:token|secret|password|credential|api[_-]?key|authorization))["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,"$1•••")
  .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}/g,"•••");
const file = (d: FileDiff): FileDiff => ({
  path:trim(d.path,400)!,added:d.added,removed:d.removed,change:d.change,diff:mask(d.diff),
});
export function projectItem(item: SessionItem, v:Visibility): DeviceMessage | undefined {
  const { rights, extended } = v;
  const details = extended && rights.includes("details");
  const documents = extended && rights.includes("documents") && (item.type!=="tool"||details)
    ? documentRefs(item, v.root).map(({path,...ref})=>ref) : [];
  const base = {id:item.id,seq:item.seq,time:item.createdAt,documents:documents.length ? documents : undefined};
  switch (item.type) {
    case "user":
      if (item.botLetter || item.delegationReport || item.relayFromSessionId) return;
      return { ...base, type:item.type,text:item.text,state:item.delivery,images:rights.includes("files") ? item.images?.filter(i=>i.id).length : undefined };
    case "agent": return {...base,type:item.type,text:item.markdown,streaming:item.streaming};
    case "error": return {...base,type:item.type,text:details ? mask(item.message)! : "执行出错，请在电脑上查看日志"};
    case "approval": return {...base,type:item.type,text:[item.summary,item.detail].filter(Boolean).join("\n"), pending:item.state==="pending",state:item.state};
    case "question": {
      const supported = item.questions?.length && !item.questions.some(q=>q.secret) && !item.form && !item.plan;
      const prompts = supported ? item.questions!.map(q=>({id:q.id,question:q.question,multiSelect:q.multiSelect,other:q.other,options:q.options.map(o=>({label:o.label,description:o.description}))})) : undefined;
      const plan = extended && item.source==="plan-review" && !!item.plan;
      return {...base,type:item.type,text:plan ? item.plan! : prompts?.map(q=>q.question).join("\n") ?? "请在电脑上处理这个问题",plan,state:item.state,pending:item.state==="pending",questions:prompts};
    }
  }
  if (!extended) return;
  switch (item.type) {
    // Reasoning and raw runtime fields never leave the Host.
    case "tool":
      if (!details) return;
      return {...base,type:"operation",text:mask(item.summary) || item.name, operation:{ name:trim(item.name,140)!,input:mask(item.input),output:mask(item.detail),status:item.status,exitCode:item.exitCode,durationMs:item.durationMs,files:item.files?.slice(0,20).map(file) }};
    case "subagent":
    case "delegation":
      if (!details || !v.children.has(item.childSessionId)) return;
      return {...base,type:"subagent",childId:item.childSessionId,text:mask(item.type==="subagent" ? item.summary : item.title)!};
    case "turn": {
      if (!details || !item.usage) return;
      const duration = item.endedAt && Date.parse(item.endedAt)-Date.parse(item.startedAt);
      return {...base,type:"turn",state:item.state,text:"本轮用量",usage:{input:item.usage.input,output:item.usage.output,duration:typeof duration==="number"?duration:undefined}};
    }
    case "compaction": return {...base,type:"compaction",state:item.state,text:item.state==="running"?"正在压缩上下文":item.state==="failed"?"上下文压缩失败":"已压缩上下文"};
    case "notice": if (details) return {...base,type:"notice",text:mask(item.message)!,state:item.level}; return;
    case "command": if (details) return {...base,type:"operation",text:item.name,operation:{name:item.name,output:mask(item.output),status:"completed"}}; return;
  }
}

export function history(store: Store, sessionId: string, options: {before?: number; after?: number; focusItem?:string}, v: Visibility) {
  const messages: DeviceMessage[] = [];
  const forward = options.after !== undefined;
  const types = ["user","agent","question","approval","error"];
  if (v.extended) {
    types.push("compaction");
    if (v.rights.includes("details")) types.push("tool","subagent","delegation","command","turn","notice");
  }
  const sql = "SELECT seq,body FROM items WHERE session_id=? AND seq "+(forward ? ">" : "<")+" ? AND type IN ("+types.map(()=>"?").join(",")+") ORDER BY seq "+(forward ? "ASC":"DESC");
  let bytes = 0, boundary = false, cursor = options.after ?? 0;
  for (const row of store.db.prepare(sql).iterate(sessionId, forward ? cursor : options.before ?? Number.MAX_SAFE_INTEGER, ...types)) {
    const item = {...JSON.parse(String(row.body)),seq:Number(row.seq)} as SessionItem;
    const m = projectItem(item,v);
    if (!m) { if (forward) cursor=item.seq; continue; }
    if (Buffer.byteLength(JSON.stringify(m))>500000) {
      m.text = m.text.slice(0,12000)+"\n内容过长，请在电脑上查看完整内容";
      m.pending=false; delete m.questions; delete m.operation;
    }
    bytes+=Buffer.byteLength(JSON.stringify(m));
    if (messages.length>=60 || bytes>1500000) { boundary=true; break; }
    messages.push(m);
    cursor = Math.max(cursor,m.seq);
  }
  // An asynchronous question can still be open even when it is older than the page of recent messages.
  const outstanding:DeviceMessage[]=[];
  if(v.extended&&!options.before) {
    const stmt=store.db.prepare("SELECT seq,body FROM items WHERE session_id=? AND type IN ('approval','question') AND json_extract(body,'$.state')='pending' ORDER BY (id=?) DESC,seq LIMIT 8");
    let total=0;
    for (const row of stmt.iterate(sessionId,options.focusItem??'')) {
      const item=projectItem({...JSON.parse(String(row.body)),seq:Number(row.seq)},v);
      if(!item)continue;
      const size=Buffer.byteLength(JSON.stringify(item));
      if(size>500000 || total+size>1000000) continue;
      outstanding.push(item);total+=size;
    }
  }
  return {messages:forward?messages:messages.reverse(),outstanding,older:!forward&&boundary,more:forward&&boundary,cursor};
}
