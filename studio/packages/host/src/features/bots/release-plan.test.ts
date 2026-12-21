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
async function fixture() {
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
  changed=true;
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
