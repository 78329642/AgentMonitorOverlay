import { useEffect, useRef, useState } from "react";
import type { StudioBot, Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { learnedChanges } from "./growthModel.js";
import "./botGrowth.css";

type Props = {
  bot: StudioBot; link: HostLink; onBusy(b: boolean): void; live: boolean; seed?: string; workspaces: readonly Workspace[];
};
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function MemoryAppend({ bot, seed, link, onBusy, live, workspaces }: Props) {
  const [base, setBase] = useState(bot);
  const [workspaceId, setWorkspace] = useState("");
  const [note, setNote] = useState<string | null>();
  const project = workspaces.find(w => w.id === workspaceId);
  const [text, setText] = useState(seed ?? "");
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState(false);
  const [info, setInfo] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    async function load() {
      const notes = await call(link, "GET /api/bots/:id/project-notes", { id: base.id });
      const existing = notes.some(n => n.workspaceId === workspaceId);
      const value = existing ? (await call(link, "GET /api/bots/:id/project-notes/:workspaceId", { id: base.id, workspaceId })).text : null;
      if (active) setNote(value);
    }
    void load().catch(e => { if (active) setInfo(message(e)); });
    return () => { active = false; };
  }, [workspaceId, base.id, link.url, link.token]);
  const original = workspaceId ? note ?? "" : base.memory;
  const update = learnedChanges({ ...base, memory: original }, "", text.trim() && [source.trim() && "来源 · " + source.trim(), text.trim()].filter(Boolean).join("\n"));
  const memory = update.changes.memory;
  const valid = memory && memory.length <= 32000 && (!workspaceId || (project && note !== undefined));
  async function save() {
    if (!valid || !memory || !live || pending.current || !preview) return;
    pending.current = true; onBusy(true);
    try {
      if (workspaceId) {
        if (note === undefined) return;
        await call(link, "PUT /api/bots/:id/project-notes/:workspaceId", { id: base.id, workspaceId }, { text: memory, expected: note });
        setNote(memory);
      } else setBase(await call(link, "PUT /api/bots/:id", { id: base.id }, update));
      setText(""); setSource(""); setPreview(false); setInfo(workspaceId ? "已追加到工程笔记。" : "已追加到长期记忆。");
    } catch (e) { setInfo(message(e)); }
    finally { pending.current = false; onBusy(false); }
  }
  return <div className="bot-growth"><div className="growth-field">
    <strong>{base.name} · 保存范围</strong>
    <select aria-label="记忆范围" className="field" value={workspaceId} disabled={preview} onChange={event => { setWorkspace(event.target.value); setNote(undefined); setInfo(""); }}>
      <option value="">机器人长期记忆</option>
      {workspaces.map(w => <option key={w.id} value={w.id}>工程笔记 · {w.name}</option>)}
    </select>
    <p>{workspaceId ? "只追加到该机器人在所选工程的笔记，仅用于这个工程的任务。" : "保存后可能用于该机器人的其他项目。不要写入密钥或仅适用于当前任务的指令。"}</p>
    <details><summary>{workspaceId && note === undefined ? "等待工程笔记" : "已有记忆 · " + original.length + " 字"}</summary><div className="growth-preview">{original || "暂无记忆"}</div></details>
    {preview ? <><strong>保存后的全文</strong><div className="growth-preview">{memory}</div>
      <div className="growth-row"><button type="button" className="btn-ghost" disabled={pending.current} onClick={() => setPreview(false)}>返回编辑</button>
        <button type="button" className="btn-primary" disabled={!live || pending.current || !valid} onClick={() => void save()}>确认追加记忆</button></div></> :
      <><input className="field" placeholder="来源（可选）" aria-label="记忆来源" maxLength={250} value={source} onChange={e => setSource(e.target.value)} />
        <textarea className="field" rows={4} aria-label="新增记忆" placeholder="粘贴或拖入文字，保存前请核对内容" value={text} onChange={e => { setText(e.target.value); setInfo(""); }} />
        <div className="growth-row growth-actions"><small>{memory?.length ?? original.length} / 32000 字</small>
          <button type="button" className="btn-primary" disabled={!valid} onClick={() => setPreview(true)}>预览记忆</button></div></>}
    {info && <p role="status">{info}</p>}
  </div></div>;
}
