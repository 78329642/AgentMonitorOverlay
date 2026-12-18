import { useContext, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, BriefcaseBusiness, Check, ChevronDown, CirclePlus, CornerDownRight, Search, X } from "lucide-react";
import { BOT_FOLLOW_WHEN, BOT_WORK_ROLES, botItemClosed, type BotFollow, type BotFollowWhen, type BotItem,
  type BotLeadOperationReceipt, type BotWorkBoard, type BotWorkCard, type StudioBot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import { relativeTime } from "../lib/status.js";
import { showToast } from "../lib/toast.js";
import { LeadAppointment, type LeadDirectory } from "./LeadAppointment.js";
import { CurrentAcceptance } from "./LeadConversation.js";
import "./botWork.css";
import { WorkThread, RunClock, WorkControls, WorkProgress } from "./WorkThread.js";
import { finished as closed, personal, problem, roleText, stepText, unreadReport as unread, watching, workGroup, workSections } from "./workDisplay.js";
export { workGroup } from "./workDisplay.js";

type Resource = { board?: BotWorkBoard; error?: string };
const errorText = (err: unknown) => err instanceof Error ? err.message : String(err);

export function useBotWork(link: HostLink, id: string, enabled = true, search?: string, workspaceId?: string, offset = 0) {
  const [resource, , reload] = useLiveResource<Resource>({
    initial: {}, reset: true, reloadDelay: 250,
    load: enabled ? async () => {
      try {
        const board = await call(link, "GET /api/bots/:id/work", { id }, undefined, { ...(search !== undefined ? { search } : {}),
          ...(workspaceId ? { workspaceId } : {}), ...(offset ? { offset: String(offset) } : {}) });
        return { board };
      } catch (err) { return { error: errorText(err) }; }
    } : null,
    reloadOn: (e): boolean => e.type === "bots.changed" || e.type === "bot-lead.changed" || e.type === "workspace.upserted" ||
      e.type === "decision.upserted" || e.type === "checklist.upserted" || e.type === "task.note.added" ||
      ((e.type === "item.appended" || e.type === "item.updated") && (e.item.type === "tool" && e.item.name === "update_plan" ||
        e.item.type === "agent" && !e.item.streaming && e.item.markdown.trimStart().startsWith("```amo-plan"))) ||
      e.type === "workspace.removed" || e.type === "task.upserted" || e.type === "topic.upserted" || e.type === "data.purged" ||
      (e.type === "session.upserted" && !!e.session.taskId && resource.board?.cards.some(c => c.taskId === e.session.taskId) === true),
  }, [link.url, link.token, id, enabled, search, workspaceId, offset]);
  return { ...resource, reload };
}
type Work = ReturnType<typeof useBotWork>;
type Props = { link: HostLink; bot: StudioBot; work: Work; online?: boolean; sessionId?: string; items?: readonly BotItem[]; onOpen(id: string): void };

export function workStatus(board?: BotWorkBoard) {
  if (!board) return "";
  const { running, pending } = board.load;
  const assigned = board.cards.filter(c => c.roles.some(r => r !== "follow"));
  const reviews = assigned.filter(c => c.status === "等你验收").length;
  const help = assigned.filter(c => personal(c) && c.status !== "等你验收").length;
  const waiting = assigned.filter(c => (c.activity === "waiting" || c.activity === "review") && !personal(c)).length;
  const stopped = assigned.filter(c => c.activity === "idle" || c.activity === "returned" || c.activity === "error").length;
  const following = board.cards.filter(c => c.roles.includes("follow") && c.follow?.state === "watching").length;
  const updates = board.cards.filter(unread).length;
  return [help && `${help} 项等你处理`, running && `${running} 项执行中`, reviews && `${reviews} 项待验收`, updates && !reviews && `${updates} 条新汇报`,
    waiting && `${waiting} 项等待`, pending && `${pending} 项待开始`, stopped && `${stopped} 项待继续`, following && `跟进 ${following} 项`].filter(Boolean).join(" · ");
}

export function BotWorkReport({ bot, link, work, sessionId, onOpen, onList }: Props & { onList(id: string): void }) {
  const reports = (work.board?.cards ?? []).filter(c => unread(c) && (sessionId === bot.homeSessionId || sessionId === c.follow?.sessionId))
    .sort((a, b) => (b.follow?.reportedAt ?? "").localeCompare(a.follow?.reportedAt ?? ""));
  const card = reports[0];
  if (!sessionId) return null;
  if (!card?.follow) {
    const active = (work.board?.cards ?? []).filter(c => !closed(c) && (sessionId === bot.homeSessionId ||
      c.sourceSessionId === sessionId || c.follow?.sessionId === sessionId) && (c.roles.some(r => r !== "follow") || c.follow?.state === "watching"))
      .sort((a,b) => Number(personal(b)) - Number(personal(a)) || Number(problem(b)) - Number(problem(a)) || Number(b.activity === "running") - Number(a.activity === "running"));
    const first = active[0];
    if (!first) return null;
    const status = watching(first) && !personal(first) ? "跟进中" : first.status;
    const prompt = first.decision?.question ?? (first.inactiveDays ? `${first.inactiveDays} 天没有更新` : first.plan?.current);
    return <button className="employee-summary" type="button" onClick={() => onList(first.taskId)} title={workStatus(work.board)}>
      <BriefcaseBusiness size={14} /><strong>{status}</strong><span>{first.title}{prompt && ` · ${prompt}`}</span><RunClock card={first}/>
      <small>{active.length > 1 ? `共 ${active.length} 项` : first.checklist ? `已核对 ${first.checklist.completed}/${first.checklist.total}` : "查看进展"}</small><ArrowUpRight size={13} />
    </button>;
  }
  return <section className="employee-report" aria-label="工作汇报">
    <Bell size={15} />
    <button type="button" title={card.follow.report} onClick={() => onOpen(card.taskId)}>
      <strong>{bot.name} · {card.title}</strong>
      <span>{card.follow.report}</span>
    </button>
    <button className="link-btn" type="button" onClick={() => onList(card.taskId)}>工作清单{reports.length > 1 ? ` (${reports.length})` : ""}</button>
    <button type="button" aria-label="标记汇报已读" title="标记已读" onClick={() => {
      void call(link, "POST /api/bots/:id/work/:followId/action", { id: bot.id, followId: card.follow!.id }, { action: "seen" })
        .then(work.reload, err => showToast({ error: true, text: errorText(err) }));
    }}><Check size={16} /></button>
  </section>;
}

export function BotWorkList(props: Props & { directory: LeadDirectory; focus?: { taskId: string } | { mode: "find" | "new" } }) {
  const details = useContext(WorkThread);
  const { work, bot, link, sessionId, onOpen, items = [], directory, focus } = props;
  const [lead, setLead] = useState<BotWorkCard>();
  const [receipt, setReceipt] = useState<{ cardId: string; receipt: BotLeadOperationReceipt }>();
  const current = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"list" | "find" | "new">("list");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [projectId, setProject] = useState("");
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const busyRef = useRef(false);
  const allow = props.online !== false && bot.enabled;
  const projects = work.board?.projects ?? [];
  const found = useBotWork(link, bot.id, mode === "find", search, projectId, offset);
  const results = mode === "find" ? found : work;
  useEffect(() => {
    if (!focus) return;
    if ("mode" in focus) navigate(focus.mode);
    else { navigate("list"); setPicked(focus.taskId); }
  }, [focus]);
  useEffect(() => {
    if (picked) current.current?.scrollIntoView({ block: "nearest" });
  }, [picked, mode, !!results.board]);
  useEffect(() => {
    if (mode !== "find" || search === query.trim()) return;
    const t = setTimeout(() => { setSearch(query.trim()); setOffset(0); setPicked(""); }, 240);
    return () => clearTimeout(t);
  }, [query, search, mode]);
  function navigate(next: typeof mode) {
    setError(""); setPicked(""); setMode(next); setOffset(0);
    setProject(next === "new" ? projects.find(p => p.id === bot.workspaceId)?.id ?? (projects.length === 1 ? projects[0]!.id : "") : "");
    setSearch(""); setQuery("");
  }
  async function perform(run: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try { await run(); work.reload(); if (mode === "find") found.reload(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); busyRef.current = false; }
  }
  function start() {
    const key = JSON.stringify([projectId, title, text]);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const operationId = attempt.current.id;
    void perform(async () => {
      const result = await call(link, "POST /api/bots/:id/work/start", { id: bot.id }, { title: title.trim(), workspaceId: projectId, text: text.trim(), operationId, sessionId });
      attempt.current = null;
      navigate("list"); setTitle(""); setText("");
      setPicked(result.taskId);
      if (result.startupFailed) setError("任务已建立，启动失败。请打开原任务检查并继续。");
    });
  }
  function act(f: Pick<BotFollow, "id">, action: "stop" | "seen") {
    void perform(async () => {
      await call(link, "POST /api/bots/:id/work/:followId/action", { id: bot.id, followId: f.id }, { action });
      setPicked("");
    });
  }
  function follow(card: BotWorkCard, when: BotFollowWhen, itemId: string, after: string) {
    void perform(async () => {
      await call(link, "POST /api/bots/:id/work/follow", { id: bot.id }, { taskId: card.taskId, sessionId, when,
        ...(itemId ? { itemId } : {}), ...(after ? { afterAcceptance: after } : {}) });
      navigate("list"); setPicked(card.taskId);
    });
  }
  const rows = (results.board?.cards ?? []).filter(card => mode === "find" || !projectId || card.workspaceId === projectId);
  const renderCard = (card: BotWorkCard) => {
    const expanded = card.taskId === picked;
    const f = card.follow;
    const item = f?.itemId && items.find(i => i.id === f.itemId);
    const leadTask = card.leadTaskId && directory.tasks.find(t => t.id === card.leadTaskId && t.botLead?.kind === "appointed" && t.botLead.term.state === "active");
    const next = stepText({ ...card, issue: card.decision?.question ?? card.latestNote?.text });
    return <div className="employee-card" key={card.taskId} ref={expanded ? current : undefined} data-open={expanded || undefined} data-activity={card.activity}>
      <button type="button" className="employee-row" aria-expanded={expanded} title={card.title}
        onClick={() => { setPicked(expanded ? "" : card.taskId); setError(""); }}>
        <div><b>{unread(card) && <i aria-label="新汇报" />}{card.title}</b>
          <small>{[card.project, card.topic, card.roles.length && roleText(card), card.owner && bot.id !== card.ownerId && `${card.owner}负责`].filter(Boolean).join(" · ")} <RunClock card={card}/></small>
          {!expanded && mode === "list" && !closed(card) && <>
            <WorkProgress card={card}/>
            {next !== card.status && <small title={next}>{next}</small>}
          </>}
        </div>
        <span>{card.status}</span><ChevronDown size={13} />
      </button>
      {expanded && <div className="employee-detail">
        <p>{[card.roles.map(r => BOT_WORK_ROLES[r]).join("、"), card.manager && `主控 ${card.manager}`, relativeTime(card.updatedAt) + "更新"].filter(Boolean).join(" · ")}</p>
        {(card.progress || card.plan && !card.checklist) && <WorkProgress card={card}/>}
        {card.plan?.current && <p>当前步骤 · {card.plan.current}</p>}
        {card.checklist && <div className="employee-checklist">
          <progress aria-label="检查项进度" max={card.checklist.total} value={card.checklist.completed} />
          <span>已核对 {card.checklist.completed}/{card.checklist.total} 项</span>
          {card.checklist.next && <p>下一项 · {card.checklist.next}</p>}
        </div>}
        {card.latestNote && <p>进度记录 · {relativeTime(card.latestNote.createdAt)}<br/>{card.latestNote.text}</p>}
        {card.prerequisite && <p>前置交付 · <button type="button" className="link-btn" onClick={() => onOpen(card.prerequisite!.taskId)}>{card.prerequisite.title}</button>
          {!card.prerequisite.current && <strong> · 验收依据已变化，请复核</strong>}</p>}
        {card.decision && <p><strong>{card.status} · {card.decision.question}</strong></p>}
        {card.evidence && <p><strong>{card.evidence.summary}</strong><br />{card.evidence.verification}</p>}
        {f?.state === "watching" && <div className="employee-follow"><Bell size={13} />{f.when === "review" && card.formalReview ? "提交交付时" : BOT_FOLLOW_WHEN[f.when]}通知你{item && ` · ${item.title}`}
          {f.afterAcceptance && <p>通过后独立执行「{f.afterAcceptance}」{bot.preferences?.autonomousWork === false && " · 自主工作已关闭"}</p>}
          <button type="button" className="link-btn" title="不影响原任务" disabled={busy} onClick={() => act(f, "stop")}>停止跟进</button></div>}
        {f?.state === "notified" && <div className="employee-follow">{f.reportedAt && relativeTime(f.reportedAt)}汇报 · {f.report}
          {f.continuedTaskId && <button className="link-btn" type="button" onClick={() => onOpen(f.continuedTaskId!)}>后续任务</button>}
          {!f.seen && <button className="link-btn" type="button" disabled={busy} onClick={() => act(f, "seen")}>已读</button>}</div>}
        <div className="employee-actions">
          <button type="button" className="link-btn" onClick={() => onOpen(card.taskId)}>{card.decision?.recipient === "person" ? "去回答" : card.evidence ? "查看交付" : "打开原任务"}<ArrowUpRight size={13}/></button>
          {leadTask && <button type="button" className="link-btn" disabled={busy || !allow} onClick={() => setLead(card)}>给主控追加要求</button>}
          {details && mode === "list" && <WorkControls card={card} details={details}/>}
        </div>
        {receipt?.cardId === card.taskId && <CurrentAcceptance directory={directory} receipt={receipt.receipt} />}
        {f?.state !== "watching" && !closed(card) && <details className="employee-refollow" open={mode === "find"}>
          <summary>{f?.state === "notified" ? "设置下一次提醒" : "设置跟进"}</summary>
          <FollowForm key={card.taskId} items={items} card={card} canResume={bot.preferences?.autonomousWork !== false}
            disabled={busy || !allow} submit={(when, itemId, after) => follow(card, when, itemId, after)} /></details>}
      </div>}
    </div>;
  };
  const loading = !results.board && !results.error;
  return <section className="employee-work" aria-label="机器人工作清单">
    <div className="employee-head">
      <h3><BriefcaseBusiness size={15}/>{mode === "list" ? "工作清单" : mode === "find" ? "查找原任务" : "交办任务"}</h3>
      {mode === "list" ? <div className="employee-actions">
        <button className="employee-op" type="button" onClick={() => navigate("find")}><Search size={13}/>找任务</button>
        <button className="employee-op" type="button" onClick={() => navigate("new")} disabled={!allow}><CirclePlus size={13}/>交办任务</button>
      </div> : <button type="button" className="employee-op" aria-label="返回工作清单" disabled={busy} onClick={() => navigate("list")}><X size={15}/>返回</button>}
    </div>
    {(mode !== "list" || new Set(work.board?.cards.map(c => c.workspaceId)).size > 1) && <select className="field" aria-label="工作项目" value={projectId}
      disabled={busy} onChange={e => { setProject(e.target.value); setPicked(""); setOffset(0); }}>
      <option value="">{mode === "new" ? "选择项目" : "全部可见项目"}</option>
      {projects.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
    </select>}
    {mode === "new" && <div className="employee-form">
      {!projects.length && <p>请先在个人档案中检查可见项目和项目的可接卡名单。</p>}
      <input className="field" placeholder="简短的工作目标" aria-label="工作标题" value={title} maxLength={100} disabled={busy} onChange={e => setTitle(e.target.value)} />
      <textarea className="field" placeholder="交代要做的事和完成标准" aria-label="工作要求" rows={4} value={text} maxLength={20000} disabled={busy} onChange={e => setText(e.target.value)} />
      <p>由{bot.name}在所选项目原目录独立执行，沿用档案权限。主聊天可以继续使用。</p>
      <button className="btn-primary small" type="button" disabled={!allow || busy || !projects.some(p => p.id === projectId) || !title.trim() || !text.trim()} onClick={start}>{busy ? "正在开工…" : "开始独立任务"}</button>
    </div>}
    {mode === "find" && <input className="field" type="search" placeholder="搜索任务、项目、专题或负责人" aria-label="搜索项目和任务" maxLength={200} value={query} onChange={e => setQuery(e.target.value)} />}
    {(error || results.error) && <div className="form-error" role="alert">{error || results.error}{results.error && <button type="button" className="link-btn" onClick={results.reload}>重试</button>}</div>}
    {mode !== "new" && <>
      {loading ? <p className="employee-note">正在读取工作…</p> : !rows.length && !results.error &&
        <p className="employee-note">{!projects.length ? "当前没有可见项目。请检查个人档案里的工作范围和项目的可接卡名单。" :
          mode === "find" ? "没有匹配的任务。可以换个名称或项目。" : "从已有任务开始跟进，或交办一件新工作。"}</p>}
      {mode === "find" ? <>
        {rows.map(renderCard)}
        {(offset > 0 || found.board?.nextOffset !== undefined) && <div className="employee-actions">
          <button type="button" className="link-btn" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 40))}>上一页</button>
          <button type="button" className="link-btn" disabled={!found.board?.nextOffset} onClick={() => setOffset(found.board?.nextOffset ?? 0)}>下一页</button>
        </div>}
      </> : workSections.map(label => {
        const list = rows.filter(c => workGroup(c) === label);
        return list.length > 0 && <details key={label} className="employee-group" data-section={label} open={label !== "最近结束" || list.some(c => c.taskId === picked)}>
          <summary>{label}<span>{list.length}</span></summary>
          {list.map(renderCard)}
        </details>;
      })}
      {mode === "list" && work.board?.unavailable.map(f => <div key={f.id} className="employee-note">{f.reason}
        <button className="link-btn" type="button" disabled={busy} onClick={() => act(f, "stop")}>移除提醒</button></div>)}
    </>}
    {lead && <LeadAppointment directory={directory} seed={{ source: { kind: "manual" }, intent: "continue", fixedTarget: true, taskId: lead.leadTaskId }}
      onClose={() => setLead(undefined)} onReceipt={result => { setReceipt({ cardId: lead.taskId, receipt: result }); setLead(undefined); work.reload(); }} />}
  </section>;
}

function FollowForm({ items, card, canResume, disabled, submit }: {
  items: readonly BotItem[]; card: BotWorkCard; canResume: boolean; disabled: boolean; submit(when: BotFollowWhen, itemId: string, after: string): void;
}) {
  const [when, setWhen] = useState<BotFollowWhen>(card.activity === "review" ? card.formalReview ? "accepted" : "done" : "review");
  const form = useRef<HTMLDivElement>(null);
  const [after, setAfter] = useState("");
  const [item, setItem] = useState("");
  const open = items.filter(i => !botItemClosed(i.status) && i.status !== "needs_you");
  const deferred = when === "accepted" && card.formalReview && canResume ? after.trim() : "";
  useEffect(() => {
    if (when === "accepted" && !card.formalReview) setWhen("done");
    if (form.current?.offsetHeight) form.current.scrollIntoView({ block: "nearest" });
  }, [when, card.formalReview]);
  return <div className="employee-form" ref={form}>
    <label>跟进条件<select aria-label="跟进条件" className="field" value={when} onChange={e => setWhen(e.target.value as BotFollowWhen)}>
      {Object.entries(BOT_FOLLOW_WHEN).filter(([id]) => id !== "accepted" || card.formalReview).map(([id, label]) => <option value={id} key={id}>
        {id === "review" && card.formalReview ? "提交交付时" : label}</option>)}
    </select></label>
    {open.length > 0 && <label>关联事项<select className="field" aria-label="关联事项" value={item} onChange={e => setItem(e.target.value)}>
      <option value="">不关联</option>{open.map(i => <option value={i.id} key={i.id}>{i.title}</option>)}</select></label>}
    {when === "accepted" && canResume && card.formalReview && <label className="employee-after"><span><CornerDownRight size={13} />验收后独立执行（可选）</span>
      <textarea className="field" placeholder="留空只提醒。填写后按档案权限在本项目原目录开工。" rows={2} maxLength={4000} value={after} onChange={e => setAfter(e.target.value)} /></label>}
    <button type="button" className="btn-primary small" disabled={disabled} onClick={() => submit(when, item, deferred)}>{deferred ? "授权验收后开工" : "跟进并提醒我"}</button>
  </div>;
}
