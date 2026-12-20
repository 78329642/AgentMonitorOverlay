import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { acceptsBotMessages, defaultBotPermission, readOnlyBotPermission, supportsReadOnlyBotRuntime,
  type Playbook, type PlaybookKind, type PlaybookLibrary, type PlaybookPlan, type PlaybookTrace, type Practice, type ReturnCheck } from "@amo-studio/protocol";
import type { FeatureHost } from "../../core/feature.js";
import { boundedText, HostError } from "../../core/shared.js";
import { obj } from "../../http/route.js";
import { setTaskExecutionPermission } from "../../store/task-execution-permission.js";
import { assignmentFingerprint as fingerprint, validateMaterials } from "./assignment.js";
import { readProjectNote } from "./files.js";
import { saveTaskExecutor, taskExecutor } from "./data.js";
import { lessonConflicts, lessonKey, lessonLines, practiceKey } from "./lessons.js";

type Input = Record<string, unknown>;
type StoredTrace = PlaybookTrace & { workspaceId: string; botId: string };
const conflict = (message: string) => new HostError("conflict", message);
const id = (value: unknown) => boundedText(value, "编号", 200);
const stamp = () => new Date().toISOString();
const runKey = "playbook.run:";
const LOCAL_KEY = "playbooks";
const PROJECT_KEY = "playbooks:";
const privateData = /(?:[a-z]:[\\/]|\\\\|(?:^|[\s(（])\/(?:[^\s/]+\/)*[^\s/]+|https?:\/\/|att-[a-f0-9-]{20,}|(?:密码|密钥|凭据|令牌|token|api[_ -]?key|password|secret)\s*[:=：]|Bearer\s+|sk-[a-z0-9_-]{12,})/iu;
const books: Playbook[] = [
  { id: "visual", version: 1, name: "截图改稿并检查窄窗口", kind: "visual", materials: "当前截图，按上传顺序编号",
    inputs: "目标界面、改动要求、保持不变的区域", steps: "复述选用版本及改动范围\n仅修改指定区域\n核对正常窗口和窄窗口，对比保持区域",
    checks: "提供同尺寸前后截图、窄窗口结果，说明未改动和未测试的部分", output: "任务交付消息，附项目内截图位置" },
  { id: "review", version: 1, name: "只读检查本轮代码改动", kind: "review", materials: "当前项目的代码差异",
    inputs: "待审任务、范围或对比基准", steps: "核对差异和来源\n检查行为回归及测试缺口\n按影响排序",
    checks: "列明文件位置、复现条件、证据和未核实项", output: "在本任务交付消息中列出发现" },
];

export class Playbooks {
  constructor(private host: FeatureHost<"attachments" | "bots" | "orchestration">) {}
  private get store() { return this.host.store; }
  private rows<T>(key: string): T[] { return JSON.parse(this.store.getKv(key)?.value ?? "[]"); }
  private workspace(workspaceId: string) {
    const w = this.store.getWorkspace(workspaceId);
    if (!w || w.archivedAt || w.builtin) throw conflict("请选择可用的本机执行项目。");
    return w;
  }
  private scope(raw: Input) {
    const w = this.workspace(id(raw.workspaceId));
    const bot = this.host.bots.bot(id(raw.botId));
    this.host.bots.work.assertProject(bot.id, w.id);
    return { w, bot };
  }
  private source(raw: Input) {
    const task = this.store.getTask(id(raw.taskId));
    if (!task || task.remote || task.archivedAt || task.botId || task.topicId && this.store.getTopic(task.topicId)?.archivedAt) throw conflict("来源任务不可用。");
    this.workspace(task.workspaceId);
    const result = this.host.orchestration.results(task.id).find(r => r.id === raw.resultId);
    if (!result) throw conflict("找不到该次交付。");
    return { task, result };
  }

  draft(raw: Input) {
    const { task, result } = this.source(raw);
    const row = this.store.getKv(runKey + task.id);
    const stored: StoredTrace | undefined = row && JSON.parse(row.value);
    // Select known steps by evidence. No generated field copies free-form instructions or identifiers from the delivery.
    const evidence = [result.summary, result.verification, ...result.acceptanceChecks?.map(c => c.criterion) ?? []].join("\n");
    const visual = /截图|窄窗|改稿|界面|\.png|\.html|screenshot/i.test(evidence) && !/只读|代码审查/.test(evidence);
    const base = { ...books[visual ? 0 : 1]! };
    if (/回归|单测|vitest/i.test(evidence)) base.checks += "\n列出回归检查的覆盖范围和结果";
    if (/键盘|焦点/.test(evidence)) base.steps += "\n检查键盘操作和焦点顺序";
    if (/权限|撤权/.test(evidence)) base.steps += "\n核对权限变化及拒绝路径";
    let trace: PlaybookTrace | undefined;
    if (stored && stored.workspaceId === task.workspaceId && task.holderBot?.id === stored.botId) {
      this.host.bots.work.assertProject(stored.botId, task.workspaceId);
      const { book, at, used, skipped } = stored;
      trace = { book, at, used, skipped };
    }
    const draft: Playbook = { ...trace?.book ?? base, id: "", version: 0, workspaceId: task.workspaceId, source: { taskId: task.id, resultId: result.id } };
    return { draft, trace };
  }

  save(raw: Input): Playbook {
    const d = obj(raw.draft);
    const workspaceId = d.workspaceId ? this.workspace(id(d.workspaceId)).id : undefined;
    if (!workspaceId && raw.confirmedLocal !== true) throw conflict("跨项目使用流程需要本人确认。");
    const key = workspaceId ? PROJECT_KEY + workspaceId : LOCAL_KEY;
    const rows = this.rows<Playbook>(key);
    const old = rows.find(b => b.id === d.id);
    if (d.id && (!old || old.version !== d.version)) throw conflict("流程版本或范围已变化，请重新打开。");
    if (d.kind !== "visual" && d.kind !== "review") throw conflict("未知流程类型。");
    const kind: PlaybookKind = d.kind;
    const field = (value: unknown, max = 2000) => {
      const text = boundedText(value, "流程内容", max);
      if (privateData.test(text) || /沿用.*授权|免确认|自动授权|引用文件：/u.test(text)) throw conflict("请移除路径、凭据、附件编号和历史授权。");
      return text;
    };
    const book: Playbook = { id: old?.id ?? randomUUID(), version: (old?.version ?? 0) + 1, workspaceId,
      name: field(d.name, 80), kind, materials: field(d.materials), inputs: field(d.inputs), steps: field(d.steps), checks: field(d.checks), output: field(d.output) };
    if (old?.source) book.source = old.source;
    else if (!old && d.source && workspaceId) {
      const { task, result } = this.source(obj(d.source));
      if (workspaceId !== task.workspaceId) throw conflict("流程与来源项目不一致。");
      book.source = { taskId: task.id, resultId: result.id };
    }
    this.store.setKv(key, JSON.stringify([book, ...rows]));
    return book;
  }

  searchRules(botId: string, workspaceId: string) {
    this.scope({ botId, workspaceId });
    return this.rules(botId, workspaceId).rules;
  }
  private rules(botId: string, workspaceId: string) {
    const key = practiceKey(botId, workspaceId);
    const saved = this.rows<Practice>(key);
    const note = readProjectNote(this.host.bots.files(botId).folder, workspaceId) ?? null;
    const rules = saved.filter(r => r.personal || !r.enabled);
    let source = "原工程笔记";
    for (const line of note?.split(/\r?\n/) ?? []) {
      if (/^#{1,6}\s/.test(line)) { source = line.replace(/^#+\s*/, ""); continue; }
      const text = lessonLines(line)[0];
      if (!text || rules.some(r => !r.personal && r.enabled && r.text === text)) continue;
      const known = saved.find(r => !r.personal && r.enabled && r.text === text);
      rules.push(known ?? { id: fingerprint([botId, workspaceId, source, text]), source, text, enabled: true, personal: false, at: "", history: [] });
    }
    return { key, note, rules, revision: fingerprint([note, saved]) };
  }

  private candidates(botId: string, workspaceId: string) {
    const counts = new Map<string, ReturnCheck>();
    for (const task of this.store.listTasks()) {
      if (task.workspaceId !== workspaceId || task.holderBot?.id !== botId || task.remote || task.archivedAt || task.topicId && this.store.getTopic(task.topicId)?.archivedAt) continue;
      for (const r of this.host.orchestration.results(task.id)) {
        if (r.submittedByBotId && r.submittedByBotId !== botId) continue;
        const text = (r.userReview?.state === "returned" ? r.userReview.review : r.state === "returned" && r.reviewedBy ? r.review : "")?.trim();
        if (!text) continue;
        const key = lessonKey(text);
        const item = counts.get(key);
        if (item) item.count++;
        else counts.set(key, { text, count: 1, taskId: task.id });
      }
    }
    return [...counts.values()].filter(c => c.count >= 2);
  }

  library(raw: Input): PlaybookLibrary {
    const { w, bot } = this.scope(raw);
    const { rules, revision } = this.rules(bot.id, w.id);
    const all = [...this.rows<Playbook>(PROJECT_KEY + w.id), ...this.rows<Playbook>(LOCAL_KEY), ...books];
    for (const row of this.store.listKv(runKey)) {
      const trace: StoredTrace = JSON.parse(row.value);
      if (trace.workspaceId !== w.id || trace.botId !== bot.id) continue;
      const task = this.store.getTask(row.key.slice(runKey.length));
      if (!task || task.workspaceId !== w.id || task.archivedAt) continue;
      for (const rule of rules) if ((!rule.last || rule.last.at < trace.at) && trace.used.some(u => u.id === rule.id))
        rule.last = { task: task.title, at: trace.at };
    }
    const candidates = this.candidates(bot.id, w.id).filter(c => !rules.some(r => r.reason?.text === c.text));
    return { books: all.filter((b, i) => all.findIndex(t => t.id === b.id) === i), rules, revision, candidates };
  }

  copy(raw: Input) {
    const { w, bot } = this.scope(raw);
    const destination = this.workspace(id(raw.destination));
    if (w.id === destination.id) throw conflict("请选择另一个执行项目。");
    this.host.bots.work.assertProject(bot.id, destination.id);
    const source = this.rules(bot.id, w.id);
    const rule = source.rules.find(r => r.id === raw.id && !r.personal && r.enabled);
    if (!rule) throw conflict("只可复用已启用的项目经验。");
    const target = this.rules(bot.id, destination.id);
    const text = boundedText(raw.text, "脱敏后的检查项", 1500);
    if (privateData.test(text) || /[\\/\r\n]|密码|密钥|令牌|token|api[_ -]?key/iu.test(text) ||
      this.store.listWorkspaces().some(p => !p.builtin && p.name && text.toLowerCase().includes(p.name.toLowerCase())))
      throw conflict("请移除项目名称、路径和私有信息。");
    if (target.rules.some(r => r.enabled && lessonConflicts(r.text, text).length)) throw conflict("与目标项目已有经验冲突，请先核对目标项目。");
    const revision = fingerprint([bot.id, w.id, source.revision, rule.id, destination.id, destination.name, target.revision, text]);
    if (raw.revision !== undefined) {
      if (revision !== raw.revision) throw conflict("来源、目标经验或确认文字已变化，请重新预览。");
      this.practice({ botId: bot.id, workspaceId: destination.id, revision: target.revision, text, enabled: true, personal: false }, "跨项目确认");
    }
    return { destination: destination.name, text, revision, applied: raw.revision !== undefined };
  }

  practice(raw: Input, origin?: string) {
    const { w, bot } = this.scope(raw);
    const { key, rules, note, revision } = this.rules(bot.id, w.id);
    if (revision !== raw.revision) throw conflict("经验或工程笔记已变化，请重新打开。");
    const previous = rules.find(r => r.id === raw.id);
    if (raw.id && !previous) throw conflict("经验已变化。");
    const text = boundedText(raw.text, "经验", 1500);
    if (/[\r\n]/.test(text) || privateData.test(text) || lessonLines(text)[0] !== text || /^#+\s/.test(text)) throw conflict("请填写一条经验，去掉路径、凭据和列表前缀。");
    const personal = previous?.personal ?? raw.personal === true;
    const enabled = raw.enabled === true;
    const candidate = raw.candidate ? this.candidates(bot.id, w.id).find(c => c.text === obj(raw.candidate).text && c.taskId === obj(raw.candidate).taskId) : undefined;
    if (raw.candidate && !candidate) throw conflict("退回记录已变化。");
    const source = previous?.source ?? origin ?? (candidate ? "退回检查 · " + candidate.taskId.slice(-8) : personal ? "我的偏好" : "本人确认");
    const next: Practice = { id: previous?.id ?? randomUUID(), source, personal, enabled, text, at: stamp(), reason: previous?.reason ?? candidate,
      history: previous ? [{ text: previous.text, at: previous.at, enabled: previous.enabled }, ...previous.history] : [] };
    if (rules.some(r => r.id !== next.id && r.personal === personal && lessonKey(r.text) === lessonKey(text))) throw conflict("已经有相同内容的经验。");
    if (!personal) {
      const lines = note?.split(/\r?\n/) ?? [];
      const matches = previous?.enabled ? lines.flatMap((line, i) => lessonLines(line)[0] === previous.text ? [i] : []) : [];
      if (matches.length > 1) throw conflict("笔记有多处相同原文，请先在工程笔记中核对。");
      if (matches.length) lines.splice(matches[0]!, 1, ...(enabled ? ["- " + text] : []));
      else if (enabled) lines.push("", "## " + source, "- " + text);
      this.host.bots.saveProjectNote(bot.id, w.id, { expected: note, text: lines.join(note?.includes("\r\n") ? "\r\n" : "\n") });
    }
    this.store.setKv(key, JSON.stringify([next, ...rules.filter(r => r.id !== next.id)]));
    this.host.publish({type:"bot-files.changed",botId:bot.id});
    return this.library(raw);
  }

  private prepare(raw: Input) {
    const { w, bot } = this.scope(raw);
    if (!acceptsBotMessages(bot)) throw conflict("机器人已停用或暂停接收消息。");
    const book = [...this.rows<Playbook>(PROJECT_KEY + w.id), ...this.rows<Playbook>(LOCAL_KEY), ...books].find(b => b.id === raw.id);
    if (!book || book.version !== raw.version) throw conflict("流程已修改或不适用于此项目，请重新选择。");
    const profile = this.host.requireProfile(bot.profileId);
    const configured = bot.permission ?? defaultBotPermission(profile.runtime);
    const visual = book.kind === "visual";
    const labels: Record<string, string> = { "workspace-write": "工作区可写", "full-access": "完全访问", "danger-full-access": "完全访问", "read-only": "只读", plan: "规划模式", acceptEdits: "允许编辑", ask: "操作前询问", default: "默认权限", bypassPermissions: "完全访问" };
    const permission = visual ? "需要项目写入 · 当前设置为" + (labels[configured] ?? configured) : "本次强制只读，禁止修改文件和暂存区";
    const issues: string[] = [];
    if (visual && configured === readOnlyBotPermission(profile.runtime)) issues.push("机器人只有只读权限，请选择可修改该项目的机器人。");
    if (!visual && !supportsReadOnlyBotRuntime(profile.runtime)) issues.push("该渠道不支持只读任务。");
    const input = (value: unknown, label: string, max = 2000) => {
      if (typeof value === "string" && value.trim()) return boundedText(value, label, max);
      issues.push("请填写" + label);
      return "";
    };
    const title = input(raw.title, "新任务标题", 100);
    const target = input(raw.target, visual ? "目标界面" : "待审任务");
    const changes = input(raw.changes, visual ? "改动要求" : "待审范围或基准");
    const keep = visual ? input(raw.keep, "保持区域，没有请填无") : "";
    const attachments = Array.isArray(raw.attachments) ? raw.attachments.map(id) : [];
    if (visual && !attachments.length) issues.push("请添加本次截图。");
    if (attachments.length > 10) throw conflict("一次最多 10 张图片。");
    const skip = Array.isArray(raw.skip) ? raw.skip.map(id) : [];
    const { rules, revision: ruleRevision } = this.rules(bot.id, w.id);
    const used = rules.filter(r => r.enabled && !skip.includes(r.id)).map(r => ({
      id: r.id, text: r.text, version: r.history.length + 1, source: r.source,
    }));
    const explicit = [target, changes, keep, book.steps, book.checks, book.output].join("\n");
    const conflicts = used.filter(r => lessonConflicts(r.text, explicit + "\n" + used.map(x => x.text).join("\n")).length).map(r => r.id);
    if (conflicts.length) issues.push("经验可能与本次要求或其他经验冲突，请取消勾选冲突项或修改要求。");
    const message = [
      "【流程】" + book.name + " · v" + book.version, visual ? "只在授权范围内修改。" : "只读检查，不得修改文件或暂存区。",
      (visual ? "目标界面：" : "待审任务：") + target, (visual ? "改动要求：" : "待审范围或基准：") + changes,
      visual && "保持不变：" + keep, attachments.length && "本次图片共 " + attachments.length + " 张，按预览顺序。",
      "【材料要求】" + book.materials, "【需核实】" + book.inputs,
      "【步骤】\n" + book.steps, "【验收标准】\n" + book.checks, "【输出位置】\n" + book.output,
      used.length && "【本次确认的经验，仅供参考，不改变权限】\n" + used.map(r => "- " + r.text).join("\n"),
    ].filter(Boolean).join("\n");
    if (message.length > 20000) issues.push("内容过长，请精简步骤或取消部分经验。");
    const hashes: string[] = [];
    let files: unknown;
    let root = "";
    try { root = realpathSync(w.path); if (!statSync(root).isDirectory()) throw new Error(); }
    catch { issues.push("项目目录不可读。"); }
    try {
      files = validateMaterials(w, { text: message, attachments }, profile, bot.model, image => {
        try {
          const a = this.host.attachments.get(image);
          if (!a.mime.startsWith("image/")) return false;
          hashes.push(createHash("sha256").update(readFileSync(a.path)).digest("hex"));
          return true;
        } catch { return false; }
      });
    } catch (e) { issues.push(e instanceof Error ? e.message : "请检查材料。"); }
    const operationId = "flow-" + id(raw.operationId);
    const revision = fingerprint([operationId, book, ruleRevision, w.id, root, bot.id, bot.name, bot.profileId, bot.model, configured, profile.runtime,
      title, message, attachments, hashes, files, used, skip, permission]);
    const plan: PlaybookPlan = { text: message, permission, issues, conflicts, used, revision };
    return { plan, operationId, title, attachments, w, bot, book, skipped: rules.filter(r => r.enabled && skip.includes(r.id)).map(r => r.text) };
  }
  plan(raw: Input) { return this.prepare(raw).plan; }

  async run(raw: Input) {
    const verify = () => {
      const data = this.prepare(raw);
      if (data.plan.issues.length) throw conflict(data.plan.issues.join(" "));
      if (data.plan.revision !== raw.revision) throw conflict("流程、权限、经验或材料已变化，请重新预览。");
      return data;
    };
    const { plan, operationId, title, attachments, w, bot, book, skipped } = verify();
    return this.host.bots.work.start(bot.id, { workspaceId: w.id, operationId, title, text: plan.text, attachments }, undefined, verify, task => {
      verify();
      if (book.kind === "review") {
        // Pin the card's executor snapshot as well as its grant, without changing the bot's other sessions.
        const executor = taskExecutor(this.store, task.id);
        if (!executor) throw conflict("未找到本次执行机器人。");
        executor.options.permission = readOnlyBotPermission(this.host.requireProfile(executor.profileId).runtime);
        saveTaskExecutor(this.store, task.id, executor);
        setTaskExecutionPermission(this.store, task.id, "read-only");
      }
      const trace: StoredTrace = { book, botId: bot.id, workspaceId: w.id, at: stamp(), used: plan.used, skipped };
      this.store.setKv(runKey + task.id, JSON.stringify(trace));
    });
  }
}
