import { z } from "zod";
import { resolve } from "node:path";
import { acceptsBotMessages, botCanSeeProject, type ReleaseRole, type ReleaseProgress, type ReleaseRequest, type TaskResult, type HostEvent } from "@amo-studio/protocol";
import type { FeatureHost } from "../../core/feature.js";
import { HostError } from "../../core/shared.js";
import { planeManagedScope, planeSelfTestOwner } from "../../store/plane-bot.js";
import { taskExecutionPermission, taskExecutionNetworkAccess } from "../../store/task-execution-permission.js";
import { botsEnabled } from "./data.js";
import { assignmentFingerprint as hash } from "./assignment.js";
import { releaseCheckout, executeGit, executeRelease, snapshot, type OperationState } from "./release-operations.js";

const key = "bots.release-plans";
const fail = (message:string) => new HostError("conflict", message);
const reason = (error:unknown) => error instanceof Error ? error.message : "请核对原任务和执行记录。";
const roles: ReleaseRole[] = ["fix","git","publish"];
const title = { fix:"修复并验证", git:"提交与推送", publish:"发布与回读" };
const id = z.string().min(1).max(160);
const schema = z.object({
  operation:z.string().uuid(), request:z.string().trim().min(1).max(4000), managerId:id.optional(),
  members:z.object({fix:id,git:id,publish:id}),
  paths:z.array(z.string().trim().min(1).max(300)).min(1).max(100),
  commit:z.boolean(), push:z.boolean(), notes:z.string().trim().max(4000),
  releases:z.array(z.object({product:z.enum(["studio","android"]),version:z.string().regex(/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/),publish:z.boolean(),promote:z.boolean()})).max(2)
});
export function releaseRequest(raw:unknown):ReleaseRequest {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw fail("请填写任务要求、三位执行人和文件清单，版本请使用 X.Y.Z。");
  const r = parsed.data;
  if (new Set(Object.values(r.members)).size !== 3) throw fail("修复、Git 和发版须分别指定独立执行人。");
  if (r.paths.some(path=>/[:*?\[\]\\\x00-\x1f]/.test(path) || path.split("/").some(p=>!p || p==="." || p===".." || p.toLowerCase()===".git")) || new Set(r.paths).size !== r.paths.length) throw fail("请逐行填写不重复的仓库相对文件路径。");
  if (r.push && !r.commit || r.releases.length && !r.push || r.releases.some(p=>!p.publish) || new Set(r.releases.map(p=>p.product)).size !== r.releases.length) throw fail("提交、推送、公开上传和转正须逐项授权，不能跳过前置操作。");
  if (r.releases.some(p=>p.product==="android" && p.version.split(".").some((n,i)=>Number(n)>(i===0?2099:999)))) throw fail("Android 版本号三段的上限分别为 2099、999、999。");
  if (r.releases.length && !r.notes) throw fail("请填写可公开的发布说明。");
  if (r.request.length+r.paths.join("\n").length>18000) throw fail("要求和文件清单过长，请缩小本次范围。");
  if (r.releases.some(r=>r.version.split(".").some(n=>Number(n)>65535))) throw fail("版本号每段不能超过 65535。");
  r.releases.sort((a,b)=>Number(a.product==="android")-Number(b.product==="android"));
  return r;
}

type Run = OperationState & {
  source:string; original:string; workspaceId:string; topic?:string; managerId?:string; managerSession?:string;
  cards:Partial<Record<ReleaseRole,string>>; members:string; revision:string; authorizedAt:string;
  stopped?:boolean; error?:string; basis?:string; resumed?:string; reused:boolean;
  started?:"git"|"publish"; gitBasis?:string; releasedBasis?:string; retry?:number;
  cardScope?:string;
};
type Host = FeatureHost<"bots"|"tasks"|"topics"|"sessions"|"taskPlans"|"canvases"|"sharedContext"|"orchestration">;
export class ReleasePlans {
  private active = new Set<string>();
  private scheduled = false;
  get keepsHostAlive() { return this.active.size>0 || this.resuming.size>0; }
  private resuming = new Set<string>();
  constructor(private host:Host, private ops = {releaseCheckout, snapshot, executeGit, executeRelease}) {}
  private get store() { return this.host.store; }
  private all(): Run[] { return JSON.parse(this.store.getKv(key)?.value ?? "[]"); }
  private save(run:Run) {
    const rows = this.all(), i = rows.findIndex(r=>r.request.operation === run.request.operation);
    if (i < 0) rows.push(run);
    else {
      if (rows[i]!.stopped) run.stopped = true;
      rows[i] = run;
    }
    this.store.setKv(key, JSON.stringify(rows));
  }
  private memberState(workspaceId:string, request:ReleaseRequest) {
    const w = this.store.getWorkspace(workspaceId);
    if (!w || w.archivedAt || !botsEnabled(this.store)) throw fail("项目或机器人功能不可用。");
    return hash([w.path,w.allowedBotIds,roles.map(k=>{
      const bot = this.host.bots.bot(request.members[k]);
      if (!acceptsBotMessages(bot) || !bot.enabled || !botCanSeeProject(bot,w)) throw fail(title[k]+"的机器人已停用、拒收或无项目权限。");
      return [bot.id,bot.name,bot.profileId,bot.model,bot.permission,bot.preferences,bot.purpose];
    })]);
  }
  private locate(taskId:string) {
    for (const run of this.all().reverse()) {
      const role = roles.find(k=>run.cards[k]===taskId);
      if (role) return {run,role};
    }
  }
  private cardScope(run:Run) {
    return hash(Object.values(run.cards).map(id=>{
      const task=this.store.getTask(id);
      return [id,task?.holderGeneration,task?.modelOverride,taskExecutionPermission(this.store,id),taskExecutionNetworkAccess(this.store,id)];
    }));
  }
  private valid(run:Run) {
    if (run.cardScope && this.cardScope(run)!==run.cardScope) throw fail("持卡记录、模型或执行授权已变化，请重新确认安排。");
    if (run.stopped || this.all().find(r=>r.request.operation===run.request.operation)?.stopped) throw fail("用户已停止后续工作。");
    if (this.memberState(run.workspaceId,run.request)!==run.members) throw fail("项目、成员或权限已变化，请重新核对。");
    const manager = run.managerId && this.store.getTask(run.managerId);
    if (!manager || manager.remote || manager.archivedAt || !manager.lead || manager.workspaceId !== run.workspaceId || manager.topicId !== run.topic ||
      this.host.orchestration.teamSession(manager.id)!==run.managerSession || this.store.getTopic(run.topic!)?.archivedAt) throw fail("主控会话或管理范围已变化。");
    for (const role of roles) {
      const card = run.cards[role];
      if (!card) continue;
      const task = this.store.getTask(card);
      if (!task || task.archivedAt || task.holderSwitch || task.holderBot?.id!==run.request.members[role] ||
          task.workspaceId!==run.workspaceId || task.topicId!==run.topic || task.managerTaskId!==run.managerId) throw fail(title[role]+"卡的持卡人或归属已变化。");
    }
  }
  private upstream(run:Run, role:ReleaseRole) {
    this.valid(run);
    if (role==="fix") return;
    const check = this.host.sharedContext.acceptedPrerequisiteCheck();
    const fix = check(run.cards.git!,run.cards.fix!);
    if (!fix || fix.id!==run.basis || !run.snapshot || fix.acceptanceChecks?.some(c=>c.status!=="verified")) throw fail("等待修复逐项验证并由主控验收。");
    if (!run.request.commit) throw fail("缺少本人提交授权。");
    if (role==="git") return fix.id;
    const pushed = check(run.cards.publish!,run.cards.git!);
    if (!pushed || !pushed.prerequisiteResultIds?.includes(fix.id) || pushed.acceptanceChecks?.some(c=>c.status!=="verified") ||
        run.gitBasis!==fix.id || !run.pushed || run.pushed!==run.sha) throw fail("等待推送回读和主控验收。");
    if (!run.request.releases.length) throw fail("缺少本人公开发布授权。");
    return pushed.id;
  }
  canStart(taskId:string) {
    const found = this.locate(taskId);
    if (!found) return true;
    try { this.upstream(found.run,found.role); return true; } catch { return false; }
  }
  checkWork(taskId:string) {
    const found = this.locate(taskId);
    if (found && !found.run.stopped) this.upstream(found.run,found.role);
    else if (found && found.run.original!==taskId) throw fail("协作已停止。");
  }
  submitting(result:TaskResult) {
    const found = this.locate(result.taskId);
    if (!found) return;
    if (found.run.stopped) {
      if (found.run.original!==result.taskId) throw fail("已取消的协作不能再提交新交付。");
      return;
    }
    const {run,role} = found;
    const basis = this.upstream(run,role);
    if (result.submittedByBotId!==run.request.members[role]) throw fail("交付人已变化。");
    if (result.acceptanceChecks?.some(c=>c.status==="failed")) return;
    if (role==="fix" && run.request.commit) {
      run.snapshot = this.ops.snapshot(run);
      if (!run.snapshot) throw fail("授权文件内没有修复差异，请核对文件清单。");
      run.basis = result.id;
      this.save(run);
    } else if (role!=="fix" && (!basis || !result.prerequisiteResultIds?.includes(basis) ||
      (role==="git" ? run.gitBasis!==basis || !run.sha || run.request.push && !run.pushed : run.releasedBasis!==basis)))
      throw fail("未核实本次前置结果或操作回执，请先调用 release_step。");
  }
  private view(run:Run):ReleaseProgress {
    const {request,source,managerId,repository,branch,base,sha,pushed,stopped,error} = run;
    const stages = roles.flatMap(role=>{
      const taskId = run.cards[role];
      if (!taskId) return [];
      const task = this.store.getTask(taskId);
      const session = this.store.listSessions({taskId}).find(s=>!s.archivedAt && s.kind==="main");
      const result = this.host.orchestration.results(taskId).at(-1);
      let status = task?.archivedAt ? "已归档" : result?.state==="accepted" && task?.column==="done" ? "已验收" :
        result?.state==="submitted" ? "待主控验收" : session?.status==="running" ? "正在执行" :
        result?.state==="returned" ? "已退回" : session ? "等待继续" : "待启动";
      if (status==="等待继续" && role==="git" && run.gitBasis) status=run.pushed?"已回读推送，待交付":"已提交，待交付";
      if (status==="等待继续" && role==="publish" && run.releasedBasis) status="已回读发布，待交付";
      if (run.started===role && session?.status!=="running") status="回执待核对";
      try { this.upstream(run,role); } catch(e) { if(status!=="已验收") status = reason(e); }
      return [{role,taskId,status,sessionId:session?.id,resultId:result?.id,evidence:result?.verification}];
    });
    return {operation:request.operation,source,original:run.original,managerId,request,repository,branch,base,sha,pushed,stopped,error,stages,authorizedAt:run.authorizedAt,
      publications:request.releases.map(({product})=>({product,status:run.proofs[product]?.status ?? "waiting",url:run.proofs[product]?.url}))};
  }
  async command(sessionId:string, raw:Record<string,unknown>):Promise<ReleaseProgress|null> {
    const session = this.store.getSession(sessionId), source = session?.taskId && this.store.getTask(session.taskId);
    if (!source || !session || session.kind!=="main" || session.archivedAt || session.writer!=="workbench" ||
      !this.host.bots.localPeerTask(source.id) || planeManagedScope(this.store,source.id) || planeSelfTestOwner(this.store,source.id))
      throw fail("请在本地工作台的有效主会话中安排协作。");
    const related = this.all().reverse().find(r=>(r.source===sessionId || r.original===source.id || r.managerId===source.id || Object.values(r.cards).includes(source.id)) &&
      (!raw.operation || raw.operation===r.request.operation));
    if (raw.action==="status") return related ? this.view(related) : null;
    if (raw.action==="stop" || raw.action==="retry") {
      if (!related || raw.operation!==related.request.operation) throw fail("请刷新协作记录。");
      if (raw.action==="stop") {
        related.stopped = true;
        related.error = "已停止启动后续工作。已发出的操作请核对实际回执，不会自动回滚。";
        this.save(related);
      } else {
        if (related.stopped) throw fail("授权已撤销。");
        if (!related.cards.fix) return this.arrange(related);
        this.valid(related);
        if (this.active.has(related.repository || related.cwd)) throw fail("操作仍在进行中，请等待实际回执。");
        const failed = related.started;
        related.error=undefined;
        this.save(related);
        await this.host.taskPlans.startReady();
        if (failed && related.cards[failed]) {
          const basis=this.upstream(related,failed);
          const target=this.store.listSessions({taskId:related.cards[failed]}).find(s=>s.kind==="main"&&!s.archivedAt);
          if (!target || target.status==="running") throw fail("请在原执行卡核对会话，空闲后恢复。");
          related.retry=(related.retry??0)+1;
          this.save(related);
          await this.host.sessions.inbox.put(target.id,"恢复前请先核对已有回执。"+this.instruction(related,failed),undefined,
            "i-retry-"+related.request.operation+"-"+basis+"-"+related.retry,{purpose:"work"});
        } else await this.resume(related);
      }
      return this.view(related);
    }
    if (raw.action!=="preview" && raw.action!=="confirm") throw fail("未知的协作操作。");
    const request = releaseRequest(raw.input);
    const prior = this.all().find(r=>r.request.operation===request.operation);
    if (prior) {
      if (prior.source!==sessionId || hash(prior.request)!==hash(request)) throw fail("请求编号已用于其他安排。");
      return this.view(prior);
    }
    if (source.archivedAt || source.remote || source.holderSwitch || source.column==="review" || source.column==="done" || session.status==="running")
      throw fail("请等待原会话空闲，并核对当前持卡人和任务状态。");
    const owner = source.botId ? this.host.bots.bot(source.botId) : undefined;
    if (owner && (!owner.workspaceId || !owner.enabled)) throw fail("请在机器人档案中指定可用的默认项目，或从项目任务安排协作。");
    const workspace = this.store.getWorkspace(owner?.workspaceId ?? source.workspaceId);
    if (owner && workspace && !botCanSeeProject(owner,workspace)) throw fail("当前机器人没有该项目的权限。");
    if (!workspace || (!owner && session.cwd && resolve(session.cwd)!==resolve(workspace.path))) throw fail("原会话与项目工作树不一致，请先核对目录。");
    const reused = !source.lead && !!source.holderBot;
    if (reused && source.holderBot?.id!==request.members.publish) throw fail("原卡持卡人必须继续负责发版，不能静默换人。");
    const required = source.lead ? source.id : source.managerTaskId;
    const managerId = required || request.managerId;
    if (required && request.managerId!==required) throw fail("请交给原直属主控。");
    const manager = managerId ? this.store.getTask(managerId) : undefined;
    const managerSession = managerId ? this.host.orchestration.teamSession(managerId) : undefined;
    if (managerId && (!manager?.lead || !managerSession || !manager.topicId || manager.archivedAt || manager.remote ||
        manager.workspaceId!==workspace.id || manager.column==="done" || manager.column==="review" || (source.topicId && source.topicId!==manager.topicId) ||
        planeManagedScope(this.store,managerId))) throw fail("请选同项目、同专题中已启动的独立只读主控。");
    if (managerSession && resolve(this.store.getSession(managerSession)?.cwd ?? workspace.path)!==resolve(workspace.path)) throw fail("主控工作树与原任务不一致。");
    const members = this.memberState(workspace.id,request);
    const checkout = this.ops.releaseCheckout(workspace.path,request);
    const run:Run = {...checkout, request, source:sessionId, original:source.id, workspaceId:workspace.id, topic:manager?.topicId ?? source.topicId ?? undefined,
      managerId, managerSession, reused, cards:{}, proofs:{}, members, revision:"", authorizedAt:""};
    if (this.ops.snapshot(run)) throw fail("授权文件已有未提交变更，请先隔离既有工作或调整清单。");
    run.revision=hash([request,sessionId,checkout,source.holderGeneration,run.topic,managerId,managerSession,members]);
    for (const role of roles) await this.host.taskPlans.holderExecutor(request.members[role],{
      workspaceId:workspace.id,managerTaskId:managerId ?? null,executionPermission:role==="fix"?"workspace-write":"read-only"
    },"lead");
    if (raw.action==="preview") return {...this.view(run), preview:run.revision};
    if (raw.preview!==run.revision || this.memberState(workspace.id,request)!==members) throw fail("安排已变化，请重新预览。");
    const duplicate = this.all().find(r=>r.request.operation===request.operation);
    if (duplicate && duplicate.source===sessionId && hash(duplicate.request)===hash(request)) return this.view(duplicate);
    if (duplicate || this.all().some(r=>!r.stopped && (r.original===source.id || r.cwd===run.cwd &&
      (r.request.paths.some(path=>request.paths.includes(path)) || r.request.releases.some(a=>request.releases.some(b=>a.product===b.product && a.version===b.version))))))
      throw fail("原任务、文件或版本已有协作安排，请查看原记录。");
    run.authorizedAt=new Date().toISOString();
    this.save(run);
    return this.arrange(run);
  }

  private async arrange(run:Run) {
    const {request,workspaceId} = run;
    if (this.active.has(request.operation)) return this.view(run);
    if (this.all().some(r=>r.request.operation===request.operation && r.stopped)) throw fail("本次授权已撤销。");
    this.active.add(request.operation);
    try {
      run.error=undefined;
      const original = this.store.getTask(run.original);
      const session = this.store.getSession(run.source);
      if (!original || !session || session.archivedAt || original.archivedAt || (original.botId ? this.host.bots.bot(original.botId).workspaceId : original.workspaceId)!==workspaceId || session.status==="running" ||
        this.memberState(workspaceId,request)!==run.members || this.ops.snapshot(run)) throw fail("来源、工作树或权限已变化，请重新预览。");
      if (!run.topic) {
        run.topic = this.host.topics.createTopic({title:"发布协作 · "+original.title.slice(0,45),workspaceIds:[workspaceId]}).id;
        this.save(run);
      }
      if (!run.managerId) {
        const result = await this.host.tasks.createTask({workspaceId,topicId:run.topic,lead:true,leadMode:"local",leadWorktree:false,
          title:"发布协作 · "+original.title.slice(0,45),
          firstSession:{profileId:session.profileId,text:"你是本次发布协作的只读主控。系统按本人确认的安排建卡，请等待交付，不要重复派工。逐项核对修复、推送和各端发布回执，最终交用户验收。原任务 "+original.id}
        },task=>{run.managerId=task.id; this.save(run);});
        run.managerSession=result.session?.id;
      }
      run.managerSession ??= this.host.orchestration.teamSession(run.managerId!);
      this.save(run);
      this.valid(run);
      if (!run.managerSession) throw fail("请先恢复只读主控。");
      const jobs = roles.filter(k=>!(k==="publish" && run.reused) && (k==="fix" || (k==="git" ? request.commit : request.releases.length>0)));
      const tasks = jobs.map((role,i)=>({
        key:role, title:(role==="git" && !request.push?"仅提交":title[role])+" · "+original.title.slice(0,48), route:"fallback", holderBotId:request.members[role],
        holderReason:"用户在原对话确认的发布分工", permission:role==="fix"?"workspace-write":"read-only",
        dependsOn:i?[jobs[i-1]!]:[], completionCriteria:role==="fix"?"逐项归因、验证、列出变更和未复现项。":"提供 Host 操作回执和实际核验结果。",
        description:"原任务 "+original.id+" · "+request.request.slice(0,1200),
        firstMessage:[request.request,"原任务 "+original.id+"。以 Host 记录的授权为准。禁止自行推送、发布、改标签或另派任务。",
          role==="fix"?"仅修复下列文件，禁止提交。验证后提交交付。\n"+request.paths.join("\n"):this.instruction(run,role)].join("\n")
      }));
      await this.host.taskPlans.propose(run.managerSession,{summary:"发布协作 · "+original.title.slice(0,48),operationKey:"release-"+request.operation,tasks},{
        deferStart:true, verifyTeam:()=>this.valid(run),
        bindCreated: created=>{
          for (const entry of created) run.cards[entry.key as ReleaseRole]=entry.taskId;
          if (run.reused && request.releases.length) {
            const current = this.store.getTask(original.id);
            if (!current || current.holderBot?.id!==request.members.publish || current.managerTaskId!==original.managerTaskId || current.topicId!==original.topicId ||
                this.store.getSession(session.id)?.status==="running") throw fail("原卡归属或运行状态已变化。");
            this.host.tasks.updateTask(original.id,{topicId:run.topic,managerTaskId:run.managerId});
            this.host.canvases.ensureManagementCards(original.id);
            this.host.canvases.canvasAddDependency(run.cards.git!,original.id);
            run.cards.publish=original.id;
          }
          run.cardScope=this.cardScope(run);
          this.valid(run);
          this.save(run);
        }
      });
    } catch(error) {
      const saved=this.all().find(r=>r.request.operation===request.operation)!;
      saved.error=reason(error);
      this.save(saved);
      return this.view(saved);
    } finally { this.active.delete(request.operation); }
    return this.view(run);
  }
  private instruction(run:Run,role:ReleaseRole) {
    const action=role==="git" ? run.request.push?"提交并推送同名分支":"仅提交，不推送" :
      run.request.releases.map(r=>r.product+" "+r.version+(r.promote?" 公开并转正":" 仅公开测试版")).join("、");
    return action+"。本人授权和上游验收由 Host 核对。调用 release_step，operation 填 "+run.request.operation+"。禁止自行执行 Git 写入或发布命令。仅按实际回执报告，失败时说明阻塞点并等待恢复。";
  }
  observe(event?:HostEvent) {
    if (event && event.type!=="task.upserted" && event.type!=="session.upserted") return;
    if (this.scheduled || !this.store.getKv(key)) return;
    this.scheduled=true;
    queueMicrotask(()=>{
      this.scheduled=false;
      for (const run of this.all()) {
        if (!run.stopped && !run.error && run.reused && run.cards.publish && !run.releasedBasis &&
            (!run.resumed || this.host.orchestration.results(run.cards.git!).at(-1)?.id!==run.resumed)) void this.resume(run).catch(e=>{
          const live=this.all().find(r=>r.request.operation===run.request.operation);
          if (live) { live.error=reason(e);this.save(live); }
        });
      }
    });
  }
  private async resume(run:Run) {
    if (!run.reused || !run.cards.publish || run.stopped || this.resuming.has(run.request.operation)) return;
    this.resuming.add(run.request.operation);
    try { await this.wakeOriginal(run,run.cards.publish); }
    finally { this.resuming.delete(run.request.operation); }
  }
  private async wakeOriginal(run:Run,taskId:string) {
    const accepted=this.host.orchestration.results(run.cards.git!).at(-1);
    if (accepted?.state!=="accepted" || !this.store.getTask(run.cards.git!) || this.store.getTask(run.cards.git!)?.column!=="done") return;
    const basis=this.upstream(run,"publish")!;
    if (run.resumed===basis) return;
    if (run.resumed && (run.started || run.releasedBasis || Object.keys(run.proofs).length)) throw fail("验收版本发生变化，请先核实原发布记录。");
    const session=this.store.getSession(run.source);
    const target=session && !session.archivedAt ? session : this.store.listSessions({taskId}).find(s=>s.kind==="main"&&!s.archivedAt);
    if (!target) throw fail("请在原发版卡恢复主会话，再核对续办。");
    if (target.status==="running" || this.host.taskPlans.waitingFor(taskId).length) return;
    const itemId="i-release-"+run.request.operation+"-"+basis;
    const prior=this.host.sharedContext.prerequisites(taskId);
    const superseded=new Set(this.host.orchestration.results(run.cards.git!).map(result=>result.id));
    this.host.sharedContext.setPrerequisites(taskId,[...prior.filter(id=>!superseded.has(id)),basis]);
    if (!this.store.getItem(itemId)) await this.host.sessions.inbox.put(target.id,this.instruction(run,"publish")+" 推送验收编号 "+basis+"，提交 "+run.pushed,undefined,itemId,{purpose:"work"});
    const item=this.store.getItem(itemId);
    if (item?.type!=="user" || item.delivery==="expired" || item.delivery==="unsent") throw fail("原卡续办未送达，请核对原会话。");
    const live=this.all().find(r=>r.request.operation===run.request.operation);
    if (live && !live.stopped && live.gitBasis===run.gitBasis) { live.resumed=basis;this.save(live); }
  }
  async step(sessionId:string,operation:string) {
    const session=this.store.getSession(sessionId);
    const located=session?.taskId && this.locate(session.taskId);
    if (!session || !located || session.kind!=="main" || session.archivedAt || session.writer!=="workbench" || located.run.request.operation!==operation || located.role==="fix")
      throw fail("仅本次受管的 Git 或发版执行卡可核对并执行已授权步骤。");
    const {run,role}=located;
    if (run.reused && role==="publish" && !this.store.getSession(run.source)?.archivedAt && run.source!==sessionId)
      throw fail("请从原发版会话继续。");
    if (session.parentId || sessionId!==run.source && this.store.listSessions({taskId:session.taskId!}).find(s=>s.kind==="main"&&!s.archivedAt)?.id!==sessionId)
      throw fail("请从当前持卡主会话核验本次操作。");
    const basis=this.upstream(run,role)!;
    const lock=run.repository || run.cwd;
    if (this.active.has(lock)) throw fail("同一仓库已有操作在执行，请先核对实际状态。");
    if (this.store.getTask(session.taskId!)?.column!=="doing") throw fail("该执行卡已交付或尚未启动，请核对卡片状态。");
    if (role==="git" && run.gitBasis && run.gitBasis!==basis || role==="publish" && run.releasedBasis && run.releasedBasis!==basis)
      throw fail("旧执行记录不能用于新验收，请核对已生效的提交和版本。");
    this.active.add(lock);
    const guard=()=>{
      const current=this.store.getSession(sessionId);
      const live=this.all().find(r=>r.request.operation===operation);
      if (!live || !current || current.archivedAt || current.taskId!==run.cards[role] || current.writer!=="workbench" ||
          this.store.getTask(session.taskId!)?.column!=="doing" || this.host.taskPlans.waitingFor(session.taskId!).length ||
          current.profileId!==this.store.getTask(current.taskId!)?.holderBot?.profileId ||
          resolve(current.cwd??run.cwd)!==resolve(run.cwd) || live.revision!==run.revision ||
          this.upstream(live,role)!==basis || live.snapshot!==run.snapshot || !this.host.sharedContext.prerequisites(current.taskId!).includes(basis))
        throw fail("执行人、目录或验收依据已变化，停止后续操作。");
    };
    const save=()=>{ guard();this.save(run); };
    try {
      run.started=role;
      run.error=undefined;
      save();
      if (role==="git" && run.gitBasis!==basis) {
        await this.ops.executeGit(run,guard,save);
        run.gitBasis=basis;
      } else if (role==="publish" && run.releasedBasis!==basis) {
        await this.ops.executeRelease(run,guard,save);
        run.releasedBasis=basis;
      }
      run.started=undefined;
      save();
      return {operation,basis,repository:run.repository,branch:run.branch,sha:run.sha,remoteSha:run.pushed,publications:run.proofs};
    } catch(e) {
      const live=this.all().find(r=>r.request.operation===operation);
      if (live && !live.stopped) {live.error=reason(e);this.save(live);}
      throw e;
    } finally {this.active.delete(lock);}
  }
}
