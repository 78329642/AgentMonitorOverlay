import { useState } from "react";
import type { SelectionResult, Task, TaskPatchPart, TaskRehearsal } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { Modal } from "../lib/Modal.js";
import { inAmo } from "../lib/where.js";
import "./reviewBoard.css";

const labels = { mine: "本任务匹配", overlap: "重叠待核对", unknown: "来源不明", staged: "已有暂存", unstaged: "未暂存", other: "其他任务", stale: "已过期", missing: "缺少依据", record: "本任务记录" };

export function Rehearsal({ link, workspaceId, worktree, tasks, sessionTask }: {
  link: HostLink; workspaceId: string; worktree?: string; tasks: Task[]; sessionTask?: string | null;
}) {
  const [open, show] = useState(false);
  const [task, select] = useState("");
  const [result, set] = useState<TaskRehearsal>();
  const [busy, block] = useState(false);
  const [error, fail] = useState("");
  const [tab, view] = useState<TaskPatchPart["status"]>("mine");
  const available = tasks.filter(t => t.workspaceId === workspaceId && !t.archivedAt && !t.remote && !t.botId);
  const [chosen, choose] = useState<string[]>([]);
  const [message, describe] = useState("");
  const [preview, display] = useState<SelectionResult>();
  const selected = result?.parts.flatMap(p => p.selectable && chosen.includes(p.selectable) ? [p.selectable] : []) ?? [];
  const groups = new Map<string, { title:string; ids:string[] }>();
  for (const p of result?.parts ?? []) if (p.selectable && p.sources[0]) {
    const s = p.sources[0];
    const group = groups.get(s.taskId) ?? { title: s.title, ids: [] };
    group.ids.push(p.selectable);
    groups.set(s.taskId,group);
  }
  async function prepare(confirm?: string) {
    if (!result?.revision || busy) return;
    block(true); fail("");
    try {
      const receipt = await call(link, "POST /api/workspaces/:id/git/selection", { id: workspaceId },
        { task, worktree, revision: result.revision, selected, message, confirm });
      display(receipt);
      if (receipt.commit) { choose([]); describe(""); }
    } catch (e) {
      fail((e instanceof Error ? e.message : String(e)) + " 已保留选择，请检查本地历史后重新预演。");
      set(undefined); display(undefined);
    } finally { block(false); }
  }
  async function read() {
    display(undefined);
    block(true); fail(""); set(undefined);
    try {
      const r = await call(link, "GET /api/workspaces/:id/git/rehearsal", { id: workspaceId }, undefined, { task, ...(worktree ? { worktree } : {}) });
      set(r);
      if (r.unchanged) choose(old => old.filter(id => r.parts.some(p => p.selectable === id)));
      view(r.parts.some(p => p.status === "mine") ? "mine" : r.parts.find(p => p.status === "overlap")?.status ?? r.parts[0]?.status ?? "mine");
    } catch (e) { fail(e instanceof Error ? e.message : String(e)); }
    finally { block(false); }
  }
  return <>
    <button type="button" className="btn-ghost small rb-open" onClick={() => { show(true); set(undefined); fail(""); select(available.find(t => t.id === sessionTask)?.id ?? ""); }}>按任务预演</button>
    {open && <Modal portal busy={busy} label="按任务预演" onClose={() => show(false)} className="rb-modal rb-git" backdropClassName="rb-layer">
      <header><strong>按任务预演</strong><small>预演只读 · 确认后仅在本地提交所选片段</small>
        <button type="button" disabled={busy} className="btn-ghost" onClick={() => show(false)}>关闭</button></header>
      {!available.length ? <p>当前项目没有可用的本地任务，请在 Studio 中打开相应项目。</p> : <div className="rb-line">
        <select className="field" aria-label="预演任务" disabled={busy} value={task} onChange={e => { select(e.target.value); set(undefined); fail(""); choose([]); describe(""); display(undefined); }}>
          <option value="">选择任务</option>{available.map(t => <option key={t.id} value={t.id}>{t.title} · {t.id.slice(-8)}</option>)}
        </select>
        <button type="button" className="btn-primary" disabled={!task || busy} onClick={() => void read()}>{busy ? "核对中…" : "只读预演"}</button>
      </div>}
      {error && <div role="alert" className="form-error">{error}</div>}
      {result && <>
        <small>{result.root} · {result.branch} · HEAD {result.head.slice(0, 12)}</small>
        {!result.unchanged ? <p role="alert">预演期间版本或文件发生变化，已舍弃结果，请重新预演。</p> : <>
          {!preview?.commit && <div role="status">预演前后 HEAD、暂存区和工作区一致。片段匹配按 HEAD 位置、原文和改后内容核对，仅作为归属依据。</div>}
          {preview ? <>
            {preview.commit ? <strong role="status">已提交 {preview.commit} · {preview.verified ? "原暂存与未选工作已核对" : "复核时状态有变化，请检查本地历史与暂存，勿重复提交"}</strong> :
              <div className="rb-line"><strong>将提交 {selected.length} 段 · {message}</strong>
              <button className="btn-ghost" disabled={busy} onClick={() => display(undefined)}>返回修改</button>
              <button className="btn-primary" disabled={busy} onClick={() => void prepare(preview.token)}>确认仅提交所选片段</button></div>}
            <div className="rb-patches">
              <p>{[...groups.values()].filter(g => g.ids.some(id => selected.includes(id))).map(g => g.title).join("、")}</p>
              <strong>已有暂存 {result.parts.filter(p => p.status === "staged").length} 段 · 全部保留</strong>
              <pre>{preview.patch}</pre>
              {(["将保留", "需核对"] as const).map((label, i) => <section key={label}><h3>{label} · 不进入本次提交</h3>
                {result.parts.filter(p => (i ? ["unknown","overlap","missing","stale"] : ["mine","other","staged"]).includes(p.status) && !selected.includes(p.selectable ?? "")).map((p, j) =>
                  <details key={j}><summary>{labels[p.status]} · {p.path} · {p.line}</summary><pre>{p.patch}</pre></details>)}</section>)}
            </div>
          </> : <>
          {result.revision && <div className="rb-line"><input className="field" placeholder="本地提交说明" value={message} onChange={e => describe(e.target.value)} disabled={busy}/>
            <button className="btn-primary" disabled={busy || !selected.length || !message.trim()} onClick={() => void prepare()}>核对所选 {selected.length} 段</button>
            <small>已有暂存 {result.parts.filter(p => p.status === "staged").length} 段将保留 · 仅可勾选能安全分离的片段</small></div>}
          {!!groups.size && <details><summary>按任务勾选可分离片段 · {groups.size} 项</summary><div className="rb-line">
            {[...groups].map(([id,g]) => <label key={id}><input type="checkbox" disabled={busy} checked={g.ids.every(k => selected.includes(k))}
              onChange={e => { choose(e.target.checked ? [...new Set([...selected,...g.ids])] : selected.filter(k => !g.ids.includes(k))); view(id === task ? "mine" : "other"); }}/>
              {g.title} · {id.slice(-8)} · 已选 {g.ids.filter(k => selected.includes(k)).length}/{g.ids.length}</label>)}
          </div></details>}
          <nav className="rb-line">{(Object.keys(labels) as Array<keyof typeof labels>).map(key =>
            <button type="button" key={key} aria-pressed={key === tab} className="btn-ghost small" onClick={() => view(key)}>{labels[key]} {result.parts.filter(p => p.status === key).length}</button>)}</nav>
          <div className="rb-patches">{result.parts.filter(p => p.status === tab).map((p, i) => <article key={i}>
            {p.selectable && <label><input type="checkbox" disabled={busy} checked={selected.includes(p.selectable)} onChange={e => choose(e.target.checked ? [...selected, p.selectable!] : selected.filter(x => x !== p.selectable))}/>将提交 </label>}
            <b>{p.path}{p.line ? " · 基准行 " + p.line : ""}</b>
            {p.sources.map((s, j) => <button key={j} type="button" className="link-btn" disabled={!inAmo() || !window.amo?.openInWorkbench}
              onClick={() => void window.amo?.openInWorkbench?.({ taskId: s.taskId, sessionId: s.sessionId })}>{s.title} · {s.itemId.slice(-8)} ↗</button>)}
            <pre>{p.patch}</pre></article>)}
            {!result.parts.some(p => p.status === tab) && <p>没有此类片段。</p>}
          </div>
          </>}
        </>}
      </>}
    </Modal>}
  </>;
}
