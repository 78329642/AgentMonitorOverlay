import { expect,it } from "vitest";
import { coordinatedMessage,directCollaboration } from "./chat-collaboration.js";
const bots=["公司Codex","Git小管理","发版机器人"].map((name,i)=>({name,id:String(i)}));
const local="@公司Codex 修复 src/a.ts、src/b.ts 并验证，然后 @Git小管理 提交";
const release=local+"并推送，@发版机器人 公开发布 Studio 1.2.3 正式版、Android 1.2.4 测试版，发布说明：修复启动错误";
it("only routes ordered deliveries together",()=>{
  expect(coordinatedMessage("@公司Codex 评审\n@Git小管理 看下分支")).toBe(false);
  expect(coordinatedMessage("@公司Codex 修复，交给 @Git小管理 提交")).toBe(true);
  expect(coordinatedMessage("请 @公司Codex 和 @Git小管理 依次检查")).toBe(true);
});
it("keeps the local commit distinct from push and individual public releases",()=>{
  expect(directCollaboration(local,bots)).toMatchObject({commit:true,push:false,paths:["src/a.ts","src/b.ts"],releases:[]});
  expect(directCollaboration(release,bots,"2")).toMatchObject({push:true,releases:[{product:"studio",promote:true},{product:"android",promote:false}]});
  expect(directCollaboration(release,bots,"1")).toBeUndefined();
});
it("does not treat examples, questions, ambiguous names or negations as grants",()=>{
  for (const text of ["例如 "+local,"> "+local,local+"？",local+"，不要推送",local.replace("提交","不提交"),release+"，暂不发布",release.replace("公开发布","发布"),local.replace("src/a.ts","src/*")])
    expect(directCollaboration(text,bots)).toBeUndefined();
  expect(directCollaboration(local,[...bots,bots[0]!])).toBeUndefined();
});

it("only starts an unambiguous read-only sequence with distinct owners",()=>{
  const text="@公司Codex 先排查启动问题，然后 @Git小管理 复核诊断结果";
  expect(directCollaboration(text,bots)).toMatchObject({jobs:[{write:false,botId:"0"},{write:false,botId:"1"}],commit:false,push:false,releases:[]});
  for (const message of [text+"吗",text+"并修改代码",text.replace("然后",""),text.replace("Git小管理","公司Codex")])
    expect(directCollaboration(message,bots)).toBeUndefined();
});
