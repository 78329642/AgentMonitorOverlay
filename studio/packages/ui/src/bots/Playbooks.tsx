import { useEffect, useState } from "react";
import { botCanSeeProject, projectWorkspaces, type BotWorkStartReceipt, type Playbook, type PlaybookLibrary, type PlaybookPlan, type PlaybookScope, type PlaybookTrace, type Practice, type ReturnCheck, type StudioBot, type Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { attachable, attachmentUrl, uploadAttachment } from "../lib/attachments.js";
import { Modal } from "../lib/Modal.js";
import "./playbooks.css";

type Props = { link: HostLink; botId?: string; workspaceId?: string; taskId?: string; resultId?: string; profile?: boolean; label?: string };
type Run = (operation: () => Promise<void>) => void;
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const when = (at: string) => at ? new Date(at).toLocaleString() : "原始笔记";
const fields = [["materials", "适用材料"], ["inputs", "需要补充的信息"], ["steps", "执行步骤"], ["checks", "验收标准"], ["output", "输出位置"]] as const;

function Editor({ initial, trace, save, back }: { initial: Playbook; trace?: PlaybookTrace; save(d: Playbook): void; back(): void }) {
  const [draft, set] = useState(initial);
  const [local, setLocal] = useState(!initial.workspaceId);
  const [confirm, setConfirm] = useState(false);
  return <>
    {trace && <details className="pb-card"><summary>这次用了哪些经验 · {trace.book.name} v{trace.book.version}</summary>
      <small>{when(trace.at)}</small>
      {fields.map(([k, name]) => <p key={k}><b>{name}</b>　{trace.book[k]}</p>)}
      {trace.used.length === 0 && <p>本次未使用流程经验</p>}
      {trace.used.map(r => <p key={r.id}>{r.text} · {r.source} v{r.version}</p>)}
      {trace.skipped.map((s, i) => <small key={i}>本次未使用 · {s}</small>)}
    </details>}
    <p>{initial.source ? "从交付 " + initial.source.resultId.slice(-8) + " 整理步骤。" : "保存后可在聊天和工位选择。"}不带入旧附件、项目路径、凭据或授权。</p>
    <label>流程名称<input className="field" value={draft.name} maxLength={80} onChange={e => set({ ...draft, name: e.target.value })}/></label>
    {!initial.id && <label>流程类型<select className="field" value={draft.kind} onChange={e => set({ ...draft, kind: e.target.value as Playbook["kind"] })}>
      <option value="review">只读检查</option><option value="visual">截图改稿</option>
    </select></label>}
    {fields.map(([k, name]) => <label key={k}>{name}<textarea className="field" rows={k === "steps" ? 3 : 2} maxLength={2000} value={draft[k]} onChange={e => set({ ...draft, [k]: e.target.value })}/></label>)}
    <label>适用范围<select className="field" disabled={!!initial.id || !initial.workspaceId} value={local ? "all" : "here"} onChange={e => { setLocal(e.target.value === "all"); setConfirm(false); }}>
      <option value="here">仅当前项目</option><option value="all">本机所有项目</option>
    </select></label>
    {local && <label className="pb-check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)}/>已核对上方全部内容，可跨项目使用，不含项目私有信息</label>}
    <footer><button type="button" className="btn-ghost" onClick={back}>取消</button><button type="button" className="btn-primary" disabled={local && !confirm}
      onClick={() => save({ ...draft, workspaceId: local ? undefined : initial.workspaceId })}>确认保存 v{draft.version + 1}</button></footer>
  </>;
}

function Practices({ link, scope, data, run, update, projects }: { link: HostLink; scope: PlaybookScope; data: PlaybookLibrary; run: Run; update(d: PlaybookLibrary): void; projects: Workspace[] }) {
  const [copy, transfer] = useState<{ rule: Practice; destination: string; text: string; revision?: string; applied?: boolean }>();
  const [edit, set] = useState<{ rule?: Practice; personal: boolean; text: string; enabled: boolean; candidate?: ReturnCheck }>();
  function save() {
    if (!edit) return;
    run(async () => {
      const { rule, personal, enabled, text, candidate } = edit;
      update(await call(link, "POST /api/playbooks/practice", {}, { ...scope, text, personal, enabled, candidate, id: rule?.id, revision: data.revision }));
      set(undefined);
    });
  }
  if (copy) return <div className="pb-card">
    <strong>跨项目复用经验</strong>
    <p>来源原文 · {copy.rule.text}</p>
    <label>目标项目<select className="field" disabled={!!copy.revision} value={copy.destination} onChange={e => transfer({ ...copy, destination: e.target.value })}>
      <option value="">请选择另一项目</option>{projects.filter(p => p.id !== scope.workspaceId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <label>只填写可复用的内容<textarea className="field" disabled={!!copy.revision} value={copy.text} rows={3} onChange={e => transfer({ ...copy, text: e.target.value })}/></label>
    {copy.applied ? <p role="status">已写入目标项目，来源经验保持不变。</p> : copy.revision && <p>仅将上面填写的文字写入目标项目。请确认不含私有信息，原文和退回记录不随之复制。</p>}
    <footer>
      <button type="button" className="btn-ghost" onClick={() => transfer(undefined)}>{copy.applied ? "完成" : "取消"}</button>
      {!copy.applied && <button type="button" className="btn-primary" disabled={!copy.destination || !copy.text.trim()} onClick={() => run(async () => {
        const result = await call(link, "POST /api/playbooks/copy", {}, { ...scope, id: copy.rule.id, destination: copy.destination, text: copy.text, revision: copy.revision });
        transfer({ ...copy, text: result.text, revision: result.revision, applied: result.applied });
      })}>{copy.revision ? "确认写入目标项目" : "预览目标内容"}</button>}
    </footer>
  </div>;
  if (edit) return <div className="pb-card">
    <strong>{edit.personal ? "个人偏好 · 仅本机此项目和机器人" : "项目经验 · 将同步到该机器人的工程笔记"}</strong>
    {edit.rule && <p>原文 · {edit.rule.text}</p>}
    {edit.candidate && <p>关联退回 · {edit.candidate.text}（{edit.candidate.count} 次）</p>}
    <label>经验内容<textarea className="field" rows={3} maxLength={1500} value={edit.text} onChange={e => set({ ...edit, text: e.target.value })}/></label>
    <label className="pb-check"><input type="checkbox" checked={edit.enabled} onChange={e => set({ ...edit, enabled: e.target.checked })}/>启用</label>
    <footer><button type="button" className="btn-ghost" onClick={() => set(undefined)}>取消</button><button type="button" className="btn-primary" onClick={save}>确认保存经验</button></footer>
  </div>;
  return <>
    <small>个人偏好仅用于本机当前项目和机器人的流程。项目经验写入该机器人的工程笔记。跨项目使用需在档案中另行确认通用经验。</small>
    <div className="pb-actions">{[false, true].map(personal => <button type="button" key={String(personal)} className="btn-ghost" onClick={() => set({ text: "", personal, enabled: true })}>{personal ? "新增个人偏好" : "新增项目经验"}</button>)}</div>
    {data.candidates.map(c => <article key={c.text} className="pb-card"><small>已退回 {c.count} 次 · 任务 {c.taskId.slice(-8)}</small><p>{c.text}</p>
      <button type="button" className="link-btn" onClick={() => set({ text: "", candidate: c, personal: false, enabled: true })}>整理为候选检查项</button></article>)}
    {data.rules.map(r => <article className="pb-card" key={r.id}>
      <small>{r.personal ? "个人偏好" : "项目经验"} · {r.source} · v{r.history.length + 1} · {r.enabled ? "已启用" : "已停用"}</small>
      <p>{r.text}</p><small>{r.last ? "最近交办 · " + r.last.task + " · " + when(r.last.at) : "暂无流程使用记录"}</small>
      {r.reason && <p>关联退回 · {r.reason.text}（{r.reason.count} 次）</p>}
      <div className="pb-actions"><button type="button" className="link-btn" onClick={() => set({ ...r, rule: r })}>更正</button>
        {!r.personal && r.enabled && projects.length > 1 && <button type="button" className="link-btn" onClick={() => transfer({ rule: r, text: "", destination: "" })}>跨项目复用</button>}
        <button type="button" className="link-btn" onClick={() => set({ ...r, rule: r, enabled: !r.enabled })}>{r.enabled ? "停用" : "恢复"}</button>
        {!!r.history.length && <details><summary>历史版本</summary>{r.history.map((v, i) => <p key={i}>{when(v.at)} · {v.text} <button type="button" className="link-btn" onClick={() => set({ ...r, ...v, rule: r })}>回退到 v{r.history.length - i}</button></p>)}</details>}
      </div>
    </article>)}
  </>;
}

function Start({ link, scope, data, book, run, back }: { link: HostLink; scope: PlaybookScope; data: PlaybookLibrary; book: Playbook; run: Run; back(): void }) {
  const [operationId] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(book.name);
  const [target, setTarget] = useState("");
  const [changes, setChanges] = useState("");
  const [keep, setKeep] = useState("");
  const [attachments, images] = useState<string[]>([]);
  const [skip, exclude] = useState<string[]>([]);
  const [plan, preview] = useState<PlaybookPlan>();
  const [receipt, done] = useState<BotWorkStartReceipt>();
  const visual = book.kind === "visual";
  const request = { ...scope, id: book.id, version: book.version, title, target, changes, keep, attachments, skip, operationId };
  const ready = plan && !plan.issues.length;
  if (receipt) return <div role="status" className="pb-card"><strong>已建立任务 · {title}</strong>
    <p>{receipt.status || (receipt.state && receipt.state !== "delivered" ? "送达情况请在工作清单核对" : "要求已送达")}</p>
    <small>任务 {receipt.taskId}</small><button type="button" className="btn-primary" onClick={back}>完成</button></div>;
  return <>
    <strong>{book.name} · v{book.version}</strong>
    <div className="pb-images">{attachments.map((a, i) => <button type="button" key={a} disabled={!!ready} onClick={() => { images(attachments.filter(v => v !== a)); preview(undefined); }}>
      <img src={attachmentUrl(link, a)} alt={"图 " + (i + 1)}/>{!ready && "移除图 " + (i + 1)}</button>)}</div>
    {ready ? <>
      <b>{plan.permission}</b><pre>{plan.text}</pre>
      <small>将创建独立任务。仅发送上方本次材料和要求，旧附件、历史授权和原会话消息不随流程转交。</small>
    </> : <>
      <div className="pb-card"><b>本次材料</b>　{book.materials}<p>{book.inputs}</p>
        <small>{visual ? "需要可修改项目的机器人" : "强制只读，不写文件和暂存区"} · 旧材料不会自动带入</small></div>
      <label>新任务标题<input className="field" maxLength={100} value={title} onChange={e => setTitle(e.target.value)}/></label>
      <label>{visual ? "目标界面" : "待审任务"}<input className="field" value={target} maxLength={2000} onChange={e => setTarget(e.target.value)}/></label>
      <label>{visual ? "改动要求" : "待审范围或基准"}<textarea className="field" rows={3} maxLength={2000} value={changes} onChange={e => setChanges(e.target.value)}/></label>
      {visual && <label>保持不变<input className="field" value={keep} placeholder="没有请填无" maxLength={2000} onChange={e => setKeep(e.target.value)}/></label>}
      <label>添加本次图片<input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => {
        const files = Array.from(e.target.files ?? []); e.target.value = "";
        run(async () => {
          if (files.length + attachments.length > 10 || files.some(f => !attachable(f))) throw new Error("一次最多 10 张支持的图片，请检查大小和格式。");
          const fresh = [];
          for (const f of files) fresh.push((await uploadAttachment(link, f)).id);
          images([...attachments, ...fresh]); preview(undefined);
        });
      }}/></label>
      {data.rules.some(r => r.enabled) && <div className="pb-card"><b>本次使用的经验</b>
        {data.rules.filter(r => r.enabled).map(r => <label className="pb-check" key={r.id} data-conflict={plan?.conflicts.includes(r.id)}>
          <input type="checkbox" checked={!skip.includes(r.id)} onChange={() => { exclude(skip.includes(r.id) ? skip.filter(s => s !== r.id) : [...skip, r.id]); preview(undefined); }}/>
          {plan?.conflicts.includes(r.id) && "可能冲突 · "}{r.text} <small>{r.source}</small>
        </label>)}</div>}
      {plan?.issues.map(item => <div key={item} role="alert" className="form-error">{item}</div>)}
    </>}
    <footer>
      <button type="button" className="btn-ghost" onClick={back}>取消</button>
      {ready && <button type="button" className="btn-ghost" onClick={() => preview(undefined)}>重新编辑</button>}
      <button type="button" className="btn-primary" onClick={() => run(async () => {
        if (ready) done(await call(link, "POST /api/playbooks/run", {}, { ...request, revision: plan.revision }));
        else preview(await call(link, "POST /api/playbooks/plan", {}, request));
      })}>{ready ? "确认交办" : "预览本次流程"}</button>
    </footer>
  </>;
}

function Dialog({ link, botId, workspaceId, taskId, resultId, profile, close }: Props & { close(): void }) {
  const [bots, setBots] = useState<StudioBot[]>([]);
  const [projects, setProjects] = useState<Workspace[]>([]);
  const [scope, setScope] = useState<PlaybookScope>({ workspaceId: "", botId: "" });
  const [data, setData] = useState<PlaybookLibrary>();
  const [editing, edit] = useState<Playbook>();
  const [trace, setTrace] = useState<PlaybookTrace>();
  const [active, start] = useState<Playbook>();
  const [rules, practices] = useState(!!profile);
  const [busy, block] = useState(false);
  const [error, fail] = useState("");
  const [status, report] = useState("");
  const run: Run = async fn => {
    if (busy) return;
    block(true); fail(""); report("");
    try { await fn(); } catch (e) { fail(message(e)); } finally { block(false); }
  };
  useEffect(() => {
    let live = true;
    run(async () => {
      if (taskId && resultId) {
        const value = await call(link, "POST /api/playbooks/draft", {}, { taskId, resultId });
        if (live) { edit(value.draft); setTrace(value.trace); }
      }
      const [state, all] = await Promise.all([call(link, "GET /api/state", {}), call(link, "GET /api/bots", {})]);
      if (!live) return;
      const list = projectWorkspaces(state.workspaces);
      const selected = all.find(b => b.id === botId);
      const initial = state.tasks.find(t => t.id === taskId)?.workspaceId ?? workspaceId ?? selected?.workspaceId;
      setProjects(list); setBots(all);
      setScope({ botId: selected?.id ?? "", workspaceId: list.find(w => w.id === initial)?.id ?? "" });
    });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    setData(undefined);
    if (scope.workspaceId && scope.botId) void call(link, "POST /api/playbooks/library", {}, scope)
      .then(d => { if (live) setData(d); }, e => { if (live) fail(message(e)); });
    return () => { live = false; };
  }, [link, scope]);
  const project = projects.find(w => w.id === scope.workspaceId);
  const selected = bots.find(b => b.id === scope.botId);
  const title = editing ? "保存流程" : active ? "按流程交办" : "流程与经验";
  return <Modal portal label={title} busy={busy} onClose={close} backdropClassName="pb-layer" className="pb-modal">
    <header><strong>{title}</strong>{active && <small>{project?.name} · {selected?.name}</small>}<button type="button" className="btn-ghost small" onClick={close} disabled={busy}>关闭</button></header>
    {busy && <small role="status">正在处理，请稍候…</small>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {status && <div role="status">{status}</div>}
    <div className="pb-scroll"><fieldset disabled={busy} aria-busy={busy}>
      {editing ? <Editor initial={editing} trace={trace} back={resultId ? close : () => edit(undefined)} save={draft => run(async () => {
        const book = await call(link, "POST /api/playbooks/save", {}, { draft, confirmedLocal: !draft.workspaceId });
        report("已保存 " + book.name + " · v" + book.version);
        edit(undefined); setTrace(undefined); setScope({ ...scope });
      })}/> : active && data ?
        <Start link={link} scope={scope} data={data} book={active} run={run} back={() => { start(undefined); setScope({ ...scope }); }}/> : <>
        <div className="pb-scope">
          <label>执行项目<select className="field" value={scope.workspaceId} onChange={e => { fail(""); setScope({ ...scope, workspaceId: e.target.value }); }}>
            <option value="">请选择项目</option>{projects.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
          </select></label>
          <label>执行机器人<select className="field" value={scope.botId} disabled={!!botId} onChange={e => { fail(""); setScope({ ...scope, botId: e.target.value }); }}>
            <option value="">请选择机器人</option>{bots.filter(b => b.enabled || b.id === botId).map(b => <option value={b.id} key={b.id} disabled={!!project && !botCanSeeProject(b, project)}>{b.name}</option>)}
          </select></label>
        </div>
        <div className="pb-actions"><button type="button" className={rules ? "btn-ghost" : "btn-primary"} onClick={() => practices(false)}>复用流程</button><button type="button" className={rules ? "btn-primary" : "btn-ghost"} onClick={() => practices(true)}>经验档案</button></div>
        {data ? rules ? <Practices key={scope.botId + scope.workspaceId} link={link} scope={scope} data={data} run={run} update={setData} projects={projects.filter(p => !!selected && botCanSeeProject(selected, p))}/> :
          data.books.map(b => {
            const preset = b.id === b.kind;
            return <article className="pb-card" key={b.id}>
              <strong>{b.name}</strong> <small>{preset ? "预设" : (b.workspaceId ? "当前项目" : "本机通用") + " · v" + b.version}</small>
              <p>{b.inputs}</p>
              <div className="pb-actions"><button type="button" className="btn-primary small" onClick={() => start(b)}>使用流程</button>
                <button type="button" className="btn-ghost small" onClick={() => edit(preset ? { ...b, id: "", version: 0, workspaceId: scope.workspaceId } : b)}>{preset ? "另存为流程" : "编辑流程"}</button></div>
            </article>;
          }) : !error && <small>{scope.workspaceId && scope.botId ? "正在读取…" : "选择本次执行的项目和机器人，查看适用的流程与经验。"}</small>}
      </>}
    </fieldset></div>
  </Modal>;
}

export function Playbooks(props: Props) {
  const [open, set] = useState(false);
  const label = props.label ?? (props.resultId ? "下次也这样做" : props.profile ? "经验档案" : "流程");
  return <>
    <button type="button" className="btn-ghost small pb-open" title={label} onClick={() => set(true)}>{label}</button>
    {open && <Dialog {...props} close={() => set(false)}/>}
  </>;
}
