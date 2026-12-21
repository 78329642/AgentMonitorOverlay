import { expect, it } from "vitest";
import type { ReleaseProgress } from "@amo-studio/protocol";
import { collaborationStatus, stepState } from "./collaborationStatus.js";

function row(...statuses:string[]):ReleaseProgress {
  return {
    operation:"op",original:"task",source:"chat",authorizedAt:"",branch:"",base:"",repository:"",publications:[],
    request:{operation:"op",request:"排查后复核",members:{fix:"",git:"",publish:"",job0:"a",job1:"b"},commit:false,push:false,paths:[],notes:"",releases:[],
      jobs:[{botId:"a",instruction:"排查",write:false},{botId:"b",instruction:"复核",write:false}]},
    stages:statuses.map((status,i)=>({status,taskId:String(i),role:`job${i}` as const}))
  };
}

it("shows the active step and keeps upstream acceptance separate from running",()=>{
  expect(collaborationStatus({...row(),queued:true})).toMatchObject({label:"本轮结束后自动派卡",tone:"queued",current:-1,canRetry:false});
  const first=collaborationStatus(row("正在执行","等待上一步验收。"));
  expect(first).toMatchObject({current:0,count:0,tone:"running",label:"正在执行",canRetry:false});
  expect(first.steps[1]).toMatchObject({tone:"waiting",label:"等待上一步验收"});
  expect(collaborationStatus(row("待主控验收","等待上一步验收。"))).toMatchObject({current:0,count:0,tone:"review"});
  expect(collaborationStatus(row("已验收","正在执行"))).toMatchObject({current:1,count:1,tone:"running"});
  expect(collaborationStatus(row("已验收","已验收"))).toMatchObject({current:-1,count:2,tone:"done",complete:true});
});

it("keeps delays, returns, errors and stopping distinct",()=>{
  for (const label of ["等待答复","等待批准","等待审阅","已提交，待交付"]) expect(stepState(label)).toEqual({tone:"review",label});
  expect(stepState("等待继续").label).toBe("本轮结束，未交付");
  for (const label of ["已退回","执行出错","运行中断","已归档"]) expect(stepState(label)).toEqual({tone:"blocked",label});
  expect(collaborationStatus(row("权限已变化。","等待上一步验收。"))).toMatchObject({label:"协作受阻",tone:"blocked",error:"权限已变化。"});
  expect(collaborationStatus({...row(),error:"请核对回执"})).toMatchObject({tone:"blocked",canRetry:true,current:-1});
  expect(collaborationStatus({...row("已验收","待启动"),stopped:true})).toMatchObject({tone:"stopped",count:1,current:-1,canRetry:false});
});
