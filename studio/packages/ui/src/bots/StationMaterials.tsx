import { Inbox, Layers } from "lucide-react";
import { useState } from "react";
import type { StudioBot } from "@amo-studio/protocol";
import type { BotActionProps } from "./BotActions.js";
import { QuickAssignment } from "./AssignmentPreview.js";

type Material = { id: string; name: string; text: string };
type Props = Pick<BotActionProps, "context" | "live"> & { bot: StudioBot; onClose(): void; onRemember?(text: string): void };

// 资料只在当前窗口暂存，不把粘贴内容写入本机存储或自动发给模型。
const collections = new Map<string, Material[]>();
export const materialCount = (botId: string) => collections.get(botId)?.length ?? 0;
export function StationMaterials({ bot, context, live, onClose, onRemember }: Props) {
  const [rows, setRows] = useState(() => collections.get(bot.id) ?? []);
  const [assign, setAssign] = useState<Material>();
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  function update(next: Material[]) {
    setRows(next);
    if (next.length) collections.set(bot.id, next);
    else collections.delete(bot.id);
  }
  function add() {
    if (!text.trim()) return;
    update([{ id: crypto.randomUUID(), name: name.trim() || text.trim().slice(0, 32), text: text.trim() }, ...rows]);
    setName(""); setText("");
  }
  return <section className="station-materials" aria-label="资料收集">
    <div className="station-collect"><h3><Inbox />收集资料</h3>
      <label>资料名称（可选）<input className="field" aria-label="资料名称" placeholder="资料名称（可选）" maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>资料内容<textarea className="field" aria-label="资料内容" placeholder="粘贴文字、链接，或拖入文件收集文件名" rows={4} value={text}
        onChange={e => setText(e.target.value)} onDragOver={e => e.preventDefault()} onDrop={e => {
          e.preventDefault();
          const value = Array.from(e.dataTransfer.files, file => file.name).join("\n") || e.dataTransfer.getData("text/plain") || e.dataTransfer.getData("text/uri-list");
          if (value) setText(previous => [previous, value].filter(Boolean).join("\n"));
        }} /></label>
      <div className="growth-row growth-actions">
        <small className="settings-hint">仅在当前窗口暂存，刷新或退出后清空。</small>
        <button type="button" className="btn-primary small" disabled={!text.trim()} onClick={add}>加入资料收集</button>
      </div>
    </div>
    <div className="station-collection"><h3><Layers />已收集 · {rows.length}</h3>
      {!rows.length && <p className="settings-hint">还没有资料。加入后可以带入聊天{onRemember ? "或存入记忆" : ""}。</p>}
      {rows.map(row => <div key={row.id} className="station-material">
        <details open><summary>{row.name}</summary><p>{row.text}</p></details>
        <button type="button" className="link-btn" disabled={!bot.enabled || !live} onClick={() => {
          onClose();
          context.setView({ kind: "bots", botId: bot.id, chat: "new", initialText: row.text, nav: Date.now() });
        }}>带入聊天</button>
        <button type="button" className="link-btn" disabled={!live || !bot.enabled || row.text.length > 20000}
          title={row.text.length > 20000 ? "交办内容不能超过 20,000 字" : "先预览选中资料和目标项目"} onClick={() => setAssign(row)}>交办任务</button>
        {onRemember && <button type="button" className="link-btn" onClick={() => onRemember(row.text)}>存入记忆</button>}
        <button type="button" className="link-btn" onClick={() => update(rows.filter(item => item.id !== row.id))}>移除</button>
      </div>)}
    </div>
    {assign && <QuickAssignment link={context.link} bot={bot} state={context.state} message={{ text: assign.text, ids: [] }} scope={"material:" + bot.id + ":" + assign.id}
      onClose={() => setAssign(undefined)} onDone={() => setAssign(undefined)}/>}
  </section>;
}
