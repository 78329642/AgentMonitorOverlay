import type { DeviceResult, HostEvent } from "@amo-studio/protocol";
import type { DirectHost } from "./catalog.js";

// Keep a single listener for all pending phones. No request or response body enters the queue.
export class FocusWatch {
  private pending=new Set<()=>void>();
  private event=(e:HostEvent)=>{
    if(e.type==="session.upserted"||e.type==="task.upserted"||
      ((e.type==="item.appended"||e.type==="item.updated")&&["approval","question","turn","error"].includes(e.item.type)))this.wake();
  };
  constructor(private host:DirectHost){host.on("event",this.event);}
  wake(){for(const finish of this.pending)finish();}
  close(){this.host.off("event",this.event);this.wake();}
  wait(cursor:number){
    if(this.host.store.lastEventSeq()!==cursor)return;
    return new Promise<void>(resolve=>{
      const finish=()=>{clearTimeout(timeout);this.pending.delete(finish);resolve();};
      const timeout=setTimeout(finish,12000);
      this.pending.add(finish);
    });
  }
}

// Re-project only transitions still in the current grant. A pruned interval is explicitly marked.
export function missed(host:DirectHost,since:number,view:DeviceResult):Pick<DeviceResult,"gap"|"missed">{
  const end=view.eventSeq!;
  if(!since||since===end)return {};
  const first=Number(host.store.db.prepare("SELECT min(seq) AS n FROM events").get()?.n??end);
  const start=Math.max(first-1,end-5000,since);
  const visible=new Map(view.sessions?.filter(s=>!s.archived&&s.kind!=="sub").map(s=>[s.id,s]));
  const notices=new Map<string,NonNullable<DeviceResult["missed"]>[number]>();
  const rows=host.store.db.prepare(`SELECT seq,created_at AS at,type,
    json_extract(payload,'$.session.id') AS sid,json_extract(payload,'$.session.status') AS status,
    json_extract(payload,'$.session.endedAt') AS ended,json_extract(payload,'$.item.sessionId') AS owner,
    json_extract(payload,'$.item.type') AS kind,json_extract(payload,'$.item.id') AS item
    FROM events WHERE seq>? AND seq<=? AND (type='session.upserted' OR
      (type='item.appended' AND json_extract(payload,'$.item.type') IN ('approval','question'))) ORDER BY seq`);
  for(const row of rows.iterate(start,end)){
    const session=String(row.sid??row.owner),current=visible.get(session);
    if(!current)continue;
    let label="";
    if(row.type==="item.appended"){
      if(current.requests?.some(r=>r.id===row.item))continue;
      label=row.kind==="approval"?"审批已结束":"提问已结束";
    }else{
      if(!row.ended||row.ended===current.endedAt)continue;
      label=row.status==="error"?"运行出错":row.status==="interrupted"?"已中断":row.status==="idle"||row.status==="completed"?"本轮结束":"";
    }
    if(label)notices.set(JSON.stringify([session,row.item??row.ended]),{seq:Number(row.seq),session,label,at:String(row.at)});
  }
  return {gap:since>end||start>since||notices.size>100,missed:[...notices.values()].slice(-100)};
}
