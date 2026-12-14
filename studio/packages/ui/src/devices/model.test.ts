import { describe,expect,it } from "vitest";
import type { DeviceSession,DeviceMessage } from "@amo-studio/protocol";
import { belongs,cardsFor,combine,replayAfter,threadTree, type Connection } from "./model.js";

const s: DeviceSession={id:"a",taskId:"task",title:"同名任务",name:"主会话",status:"idle",updatedAt:"2026-12-12T12:00:00Z",kind:"main"};
const reply:DeviceMessage={id:"reply",seq:4,text:"部分",time:s.updatedAt,type:"agent",streaming:true};
const make=(id:string,sessions:DeviceSession[]):Connection=>({peer:{id,name:"同名电脑",address:"192.168.1.2:47862",check:"AABB1122"},data:{name:"同名电脑",rights:[],model:"GPT",project:"PhoneDemo",sessions}});
describe("remote workbench",()=>{

  it("distinguishes same-name projects by id and includes topics, bot homes and tasks with no session",()=>{
    const one=make("p1",[{...s,id:"home",taskId:"tb",botId:"b",workspaceId:"a"},{...s,id:"topicmsg",topicId:"t",taskId:"topic:t",workspaceId:"b"}]);
    one.data!.catalog={projects:[{id:"a",name:"同名"},{id:"b",name:"同名"}],profiles:[],topics:[{id:"t",workspaceIds:["a","b"],name:"手机专题"}]};
    one.data!.directory={personal:true,botsEnabled:true,bots:[{id:"b",name:"手机机器人",enabled:true,profileId:"m",workspaceId:"a",taskId:"tb",homeSessionId:"home",open:1,waiting:0}],groups:[],
      tasks:[{id:"initial",title:"待办",column:"todo",workspaceId:"a",topicId:"t",updatedAt:s.updatedAt}]};
    const all=cardsFor([one]);
    const projects=all.filter(c=>c.kind==="project");
    const task=all.find(c=>c.kind==="task")!;
    const section=all.find(c=>c.kind==="topic")!;
    expect(projects).toHaveLength(2);
    expect(task.sessions).toHaveLength(0);
    expect(projects.filter(p=>belongs(task,p)).map(p=>p.entityId)).toEqual(["a"]);
    expect(projects.filter(p=>belongs(section,p))).toHaveLength(2);
    expect(all.find(c=>c.kind==="bot")?.sessions[0]?.id).toBe("home");
    expect(section.sessions[0]?.id).toBe("topicmsg");
    expect(belongs(task,section)).toBe(true);
  });

  it("groups by peer and task, keeps old clients usable and ignores archived pending counts",()=>{
    const newer={...s,id:"b",waiting:"question" as const,updatedAt:"2026-12-13T12:00:00Z"};
    const archived={...newer,id:"old",archived:true};
    const rows=cardsFor([make("one",[s,newer,archived]),make("two",[s]),make("legacy",[{...s,taskId:undefined}])]);
    expect(rows.map(t=>t.key)).toEqual(["one/task","two/task","legacy/a"]);
    expect(rows[0]?.pending.map(p=>p.id)).toEqual(["b"]);
    expect(rows[0]?.sessions).toHaveLength(3);
  });
  it("roots an orphan without guessing an inaccessible parent",()=>{
    const child={...s,id:"c",kind:"sub" as const,parentId:s.id};
    const fork={...s,id:"f",kind:"fork" as const,parentId:"other"};
    const tree=threadTree([s,child,fork]);
    expect(tree.get("")?.map(x=>x.id)).toEqual(["a","f"]);
    expect(tree.get("a")).toEqual([child]);
  });
  it("re-reads mutable messages and replaces streamed rows instead of repeating them",()=>{
    const q:DeviceMessage={...reply,id:"q",type:"question",seq:2,pending:true,streaming:false};
    const rows=[q,reply];
    expect(replayAfter(rows)).toBe(1);
    expect(combine(rows,[{...reply}])).toBe(rows);
    const updated=combine(rows,[{...q,pending:false},{...reply,text:"完整",streaming:false}]);
    expect(updated.map(r=>r.text)).toEqual(["部分","完整"]);
    expect(replayAfter(updated)).toBe(3);
    expect(combine(updated,[{...reply,id:"older",seq:1}]).map(r=>r.seq)).toEqual([1,2,4]);
  });
});
