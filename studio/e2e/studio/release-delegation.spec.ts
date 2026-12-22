import { test, expect } from "@playwright/test";
import { defaultScript } from "@amo-studio/testkit";
import type { Session, Task, Topic, StudioBot, BotRequest } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";
import { project, snapshot } from "../support/bot-lead-local.js";

test("原对话接力交付，手输和已绑定的指令均不并发分发",async()=>{
  const studio=await launchStudio({mockScript:req=>{
    if (req.afterToolOutput && req.lastTool?.name.includes("bot_collaborate")) return {kind:"text",text:"已安排接力。"};
    if (req.lastUserText.includes("先排查启动问题") && !req.lastUserText.includes("原任务 ")) {
      const plan={jobs:[{bot:"公司Codex",instruction:"排查启动问题"},{bot:"Git小管理",instruction:"复核诊断结果"}]};
      return defaultScript({...req,lastUserText:`[[mcp: bot_collaborate ${JSON.stringify(plan)}]]`});
    }
    return defaultScript(req);
  }});
  const {page,app}=studio;
  try {
    const ws=await project(studio,"ReleaseDemo");
    const topic=await studio.api<Topic>("POST","/api/topics",{title:"发布验证",workspaceIds:[ws.id]});
    const bots:StudioBot[]=[];
    for (const name of ["公司Codex","Git小管理","发版机器人"]) bots.push(await studio.api<StudioBot>("POST","/api/bots",{
      name,purpose:name+"协作测试",memory:"",profileId:"codex-mock",workspaceId:ws.id,enabled:true
    }));
    const {task,session}=await studio.api<{task:Task;session:Session}>("POST","/api/tasks",{
      title:"恢复发布",workspaceId:ws.id,topicId:topic.id,executorBotId:bots[2]!.id,firstSession:{profileId:"codex-mock",text:"核对发布状态"}
    });
    await expect.poll(async()=>(await snapshot(studio)).sessions.find(s=>s.id===session.id)?.status,{timeout:15000}).toBe("idle");
    await page.getByTestId("scope-topic-"+topic.title).click();
    await page.getByTestId("task-card").filter({hasText:task.title}).click();
    const input=page.getByRole("textbox",{name:"输入消息"});
    await expect(page.getByRole("button",{name:"安排协作",exact:true})).toHaveCount(0);
    await input.fill("请安排 @公司Codex 先排查启动问题，然后 @Git小管理 复核诊断结果");
    await expect(page.getByText(/发送后自动安排接力/)).toBeVisible();
    await input.press("Enter");
    const card=page.getByRole("region",{name:"协作进度"});
    await expect(page.getByText("已安排接力。",{exact:true})).toBeVisible({timeout:20000});
    await expect(page.getByRole("button",{name:/bot_collaborate.*失败/})).toHaveCount(0);
    await expect(card.getByText("确认协作")).toHaveCount(0);
    await expect(card.getByText("查看主控")).toBeVisible({timeout:15000});
    await expect(card).toContainText("等待上一步验收");
    await expect(card.locator(".collaboration-step")).toHaveCount(2);
    await expect(card.locator("[aria-current=step]")).toContainText("公司Codex");
    await expect(card.locator(".collaboration-count")).toHaveText("已验收 0/2");
    await expect(card.locator(".collaboration-step").last()).toHaveAttribute("data-tone","waiting");
    await screenshot(app,"studio","chat-collaboration-progress",page);
    await card.getByText("停止后续工作").click();
    await expect(card).toContainText("已停止后续工作");
    await expect(card).toHaveAttribute("data-tone","stopped");
    await screenshot(app,"studio","chat-collaboration-stopped",page);
    await input.fill("@公司Codex @Git小管理 你们各自负责什么");
    await expect(page.getByText(/尚未收到请求/)).toBeVisible();
    await page.getByRole("button",{name:"选择收件人 · 公司Codex"}).click();
    await page.getByRole("button",{name:"选择收件人 · Git小管理"}).click();
    await expect(input.locator(".bot-mention-chip")).toHaveCount(2);
    await input.fill("@公司Codex 修复 sample.txt 并验证，然后 @Git小管理 提交");
    await expect(page.getByText(/发送后按顺序派卡/)).toBeVisible();
    await input.press("Enter");
    await expect(card).toContainText("仅本地提交",{timeout:15000});
    await expect(card).toContainText("等待修复验收");
    await expect(card.getByText("确认协作",{exact:true})).toHaveCount(0);
    expect(await studio.api<BotRequest[]>("GET","/api/bot-requests")).toHaveLength(0);
    await screenshot(app,"studio","chat-collaboration-direct",page);
    await input.fill("停止协作");
    await input.press("Enter");
    await expect(card).toContainText("已停止后续工作");
    await input.fill("@公司Codex 先排查启动问题，然后 @Git小管理 复核诊断结果");
    await expect(page.getByText(/发送后按顺序派卡 · 全部只读/)).toBeVisible();
    await input.press("Enter");
    await expect(card).toContainText("等待上一步验收",{timeout:15000});
    await expect(card.getByText("确认协作",{exact:true})).toHaveCount(0);
    await card.getByText("停止后续工作").click();
    await expect(card).toContainText("已停止后续工作");
  } finally {await studio.close();}
});

test("新任务与机器人新聊天的第一条接力指令只发到原会话",async()=>{
  const studio=await launchStudio({mockScript:req=>{
    if (req.afterToolOutput) return {kind:"text",text:"已核对分工。"};
    if (!req.lastUserText.includes("先分析再复核")) return defaultScript(req);
    const jobs=[{bot:"排查员",instruction:"分析启动问题"},{bot:"复核员",instruction:"复核原因"}];
    return defaultScript({...req,lastUserText:`[[mcp: bot_collaborate ${JSON.stringify({jobs})}]]`});
  }});
  const {page}=studio;
  try {
    const ws=await project(studio,"ChatFirst");
    for (const name of ["排查员","复核员","协调员"]) await studio.api("POST","/api/bots",{
      name,purpose:"测试对话接力",memory:"",profileId:"codex-mock",workspaceId:ws.id,enabled:true
    });
    const text="@排查员 @复核员 先分析再复核，按顺序处理启动问题";
    const card=page.getByRole("region",{name:"协作进度"});
    await page.getByTestId("scope-ws-"+ws.name).click();
    await page.getByRole("button",{name:"+ 新任务"}).click();
    await page.getByLabel("第一句话").fill(text);
    await expect(page.getByText(/发送后自动安排接力/)).toBeVisible();
    await page.getByTestId("draft-start").click();
    await expect(card).toContainText("等待上一步验收",{timeout:15000});
    await expect(card.getByText("确认协作")).toHaveCount(0);
    await card.getByText("停止后续工作",{exact:true}).click();
    await expect(card).toHaveAttribute("data-tone","stopped");
    await page.getByTestId("bots-nav").getByRole("button",{name:"协调员",exact:true}).click();
    await page.getByTestId("bot-tab-chats").click();
    await page.getByRole("button",{name:"新建聊天",exact:true}).click();
    const chat=page.getByRole("textbox",{name:"聊天消息",exact:true});
    await chat.fill(text);
    await chat.press("Enter");
    await expect(card).toContainText("等待上一步验收",{timeout:15000});
    await expect(card.getByText("确认协作")).toHaveCount(0);
    await expect(card.locator(".collaboration-step")).toHaveCount(2);
    await page.getByRole("textbox",{name:"输入消息"}).fill("取消协作");
    await page.getByRole("textbox",{name:"输入消息"}).press("Enter");
    await expect(card).toHaveAttribute("data-tone","stopped");
    expect((await studio.api<BotRequest[]>("GET","/api/bot-requests")).some(r=>r.botName!=="协调员")).toBe(false);
  } finally { await studio.close(); }
});
