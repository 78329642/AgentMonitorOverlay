import { alive, label, type Card, type FocusTarget } from "./model.js";

export type FocusRow={target:FocusTarget;key:string;title:string;sub:string;status:string;time:string;kind:"waiting"|"running"|"error"|"done";hint?:string};
export function focusRows(cards:Card[],minutes:number,now:number){
  const rows:FocusRow[]=[];
  for(const card of cards){
    if(!alive(card.connection)||card.task?.archived)continue;
    const peer=card.connection.peer,sub=peer.name+" · "+card.project;
    const add=(kind:FocusRow["kind"],status:string,time:string,session="",item="",title=card.title,hint?:string)=>{
      const target={peer:peer.id,task:card.taskId,session,item,delivery:!session};
      rows.push({target,key:JSON.stringify([peer.id,card.taskId,session,item]),title,sub,status,time,kind,hint});
    };
    if(card.task?.reviewId)add("waiting","待验收",card.time,"",card.task.reviewId);
    for(const id of card.task?.decisionIds??[])add("waiting","待决策",card.time,"",id);
    for(const s of card.sessions){
      if(s.archived||s.kind==="sub")continue;
      const title=s.name&&s.name!==card.title?card.title+" · "+s.name:card.title;
      const row=(kind:FocusRow["kind"],status:string,item="",time=s.updatedAt)=>add(kind,status,time,s.id,item,title,s.snippet);
      if(s.requests?.length)for(const r of s.requests)row("waiting",r.type==="approval"?"待审批":"待回复",r.id);
      else if(s.waiting||s.status.startsWith("awaiting"))row("waiting",label(s));
      else if(s.status==="running"){
        const stalled=now-Date.parse(s.lastActivity??s.updatedAt)>=minutes*60000;
        if(stalled)row("error","长时间未更新");
        else row("running","执行中","",s.startedAt??s.updatedAt);
      }else if(s.status==="error"||s.status==="interrupted")row("error",label(s));
      else if(s.endedAt||s.status==="completed")row("done","已结束","",s.endedAt??s.updatedAt);
    }
  }
  return rows.sort((a,b)=>b.time.localeCompare(a.time));
}
