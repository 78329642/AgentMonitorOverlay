// Run after build-ui.mjs. Simulate a lost write response without modifying the native bridge or a real PC.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const browser=await chromium.launch({channel:"msedge",headless:true});
try{
  const page=await browser.newPage({viewport:{width:390,height:840}});
  page.setDefaultTimeout(8000);
  page.on("pageerror",error=>console.error(error));
  await page.route("https://studio.invalid/**",route=>route.fulfill({contentType:"text/html",body:'<html lang="zh"><div id="root"></div></html>'}));
  await page.goto("https://studio.invalid/");
  await page.evaluate(()=>{
    let target={peer:"pc2",task:"task",session:"second",item:"old-request"};
    const time=new Date().toISOString(), peers=["pc1","pc2"].map(id=>({id,name:"同名电脑",address:"192.168.1.2:47862"}));
    const sessions=["first","second"].map(id=>({id,title:"任务",name:id,taskId:"task",status:"idle",updatedAt:time,kind:"main"}));
    const data={edition:2,name:"同名电脑",project:"项目",model:"模型",scope:"scope",rights:["send","approve","create"],sessions};
    window.testState={writes:[],checks:[],draft:null};
    const log=window.testState;
    window.jump=next=>{target=next;window.dispatchEvent(new Event("studio-focus"));};
    window.beginFocus=()=>{
      log.queue=[];
      data.rights.push("reviewWork");
      data.directory={personal:true,botsEnabled:false,bots:[],groups:[],tasks:[
        {id:"deliver",title:"交付",column:"doing",workspaceId:"w",updatedAt:"2025-01-01T00:00:00Z",reviewId:"result"}]};
      sessions[0].requests=[{id:"allow",type:"approval"}];
      sessions[1].requests=[{id:"ask",type:"question"}];
      window.jump({page:"focus"});
      window.dispatchEvent(new Event("studio-events"));
    };
    window.StudioDirect={
      invitation:()=>"",version:()=>"{}",theme:()=>{},
      focusTarget:()=>{const t=target;target=null;return JSON.stringify(t);},
      request:(key,json)=>{
        const {op,id,action,key:path,data:value}=JSON.parse(json);
        const reply=(result,error="")=>queueMicrotask(()=>window.directResponse(key,result,error));
        if(op==="focus")return reply({items:[],settings:{}});
        if(op==="state")return reply({name:"手机",peers});
        if(op==="read"&&path==="prefs")return reply({data:{last:{peer:"pc1",task:"task",session:"first"}}});
        if(op==="save"&&path.includes("/draft/"))log.draft=value;
        if(op!=="command")return reply({});
        if(action.op==="list")return reply(log.queue&&id==="pc2"?{...data,sessions:[],directory:undefined}:data);
        if(log.queue){
          const s=sessions.find(s=>s.id===action.sessionId);
          if(action.op==="history"){
            const pending=(s.requests||[]).map(m=>({...m,pending:true,time,text:"单独确认",seq:181,questions:m.type==="question"?[{id:"q",question:"回答什么？",options:[]}]:undefined}));
            const messages=Array.from({length:180},(_,i)=>({id:"row-"+i,seq:i+1,type:"user",text:"记录 "+i,time}));
            return reply({...data,messages:[...messages,...pending],outstanding:pending});
          }
          if(action.op==="approve"||action.op==="answer"){
            log.queue.push([action.op,action.itemId,action.answers?.[0]?.other||action.decision]);
            s.requests=[];return reply(data);
          }
          if(action.op==="desk"&&action.command.type==="workflow")return reply({...data,workflow:{decisions:[],results:[{id:"result",state:"submitted",reviewable:true,summary:"提交测试",verification:"验证测试"}]}});
          if(action.op==="desk"&&action.command.type==="reviewDelivery"){
            log.queue.push([action.command.type,action.command.id,action.command.text]);
            delete data.directory.tasks[0].reviewId;return reply(data);
          }
        }
        if(action.op==="history")return reply({...data,messages:[{id:"recent",seq:90,type:"agent",text:id+"-"+action.sessionId,time}],
          outstanding:action.focusItem?[{id:action.focusItem,seq:1,type:"approval",text:"旧页审批",pending:true,time}]:[]});
        if(action.op==="send"||action.op==="create"){
          log.writes.push(action.requestId);
          return reply(null,"连接中断");
        }
        if(action.op==="receipt"){
          log.checks.push(action.checkId);
          return reply({...data,confirmed:log.writes.includes(action.checkId)});
        }
        reply(null,"Unexpected operation");
      }
    };
  });
  await page.addScriptTag({path:fileURLToPath(new URL("../../release/direct/assets/main.js",import.meta.url))});
  await page.getByText("旧页审批",{exact:true}).waitFor();
  await page.evaluate(()=>window.jump({peer:"pc1",task:"task",session:"first",item:""}));
  await page.getByText("pc1-first",{exact:true}).waitFor();
  await page.locator("textarea").fill("只提交一次");
  await page.getByRole("button",{name:"发送",exact:true}).click();
  await page.getByText("电脑已确认收到上次消息").waitFor();
  const {writes,checks,draft}=await page.evaluate(()=>window.testState);
  assert.equal(writes.length,1);
  assert.deepEqual(checks,writes);
  assert.equal(draft,null);
  assert.equal(await page.locator("textarea").inputValue(),"");
  await page.getByRole("button",{name:"返回",exact:true}).click();
  await page.getByRole("button",{name:"返回",exact:true}).click();
  await page.getByRole("button",{name:"新建任务",exact:true}).click();
  await page.getByPlaceholder("描述要做的任务").fill("新建一次");
  await page.getByRole("button",{name:"发送",exact:true}).click();
  await page.getByPlaceholder("描述要做的任务").waitFor({state:"hidden"});
  const final=await page.evaluate(()=>window.testState);
  assert.equal(final.writes.length,2);
  assert.deepEqual(final.checks,final.writes);
  console.log("PASS cold/warm notification routing, old pending item, lost send and create responses, receipts");
  const button=name=>page.getByRole("button",{name,exact:true});
  const confirmations=[];
  page.on("dialog",async dialog=>{confirmations.push(dialog.message());await dialog.accept();});
  await page.evaluate(()=>window.beginFocus());
  await button("连续处理 3 项").click();
  await button("允许执行").waitFor();
  assert.equal(await page.locator(".rw-entry").count(),90);
  await button("查看更早消息").click();
  await page.getByText("记录 31",{exact:true}).waitFor();
  await button("查看后续消息").click();
  await button("允许执行").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.testState.queue),[]);
  await button("允许执行").click();
  await page.getByPlaceholder("输入回答").fill("继续");
  await button("提交回答").click();
  await page.getByPlaceholder("验收结论或退回原因").fill("符合预期");
  await button("确认验收").click();
  await page.getByText("本次队列已结束，请查看最新待处理").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.testState.queue),[["approve","allow","accept"],["answer","ask","继续"],["reviewDelivery","result","符合预期"]]);
  assert.equal(confirmations.length,2);
  console.log("PASS Focus queue, confirmation, reply, delivery and bounded history paging");
}finally{await browser.close();}
