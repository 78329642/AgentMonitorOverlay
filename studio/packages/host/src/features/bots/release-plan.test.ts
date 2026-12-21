import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { ModelProfile, ReleaseRequest } from "@amo-studio/protocol";
import { removeTempDir } from "@amo-studio/testkit";
import { CodexRuntime } from "../../runtime/codex/codex-runtime.js";
import { FakeServers } from "../../runtime/codex/fake-servers.test-support.js";
import { HostService } from "../../service.js";
import { Store } from "../../store/store.js";
import { ReleasePlans, releaseRequest } from "./release-plan.js";
import * as ops from "./release-operations.js";

const dispose:(()=>Promise<void>)[]=[];
afterEach(async()=>{for(const close of dispose.splice(0))await close();vi.restoreAllMocks();});
const input:ReleaseRequest={operation:randomUUID(),request:"修复验证后发布",members:{fix:"a",git:"b",publish:"c"},paths:["src/main.ts"],commit:true,push:true,notes:"修复启动问题",
  releases:[{product:"android",version:"1.2.3",publish:true,promote:true},{product:"studio",version:"2.3.4",publish:true,promote:true}]};
it("keeps the independent grants, file scope and product order",()=>{
  expect(releaseRequest(input).releases[0]?.product).toBe("studio");
  for(const change of [{commit:false},{push:false},{members:{...input.members,git:"a"}},{paths:["../outside"]},{paths:["src/*"]},{notes:""},{releases:[{...input.releases[0],publish:false}]}])
    expect(()=>releaseRequest({...input,...change})).toThrow();
});
async function setup() {
  const root=mkdtempSync(join(tmpdir(),"amo-release-test-")), store=new Store(join(root,"studio.db"));
  const profiles:ModelProfile[]=[{id:"work-mock",label:"Mock",runtime:"codex",provider:null,model:null}];
  const servers=new FakeServers(profiles);
  let changed=false;
  vi.spyOn(ops,"releaseCheckout").mockImplementation(cwd=>({cwd,repository:"owner/fixture",base:"a".repeat(40),branch:"main"}));
  vi.spyOn(ops,"snapshot").mockImplementation(()=>changed?"verified-files":"");
  const git=vi.spyOn(ops,"executeGit").mockImplementation(async(run,guard,save)=>{guard();run.sha=run.pushed="b".repeat(40);save();});
  const release=vi.spyOn(ops,"executeRelease").mockImplementation(async(run,guard,save)=>{
    for (const r of run.request.releases) {
      guard();
      if (run.proofs[r.product]) continue;
      run.proofs[r.product]={status:"published",url:"https://example.invalid/"+r.product,assets:[]};
      save();
    }
  });
  const host=new HostService(store,new CodexRuntime({store,servers,profiles}),profiles,{commonDir:join(root,"common")});
  dispose.push(async()=>{host.duty.stop();await servers.close();store.close();await removeTempDir(root);});
  const project=host.projects.addWorkspace({path:root,name:"Demo"});
  const bot=(name:string)=>host.bots.save({name,profileId:"work-mock",purpose:"测试",workspaceId:project.id,enabled:true,memory:""}).id;
  const members={fix:bot("修复员"),git:bot("提交员"),publish:bot("发版员")};
  const {session,task}=await host.tasks.createTask({workspaceId:project.id,title:"原发版任务",executorBotId:members.publish,firstSession:{profileId:"work-mock",text:"准备发版"}});
  const source=session!.id;
  const idle=async(taskId:string)=>{
    await vi.waitFor(()=>expect(store.listSessions({taskId})[0]?.status).toBe("idle"),{timeout:6000});
    return store.listSessions({taskId})[0]!.id;
  };
  await idle(task.id);
  const request={...input,members};
  const plan=host.releasePlans, cmd=(action:string,more={})=>plan.command(source,{action,operation:input.operation,...more});
  return {host,plan,source,cmd,store,task,idle,request,git,release,change:()=>{changed=true;}};
}
async function fixture() {
  const {host,plan,source,cmd,store,task,idle,request,git,release,change}=await setup();
  const {preview}=(await cmd("preview",{input:request}))!;
  const confirm=()=>cmd("confirm",{input:request,preview});
  const progress=(await confirm())!;
  expect(progress.error).toBeUndefined();
  const [fix,push,publish]=progress.stages.map(s=>s.taskId) as [string,string,string];
  expect(publish).toBe(task.id);
  const manager=await idle(progress.managerId!);
  await host.taskPlans.startReady();
  const fixSession=await idle(fix);
  const deliver=(s:string)=>host.orchestration.submit(s,"完成","已验证",{acceptanceChecks:[{criterion:"验收",status:"verified",detail:"通过"}]});
  const accept=async(s:string)=>{
    const result=deliver(s);
    host.orchestration.review(manager,result.id,true,"证据符合");
    await host.taskPlans.startReady();
    return result;
  };
  change();
  return {host,plan,store,cmd,confirm,progress,fixSession,source,accept,idle,push,git,release,deliver,manager};
}
it("preserves the original release session and resumes it once after two accepted results",async()=>{
  const {host,plan,cmd,confirm,progress,fixSession,source,accept,idle,push,git,release,deliver,store}=await fixture();
  expect((await confirm())?.stages.map(s=>s.taskId)).toEqual(progress.stages.map(s=>s.taskId));
  expect(store.listSessions({taskId:push})).toHaveLength(0);
  await expect(plan.step(source,input.operation)).rejects.toThrow();
  await accept(fixSession);
  const session=await idle(push);
  expect(()=>deliver(session)).toThrow(/release_step/);
  await plan.step(session,input.operation);
  expect(git).toHaveBeenCalledTimes(1);
  await accept(session);
  await vi.waitFor(()=>expect(store.findItems(source,"user",{},{}).filter(i=>i.id.startsWith("i-release-"))).toHaveLength(1));
  await cmd("retry");
  expect(store.findItems(source,"user",{},{}).filter(i=>i.id.startsWith("i-release-"))).toHaveLength(1);
  const recovered=new ReleasePlans(host);
  await recovered.step(source,input.operation);
  expect(release).toHaveBeenCalledTimes(1);
  await idle(progress.stages[2]!.taskId);
  await accept(source);
  expect((await cmd("status"))?.stages.map(s=>s.status)).toEqual(["已验收","已验收","已验收"]);
},30000);
it("stops a queued Git card after a member loses permission",async()=>{
  const {host,plan,progress,fixSession,accept,push,store}=await fixture();
  const result=await accept(fixSession);
  expect(result.state).toBe("submitted");
  const bot=host.bots.bot(progress.request.members.git);
  await host.bots.patch(bot.id,{enabled:false});
  expect(plan.canStart(push)).toBe(false);
  const target=store.listSessions({taskId:push})[0];
  if (target) await expect(plan.step(target.id,input.operation)).rejects.toThrow(/停用|权限/);
},30000);
it("restores just Android after a partial result and blocks competing launches",async()=>{
  const {plan,cmd,source,accept,fixSession,push,idle,release,store}=await fixture();
  await accept(fixSession);
  const git=await idle(push);
  await plan.step(git,input.operation);
  await accept(git);
  await vi.waitFor(()=>expect(store.findItems(source,"user",{},{}).some(i=>i.id.startsWith("i-release-"))).toBe(true));
  release.mockImplementationOnce(async(run,guard,save)=>{
    guard();
    run.proofs.studio={status:"published",assets:[],releaseId:501};
    save();
    throw Error("Android 超时");
  });
  await expect(plan.step(source,input.operation)).rejects.toThrow(/超时/);
  const retry=plan.step(source,input.operation);
  await expect(plan.step(source,input.operation)).rejects.toThrow(/已有操作/);
  const result=await retry;
  expect(result.publications.studio?.releaseId).toBe(501);
  expect(result.publications.android?.status).toBe("published");
  expect((await cmd("status"))?.error).toBeUndefined();
  await plan.step(source,input.operation);
  expect(release).toHaveBeenCalledTimes(2);
},30000);
it("ignores a late receipt after a person cancels during a Git operation",async()=>{
  const {plan,cmd,accept,fixSession,push,idle,git}=await fixture();
  await accept(fixSession);
  const session=await idle(push);
  git.mockImplementationOnce(async(run,guard,save)=>{
    guard();
    await cmd("stop");
    run.pushed="c".repeat(40);
    save();
  });
  await expect(plan.step(session,input.operation)).rejects.toThrow(/停止/);
  expect((await cmd("status"))?.pushed).toBeUndefined();
},30000);
it("rejects a revoked grant and never treats a returned delivery as accepted",async()=>{
  const {plan,cmd,source,host,deliver,fixSession,manager,push,git,release}=await fixture();
  host.orchestration.review(manager,deliver(fixSession).id,false,"请重新验证");
  expect(plan.canStart(push)).toBe(false);
  await cmd("stop");
  await expect(plan.step(source,input.operation)).rejects.toThrow(/停止/);
  expect(git).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
},30000);

it("dispatches the original request once and never adds Git or release authority",async()=>{
  const {plan,source,store,request,git,release}=await setup();
  const propose=()=>plan.propose(source,{fix:"修复员",git:"提交员",push:true,paths:request.paths,notes:request.notes,releases:request.releases});
  const add=(text:string,fromPerson=true)=>store.appendItem({id:randomUUID(),sessionId:source,type:"user",text,fromPerson,createdAt:new Date().toISOString()});
  add("转述发布要求",false);
  await expect(propose()).rejects.toThrow(/本人/);
  const count=store.listTasks().length;
  for (const text of ["先修复，提交推送后继续发版","例如 @修复员 修复，然后 @提交员 提交并推送","@修复员 先修复，@提交员 提交不要推送，@发版员 发布","@修复员 先修复，@提交员 提交并推送，@发版员 只发测试版"]) {
    add(text);
    await expect(propose()).rejects.toThrow();
  }
  const commit={fix:"修复员",git:"提交员",paths:request.paths};
  add("@修复员 先分析如何修复，然后 @提交员 复核提交记录");
  await expect(plan.propose(source,commit)).rejects.toThrow();
  add("@修复员 修复 src/main.ts，然后 @提交员 提交");
  await expect(plan.propose(source,{...commit,push:true})).rejects.toThrow();
  await expect(plan.propose(source,{...commit,paths:[...request.paths,"other.ts"]})).rejects.toThrow();
  expect(store.listTasks()).toHaveLength(count);
  add("@修复员 修复 src/main.ts，然后 @提交员 提交并推送，@发版员 公开发布 Studio 2.3.4 正式版、Android 1.2.3 正式版，发布说明：修复启动问题");
  const receipt=await propose();
  expect(receipt.status).toBe("已派卡");
  expect(await propose()).toEqual(receipt);
  const result=await plan.command(source,{action:"status"});
  expect(result?.stages.map(s=>s.role)).toEqual(["fix","git","publish"]);
  expect(result?.request.members).toEqual(request.members);
  expect(git).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
},30000);

it("continues a settled chat but leaves a delivered task closed",async()=>{
  const {plan,store,task,source,request}=await setup();
  const text="@修复员 先检查文件，然后 @提交员 复核结果";
  const cmd=()=>plan.command(source,{action:"chat",operation:randomUUID(),text,members:{fix:"",git:"",publish:"",job0:request.members.fix,job1:request.members.git}});
  store.updateTask(task.id,{column:"done"});
  await expect(cmd()).rejects.toThrow(/任务状态/);
  store.updateTask(task.id,{column:"review"});
  expect((await cmd())?.stages).toHaveLength(2);
},30000);

it("drops stale queued work before dispatch and rejects a different recipient or extra write permission",async()=>{
  const {plan,store,source}=await setup();
  const send=(text:string)=>store.appendItem({id:randomUUID(),sessionId:source,type:"user",text,fromPerson:true,createdAt:new Date().toISOString()});
  send("请 @修复员 先分析故障，再 @提交员 评审结果");
  const jobs=[{bot:"修复员",instruction:"分析故障"},{bot:"提交员",instruction:"评审结果"}];
  await expect(plan.propose(source,{jobs:jobs.slice().reverse()})).rejects.toThrow();
  await expect(plan.propose(source,{jobs:[{...jobs[0],write:true,instruction:"修改文件"},jobs[1]]})).rejects.toThrow();
  store.updateSession(source,{status:"running"});
  const count=store.listTasks().length;
  const pending=await plan.propose(source,{jobs});
  expect(pending.taskIds).toEqual([]);
  send("取消协作");
  store.updateSession(source,{status:"idle"});
  plan.observe();
  await vi.waitFor(async()=>expect((await plan.command(source,{action:"status"}))?.stopped).toBe(true));
  expect(store.listTasks()).toHaveLength(count);
},30000);

it("dispatches a named repair and review once when the arranging turn ends",async()=>{
  const {plan,source,store}=await setup();
  const send=(text:string)=>store.appendItem({id:randomUUID(),sessionId:source,type:"user",text,fromPerson:true,createdAt:new Date().toISOString()});
  const jobs=[{bot:"修复员",instruction:"修复启动问题",write:true},{bot:"提交员",instruction:"复核结果"}];
  const text="请 @修复员 先排查并修复启动问题，然后 @提交员 复核结果";
  send(text+"，全程只读");
  await expect(plan.propose(source,{jobs})).rejects.toThrow();
  send("如果"+text+"会发生什么");
  await expect(plan.propose(source,{jobs})).rejects.toThrow();
  send(text);
  store.updateSession(source,{status:"running"});
  const receipt=await plan.propose(source,{jobs});
  expect(receipt.taskIds).toEqual([]);
  expect(await plan.propose(source,{jobs})).toEqual(receipt);
  store.updateSession(source,{status:"idle"});
  plan.observe();
  await vi.waitFor(async()=>expect((await plan.command(source,{action:"status"}))?.stages).toHaveLength(2),{timeout:6000});
  expect(await plan.propose(source,{jobs})).toMatchObject({operation:receipt.operation,status:"已派卡"});
},30000);

it("enforces acceptance and limits a general sequence to the requested work",async()=>{
  const {host,plan,source,store,idle,git,release}=await setup();
  store.appendItem({id:randomUUID(),sessionId:source,type:"user",text:"请 @修复员 先诊断再交给 @提交员 复核",fromPerson:true,createdAt:new Date().toISOString()});
  const jobs=[{bot:"修复员",instruction:"诊断"},{bot:"提交员",instruction:"复核"}];
  await expect(plan.propose(source,{jobs,push:true})).rejects.toThrow();
  await plan.propose(source,{jobs});
  const result=(await plan.command(source,{action:"status"}))!;
  expect(result.preview).toBeUndefined();
  const [first,second]=result.stages.map(s=>s.taskId) as [string,string];
  expect(plan.canStart(second)).toBe(false);
  const manager=await idle(result.managerId!);
  await host.taskPlans.startReady();
  const session=await idle(first);
  const submitted=host.orchestration.submit(session,"完成","已验证",{acceptanceChecks:[{criterion:"分析",status:"verified",detail:"通过"}]});
  expect(plan.canStart(second)).toBe(false);
  host.orchestration.review(manager,submitted.id,true,"已核对");
  await host.taskPlans.startReady();
  const next=await idle(second);
  expect(plan.canStart(second)).toBe(true);
  await expect(plan.step(next,result.operation)).rejects.toThrow();
  expect(git).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
},30000);
