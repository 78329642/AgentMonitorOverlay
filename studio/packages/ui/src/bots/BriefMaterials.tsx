import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, ClipboardCheck, FileText, Folder, GripVertical, Image, MessageSquare, Plus, Sparkles, X } from "lucide-react";
import type { Session, Task } from "@amo-studio/protocol";
import { attachmentUrl } from "../lib/attachments.js";
import { COLUMN_NAMES } from "../lib/status.js";
import type { HostLink } from "../host/client.js";
import { materialUses, type ClassifiedMaterial } from "./briefContent.js";
import { withoutLinkSecrets } from "./botSurface.js";
import { activityIndex, type Activity } from "./watchActivity.js";

type Props = {
  link: HostLink; items: ClassifiedMaterial[]; tasks: readonly Task[]; topic: readonly Activity[];
  locked: boolean; classify: boolean; meal: boolean; collection?: string; onChange(items: ClassifiedMaterial[]): void;
};

// Freeze the progress and the quoted list together. Never add titles beyond the original 40-card limit.
export function topicSnapshot(item: ClassifiedMaterial, tasks: readonly Task[], sessions: readonly Session[]) {
  if (item.kind !== "topic" || !item.key || !item.topicCards) return { rows: [], item };
  const allowed = new Set(item.topicCards);
  const rows = activityIndex(tasks.filter(t => allowed.has(t.id)), sessions).topics.get(item.key) ?? [];
  const quoted = new Set(item.topicCards.slice(0, 40));
  const attention = rows.filter(r => r.waiting && quoted.has(r.task.id)).map(r => r.label + " · " + r.task.title);
  return { rows, item: attention.length ? { ...item, text: [item.text, "待处理", ...attention].join("\n") } : item };
}

function TopicProgress({ rows }: { rows: readonly Activity[] }) {
  const waiting = rows.filter(r => r.waiting);
  const done = rows.filter(r => !r.waiting && r.task.column === "done").length;
  const todo = rows.filter(r => !r.waiting && r.task.column === "todo").length;
  const counts = [done, rows.length - done - todo - waiting.length, todo, waiting.length];
  return <div className="brief-progress">
    <div className="brief-meter">{counts.map((n, i) => n > 0 && <span key={i} data-state={i} style={{ flex: n }}/>)}</div>
    <div className="brief-legend">{["已完成", "进行中", "待开始", "待处理"].map((label, i) =>
      !!counts[i] && <span key={label} data-state={i}>{label} {counts[i]}</span>)}<small>{rows.length} 个本地任务</small></div>
    {waiting.slice(0, 3).map(({ task, label }) => <div className="brief-wait" key={task.id}><MessageSquare size={14}/><span>{task.title || "未命名任务"}</span><strong>{label}</strong></div>)}
    {waiting.length > 3 && <small>还有 {waiting.length - 3} 项待处理</small>}
  </div>;
}

function MaterialPreview({ item, tasks, topic }: Pick<Props, "tasks" | "topic"> & { item: ClassifiedMaterial }) {
  if (item.kind === "topic" && item.topicCards) return <TopicProgress rows={topic}/>;
  if (item.kind === "task") {
    const task = tasks.find(t => t.id === item.taskId);
    const names = [task?.holderBot, ...task?.capabilityBots ?? []].flatMap(bot => bot?.name ?? []);
    return <div className="brief-card">
      {task && <strong>{COLUMN_NAMES[task.column]}</strong>}
      <p>{item.text.replace(/^AMO 任务 [^\n]*\n?/, "") || "暂无任务描述"}</p>
      {!!names.length && <small>参与机器人　{names.join("、")}</small>}
    </div>;
  }
  if (item.kind === "file" || item.kind === "error" || item.kind === "commit") {
    return <pre className={"brief-code " + item.kind} tabIndex={0}>{item.text.split("\n").map((line, i) =>
      <span key={i} className={line.startsWith("+") ? "diff-in" : line.startsWith("-") ? "diff-out" : ""}>{line || " "}</span>)}</pre>;
  }
  return <p className="brief-excerpt">{item.text}</p>;
}

function materialIcon(item: ClassifiedMaterial) {
  return item.attachmentId ? Image : item.kind === "reply" ? Sparkles : item.kind === "topic" ? Folder : item.kind === "task" ? ClipboardCheck : FileText;
}

export function BriefMaterials({ items, link, locked, tasks, topic, classify, meal, collection, onChange }: Props) {
  const [index, setIndex] = useState(0);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const dragged = useRef<number | null>(null);
  const item = items[index];
  const Icon = item ? materialIcon(item) : FileText;
  function update(change: Partial<ClassifiedMaterial>) {
    onChange(items.map((row, i) => i === index ? { ...row, ...change } : row));
  }
  function move(from: number, to: number) {
    if (locked || from === to || !items[from] || !items[to]) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
    setIndex(to);
  }
  function add() {
    if (locked || !note.trim() || items.length >= 20) return;
    const text = withoutLinkSecrets(note.trim());
    onChange([...items, { kind: "text", title: text.split("\n", 1)[0]!.slice(0, 28), text, hint: "" }]);
    setIndex(items.length);
    setNote("");
    setAdding(false);
  }
  return <div className={collection ? "brief-collection" : "brief-source"}>
    {collection && <div className="brief-list">
      <strong>{collection} · {items.length} 份</strong>
      <div className={meal ? "lab-meal brief-rows" : "brief-rows"}>{items.map((row, i) => {
        const RowIcon = materialIcon(row);
        return <div className="bot-brief-doc brief-row" key={i} data-active={i === index} draggable={!locked}
          onDragStart={e => { dragged.current = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("application/x-amo-brief-index", String(i)); }}
          onDragOver={e => { if (dragged.current !== null) e.preventDefault(); }}
          onDrop={e => { if (dragged.current !== null) { e.preventDefault(); move(dragged.current, i); dragged.current = null; } }}
          onDragEnd={() => { dragged.current = null; }}>
          <GripVertical size={15}/>
          <button className="brief-select" title={row.title} aria-pressed={i === index} onClick={() => setIndex(i)}>{meal && <RowIcon size={16}/>}<span>{row.title}</span></button>
          <button className="bot-icon-button" aria-label={"上移" + row.title} disabled={locked || !i} onClick={() => move(i, i - 1)}><ChevronUp size={15}/></button>
          <button className="bot-icon-button" aria-label={"下移" + row.title} disabled={locked || i === items.length - 1} onClick={() => move(i, i + 1)}><ChevronDown size={15}/></button>
          <button className="bot-icon-button" aria-label={"移除" + row.title} disabled={locked} onClick={() => {
            onChange(items.filter((_, at) => at !== i));
            setIndex(i < index ? index - 1 : Math.max(0, Math.min(index, items.length - 2)));
          }}><X size={15}/></button>
        </div>;
      })}</div>
      {adding ? <div className="brief-note">
        <textarea aria-label="补充资料" disabled={locked} placeholder="输入或粘贴文字" value={note} onChange={e => setNote(e.target.value)}/>
        <button className="btn-ghost" onClick={() => setAdding(false)}>收起</button>
        <button className="btn-ghost" disabled={locked || !note.trim()} onClick={add}>添加到资料</button>
      </div> : <button className="btn-ghost brief-add" disabled={locked || items.length >= 20} onClick={() => setAdding(true)}><Plus size={15}/>添加文字资料</button>}
    </div>}
    {!item ? <p className="brief-empty">添加资料后可在这里预览</p> : <div className={"brief-reference" + (collection ? "" : " bot-brief-doc")}>
      <details key={index} open={collection ? true : undefined}>
        <summary><Icon size={16}/><span>{item.title}</span><small>{item.attachmentId ? "图片附件" : item.text.length + " 字"}</small></summary>
        {!item.attachmentId && <textarea aria-label={"引用内容 " + (index + 1)} disabled={locked} value={item.text} onChange={e => update({ text: e.target.value })}/>}
        {classify && <label className="brief-use">资料用途<select aria-label={"资料用途 " + (index + 1)} disabled={locked} value={item.usage ?? materialUses[0]}
          onChange={e => update({ usage: materialUses[e.currentTarget.selectedIndex] })}>{materialUses.map(use => <option key={use}>{use}</option>)}</select></label>}
      </details>
      {item.attachmentId ? <img alt={item.title} src={attachmentUrl(link, item.attachmentId)}/> :
        <div className="brief-rendered">{collection ? <p className="brief-excerpt">{item.text}</p> : <MaterialPreview item={item} tasks={tasks} topic={topic}/>}</div>}
    </div>}
  </div>;
}
