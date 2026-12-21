import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultScript } from "@amo-studio/testkit";
import type { Task, Session, TaskResult, Topic, ReleaseProgress } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";
import { createBot, project, firstSession, snapshot } from "../support/bot-lead-local.js";

test("已有主控验收后 Git 持卡机器人仅在无远端的测试仓库提交一次",async()=>{
  const studio=await launchStudio({mockScript:req=>{
    if(req.afterToolOutput && req.lastTool?.name.includes("release_step"))return {kind:"text",text:"已核对提交结果"};
    const operation=/operation 填 ([a-f0-9-]{36})/.exec(req.lastUserText)?.[1];
    if(operation && !req.afterToolOutput)return defaultScript({...req,lastUserText:"[[mcp: release_step "+JSON.stringify({operation})+"]]"});
    return defaultScript(req);
  }});
  const {page,app}=studio;
  try {
    const ws=await project(studio,"LocalOnly");
    const git=(...args:string[])=>execFileSync("git",args,{cwd:ws.path,windowsHide:true,encoding:"utf8",stdio:"pipe"}).trim();
    expect(git("remote")).toBe("");
    git("config","user.name","Fixture");git("config","user.email","fixture@example.invalid");
    git("config","commit.gpgsign","false");
    const topic=await studio.api<Topic>("POST","/api/topics",{title:"本地提交验证",workspaceIds:[ws.id]});
    const fix=await createBot(studio,ws,"修复员"), push=await createBot(studio,ws,"提交员"), pub=await createBot(studio,ws,"发布员");
    const {task:lead,session:manager}=await studio.api<{task:Task;session:Session}>("POST","/api/tasks",{
      title:"只读验收",workspaceId:ws.id,topicId:topic.id,lead:true,leadMode:"local",leadWorktree:false,firstSession:{profileId:"codex-mock",text:"等待验收"}
    });
    const idle=async(id:string)=>{
      await expect.poll(async()=>(await studio.api<{type:string;state:string}[]>("GET","/api/sessions/"+id+"/items")).some(i=>i.type==="turn" && i.state==="completed"),{timeout:15000}).toBe(true);
      await expect.poll(async()=>(await snapshot(studio)).sessions.find(s=>s.id===id)?.status,{timeout:15000}).toBe("idle");
    };
    await idle(manager.id);
    const endpoint="/api/sessions/"+manager.id+"/release-plan";
    const input={operation:crypto.randomUUID(),request:"修复测试文件",managerId:lead.id,members:{fix:fix.id,git:push.id,publish:pub.id},paths:["sample.txt"],commit:true,push:false,releases:[],notes:""};
    const preview=await studio.api<ReleaseProgress>("POST",endpoint,{action:"preview",input});
    const start=await studio.api<ReleaseProgress>("POST",endpoint,{action:"confirm",input,preview:preview.preview});
    expect(start.error).toBeUndefined();
    const [a,b]=start.stages;
    expect(start.stages).toHaveLength(2);
    expect(git("rev-list","--count","HEAD")).toBe("1");
    const s=await firstSession(studio,a!.taskId,15000);
    await idle(s.id);
    writeFileSync(join(ws.path,"sample.txt"),"verified\n");
    const result=await studio.api<TaskResult>("POST","/api/tasks/"+a!.taskId+"/workflow/submit",{
      sessionId:s.id,summary:"已修复",verification:"本地验证通过",acceptanceChecks:[{criterion:"文件正确",status:"verified",detail:"验证通过"}]
    });
    await idle(manager.id);
    await studio.api("POST","/api/tasks/"+lead.id+"/workflow/review",{sessionId:manager.id,resultId:result.id,accept:true,review:"通过"});
    const next=await firstSession(studio,b!.taskId,15000);
    await idle(next.id);
    const status=await studio.api<ReleaseProgress>("POST",endpoint,{action:"status"});
    expect(status.error).toBeUndefined();
    expect(status.sha).toBe(git("rev-parse","HEAD"));
    expect(status.pushed).toBeUndefined();
    expect(git("rev-list","--count","HEAD")).toBe("2");
    await page.getByTestId("scope-topic-"+topic.title).click();
    await page.getByTestId("task-card").filter({hasText:lead.title}).click();
    await page.locator(".release-entry").click();
    await expect(page.locator(".release-plan")).toContainText("提交员");
    await page.locator(".release-plan summary").filter({hasText:"本人确认的授权范围"}).click();
    await screenshot(app,"studio","release-local-commit",page);
  } finally { await studio.close(); }
});
