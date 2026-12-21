import { test, expect } from "@playwright/test";
import type { Session, Task, Topic, StudioBot, BotRequest } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";
import { project, snapshot } from "../support/bot-lead-local.js";

test("发布协作先选收件人，再确认原卡分工，未授权时只派修复",async()=>{
  const studio=await launchStudio();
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
    await input.fill("@公司Codex @Git小管理 修复并提交推送，然后继续发版");
    await expect(page.getByText(/尚未收到请求/)).toBeVisible();
    await screenshot(app,"studio","release-recipients",page);
    await page.getByRole("button",{name:"选择收件人 · 公司Codex"}).click();
    await expect(input.locator(".bot-mention-chip")).toHaveCount(1);
    await page.getByRole("button",{name:"选择收件人 · Git小管理"}).click();
    await expect(input.locator(".bot-mention-chip")).toHaveCount(2);
    await page.getByRole("button",{name:"安排协作",exact:true}).click();
    const modal=page.locator(".release-plan");
    await modal.getByLabel("允许修复和提交的已跟踪文件").fill("sample.txt");
    await modal.getByText("预览协作").click();
    await expect(modal).toContainText("确认范围",{timeout:10000});
    await screenshot(app,"studio","release-preview",page);
    expect(await studio.api<BotRequest[]>("GET","/api/bot-requests")).toHaveLength(0);
    await modal.getByText("本人确认并安排").click();
    await expect(modal).toContainText("打开只读主控",{timeout:15000});
    await expect(modal.locator("article")).toHaveCount(1);
    await screenshot(app,"studio","release-progress",page);
    await modal.getByText("停止后续工作").click();
    await expect(modal).toContainText("已停止启动后续工作");
  } finally {await studio.close();}
});
