import { useContext, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, SquarePlus, X } from "lucide-react";
import { topicWorkspaceIds } from "@amo-studio/protocol";
import { call } from "../host/client.js";
import { showToast } from "../lib/toast.js";
import { WorkThread } from "./WorkThread.js";
import "./assignWork.css";

type Target = { workspaceId: string; topicId?: string };
type Work = NonNullable<React.ContextType<typeof WorkThread>>;

function destinations(work: Work) {
  const projects = work.projects ?? [];
  const available = new Map(projects.map(p => [p.id, p]));
  const fallback = available.get(work.defaultProject ?? "") ?? (projects.length === 1 ? projects[0] : undefined);
  return [
    ...work.topics.filter(t => !t.archivedAt).map(t => {
      const ids = topicWorkspaceIds(t, work.tasks, work.workspaces);
      const project = ids.length ? available.get(ids.find(id => available.has(id)) ?? "") : fallback;
      return { name: t.title, topicId: t.id, project };
    }),
    ...projects.map(project => ({ name: project.name, topicId: undefined, project })),
  ];
}

function Destination({ work, anchor, initial, close }: { work: Work; anchor: RefObject<HTMLSpanElement | null>; initial?: Target; close(target?: Target, restoreFocus?: boolean): void }) {
  const panel = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(initial);
  const choices = destinations(work);
  const selected = choices.find(c => c.project && c.project.id === picked?.workspaceId && c.topicId === picked?.topicId);
  useLayoutEffect(() => {
    const node = panel.current!;
    const chip = anchor.current!;
    function place() {
      const rect = chip.getBoundingClientRect();
      node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + "px";
      node.style.bottom = innerHeight - rect.top + 9 + "px";
      node.style.maxHeight = Math.max(80, rect.top - 17) + "px";
    }
    function outside(e: PointerEvent) {
      if (!node.contains(e.target as Node) && !chip.contains(e.target as Node)) close(undefined, false);
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(chip);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [anchor, close]);
  useLayoutEffect(() => {
    const node = panel.current!;
    (node.querySelector<HTMLInputElement>("input:checked") ?? node.querySelector<HTMLInputElement>("input:enabled") ?? node).focus({ preventScroll: true });
    node.querySelector("input:checked")?.closest("label")?.scrollIntoView({ block: "nearest" });
  }, []);
  return createPortal(<div ref={panel} role="dialog" tabIndex={-1} className="assign-popup" aria-label="创建任务"
    onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape") close(); }}>
    <header><b>创建任务</b><small>专题或项目 · 单选</small></header>
    <div className="assign-options" role="radiogroup" aria-label="任务归属">
      {choices.map(c => <label key={c.topicId ?? c.project!.id} title={c.project ? c.name : "没有可用的执行项目，请检查专题关联和机器人工作范围"}>
        <input type="radio" name="assign-destination" disabled={!c.project} checked={selected === c}
          onChange={() => setPicked({ workspaceId: c.project!.id, ...(c.topicId ? { topicId: c.topicId } : {}) })}/>
        <small data-topic={!!c.topicId}>{c.topicId ? "专题" : "项目"}</small><span>{c.name}</span>
        {!c.project ? <small>无可用项目</small> : selected === c && <Check size={15}/>}
      </label>)}
      {!choices.length && <small>暂无可用专题或项目</small>}
    </div>
    <footer><small>{selected ? selected.topicId ? "执行项目 · " + selected.project?.name : selected.name : "尚未选择"}</small>
      <button type="button" className="btn-ghost small" onClick={() => close()}>取消</button>
      <button type="button" className="btn-primary small" disabled={!selected} onClick={() => close(picked)}>确认</button>
    </footer>
  </div>, document.body);
}

export function useAssignWork(focus: () => void) {
  const work = useContext(WorkThread);
  const scope = JSON.stringify([work?.botId, work?.sessionId]);
  const [selection, setSelection] = useState<{ scope: string; target?: Target }>();
  const [picker, setPicker] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const target = selection?.scope === scope ? selection.target : undefined;
  const project = work?.projects?.find(p => p.id === target?.workspaceId);
  const topic = work?.topics.find(t => t.id === target?.topicId && !t.archivedAt);
  const anchor = useRef<HTMLSpanElement>(null);
  const active = selection?.scope === scope;
  const open = picker === scope;
  const valid = !!work?.enabled && !!project && (!target?.topicId || !!topic);
  const label = valid ? topic ? "专题 · " + topic.title : "项目 · " + project.name : "选择专题或项目";
  function select() {
    if (pending.current) return;
    if (active) setPicker(scope);
    else { setSelection({ scope }); requestAnimationFrame(focus); }
  }
  function close(next?: Target, restoreFocus = true) {
    if (next) setSelection({ scope, target: next });
    setPicker(undefined);
    if (restoreFocus) requestAnimationFrame(focus);
  }
  async function send(text: string, attachments: string[]) {
    if (pending.current) return false;
    if (!work?.enabled || !project || !target || target.topicId && !topic) throw new Error("请重新选择可用的项目或专题。");
    const title = Array.from(text.trim().split(/\r?\n/, 1)[0]!).slice(0, 60).join("").slice(0, 100);
    if (!title) throw new Error("请先输入任务要求。");
    const body = { ...target, sessionId: work.sessionId, title, text, attachments };
    const key = JSON.stringify(body);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    pending.current = true;
    setBusy(true);
    try {
      const result = await call(work.link, "POST /api/bots/:id/work/start", { id: work.botId }, { ...body, operationId: attempt.current.id });
      attempt.current = null;
      setSelection(undefined);
      work.reload();
      showToast({ text: result.startupFailed ? "任务已创建，启动失败。请打开原任务检查。" : "已创建任务 · " + title });
      return true;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const tag = active && <span ref={anchor} className="assign-chip" data-invalid={!valid}>
    <button type="button" disabled={busy} aria-label={"创建任务 · " + label} aria-expanded={open} aria-haspopup="dialog" aria-invalid={!valid}
      title={label} onClick={() => open ? close() : select()}><SquarePlus size={15}/><span>{label}</span><ChevronDown size={13}/></button>
    <button type="button" disabled={busy} aria-label="取消创建任务" onClick={() => { setSelection(undefined); close(); }}><X size={13}/></button>
  </span>;
  const dialog = open && active && work && <Destination work={work} anchor={anchor} initial={target} close={close} />;
  return { action: work?.enabled ? { name: "创建任务", description: "选择专题或项目", select } : undefined, tag, dialog, busy, active, blocked: active && (!valid || open), send };
}
