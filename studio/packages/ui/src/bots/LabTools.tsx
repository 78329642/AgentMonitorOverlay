import { useEffect, useRef, useState } from "react";
import { acceptsBotMessages, type BotSuggestion, type ModelProfile, type Session, type StudioBot, type Task, type Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { readStoredJson, writeStoredJson } from "../lib/stored.js";
import { learnedChanges } from "./growthModel.js";
import { labNames, useLab } from "./labFlags.js";
import { editMap, groupWishes, readWishes } from "./labToolModel.js";
import { relation } from "./watchActivity.js";
import "./botGrowth.css";

type Props = {
  bot: StudioBot; tasks: readonly Task[]; sessions: readonly Session[]; bots: readonly StudioBot[];
  profiles: readonly ModelProfile[]; link: HostLink; onTask(id: string): void; onBusy(b: boolean): void; live: boolean; seed?: string; workspaces?: readonly Workspace[];
};
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function LabTools(props: Props) {
  const enabled = useLab();
  const tabs = [68, 70, 88, 90].filter(enabled);
  const [tab, choose] = useState(props.seed ? 70 : 68);
  const [busy, setBusy] = useState(false);
  const page = tabs.includes(tab) ? tab : tabs[0];
  return <section className="bot-growth" data-testid="lab-tools">
    <div className="growth-tabs">{tabs.map(n => <button key={n} className="btn-ghost" type="button" disabled={busy} aria-pressed={page === n} onClick={() => choose(n)}><small>{n}</small> {labNames[n - 62]}</button>)}</div>
    {page === 68 && <Wishes {...props} key={props.bot.id} />}
    {enabled(70) && <div hidden={page !== 70}><Vault {...props} key={props.bot.id} onBusy={b => { setBusy(b); props.onBusy(b); }} /></div>}
    {page === 88 && <Health {...props} />}
    {page === 90 && <MapView {...props} />}
    {!page && <p>工具已全部关闭。</p>}
  </section>;
}

function Wishes({ link, bots, bot, live }: Props) {
  const [all, setAll] = useState(false);
  const [rows, setRows] = useState<BotSuggestion[]>([]);
  const [info, setInfo] = useState("");
  const [version, refresh] = useState(0);
  const [draft, edit] = useState("");
  const key = "amo.lab.wishes." + bot.id;
  const [saved, setSaved] = useState(() => readWishes(readStoredJson(key)));
  const [error, fail] = useState("");
  const ids = JSON.stringify(all ? bots.map(b => b.id) : [bot.id]);
  useEffect(() => {
    let active = true;
    setRows([]);
    setInfo(live ? "正在汇总建议…" : "等待工作台连接");
    async function load() {
      const queue = JSON.parse(ids) as string[], data: BotSuggestion[] = [];
      let failed = 0;
      async function next() {
        while (active && queue.length) {
          const id = queue.shift()!;
          try { data.push(...await call(link, "GET /api/bots/:id/suggestions", { id })); }
          catch { failed++; }
        }
      }
      await Promise.all([next(), next(), next()]);
      if (active) {
        setRows(data);
        setInfo(failed ? failed + " 位机器人的建议读取失败" : data.some(row => row.status === "open") ? "" : "暂时没有待处理的机器人建议。");
      }
    }
    if (live) void load();
    return () => { active = false; };
  }, [ids, link.url, link.token, live, version]);
  function save(value: string, remove = false) {
    const prior = readWishes(readStoredJson(key));
    const next = remove ? prior.filter(s => s !== value) : [...new Set([value, ...prior])];
    writeStoredJson(key, next);
    const actual = readWishes(readStoredJson(key));
    if (JSON.stringify(next) !== JSON.stringify(actual)) { fail("本机保存失败，请检查存储空间。"); return; }
    setSaved(actual); fail("");
    if (!remove && value === draft.trim()) edit("");
  }
  return <>
    <div className="growth-row"><strong>机器人提议</strong><label><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> 汇总所有机器人</label>
      <button type="button" className="btn-ghost small" disabled={!live} onClick={() => refresh(version + 1)}>刷新</button></div>
    <p>按标题合并待处理建议。收藏只保存在本机，不会改变原建议状态。</p>
    {info && <p role="status">{info}</p>}
    {groupWishes(rows).map(group => <details key={group[0]!.id}><summary>{group[0]!.title} · {group.length} 条</summary>
      {group.map(row => <div key={row.id} className="growth-field"><b>{bots.find(b => b.id === row.botId)?.name}</b><p>{row.reason}</p><p>{row.action}</p>
        <button type="button" className="btn-ghost small" onClick={() => save(row.title + "\n" + row.action)}>收藏到{bot.name}的许愿池</button></div>)}</details>)}
    <strong>★ {bot.name}的本机愿望 · {saved.length}</strong>
    <div className="growth-row"><input className="field" aria-label="新愿望" maxLength={500} placeholder="想让它学会什么？" value={draft} onChange={e => edit(e.target.value)} />
      <button type="button" className="btn-primary" disabled={!draft.trim()} onClick={() => save(draft.trim())}>保存愿望</button></div>
    {error && <p role="alert">{error}</p>}
    {saved.map(value => <div className="growth-row growth-actions" key={value}><p style={{ whiteSpace: "pre-wrap" }}>{value}</p><button type="button" className="btn-ghost small" onClick={() => save(value, true)}>移除</button></div>)}
  </>;
}

function Vault({ bot, seed, link, onBusy, live, workspaces = [] }: Props) {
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
  return <div className="growth-field">
    <strong>{base.name} · 保存范围</strong>
    <select aria-label="记忆范围" className="field" value={workspaceId} disabled={preview} onChange={event => { setWorkspace(event.target.value); setNote(undefined); setInfo(""); }}>
      <option value="">机器人长期记忆</option>
      {workspaces.map(w => <option key={w.id} value={w.id}>工程笔记 · {w.name}</option>)}
    </select>
    <p>{workspaceId ? "只追加到该机器人在所选工程的笔记，持卡开工时按工程读取。" : "保存后可能用于该机器人的其他项目。不要写入密钥或仅适用于当前任务的指令。"}</p>
    <details><summary>{workspaceId && note === undefined ? "等待工程笔记" : "已有记忆 · " + original.length + " 字"}</summary><div className="growth-preview">{original || "暂无记忆"}</div></details>
    {preview ? <><strong>保存后的全文</strong><div className="growth-preview">{memory}</div>
      <div className="growth-row"><button type="button" className="btn-ghost" disabled={pending.current} onClick={() => setPreview(false)}>返回编辑</button>
        <button type="button" className="btn-primary" disabled={!live || pending.current || !valid} onClick={() => void save()}>确认追加记忆</button></div></> :
      <><input className="field" placeholder="来源（可选）" aria-label="记忆来源" maxLength={250} value={source} onChange={e => setSource(e.target.value)} />
        <textarea className="field" rows={4} aria-label="新增记忆" placeholder="粘贴或拖入文字，保存前请核对内容" value={text} onChange={e => { setText(e.target.value); setInfo(""); }} />
        <div className="growth-row growth-actions"><small>{memory?.length ?? original.length} / 32000 字</small>
          <button type="button" className="btn-primary" disabled={!valid} onClick={() => setPreview(true)}>预览记忆</button></div></>}
    {info && <p role="status">{info}</p>}
  </div>;
}

function Health({ bot, profiles, link, live }: Props) {
  const [result, setResult] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const profile = profiles.find(p => p.id === bot.profileId);
  async function check() {
    setBusy(true);
    const [host, catalog, mcp] = await Promise.allSettled([
      call(link, "GET /api/health"),
      call(link, "POST /api/bot-skills/catalog", {}, { profileId: bot.profileId, workspaceId: bot.workspaceId }),
      bot.workspaceId ? call(link, "GET /api/mcp/projects/:id", { id: bot.workspaceId }) : call(link, "GET /api/mcp"),
    ]);
    const report = [host.status === "fulfilled" ? "Host 已响应 · " + host.value.version : message(host.reason)];
    if (catalog.status === "fulfilled") {
      const skills = catalog.value.skills;
      const missing = bot.skills?.filter(s => !skills.some(row => row.id === s.id && !row.unavailable)) ?? [];
      report.push("技能目录可用 " + skills.filter(s => !s.unavailable).length + " 项" + (missing.length ? " · 已装备但不可用：" + missing.map(s => s.name).join("、") : ""));
      if (catalog.value.note) report.push(catalog.value.note);
    } else report.push("技能读取失败 · " + message(catalog.reason));
    if (mcp.status === "fulfilled") {
      const active = mcp.value.entries.filter(row => row.on);
      report.push((bot.workspaceId ? "项目" : "全局") + " MCP 启用 " + active.length + " 项", ...active.map(row => row.name + " · " + (row.status?.status ?? "暂无连接记录")));
    } else report.push("MCP 读取失败 · " + message(mcp.reason));
    setResult(report); setBusy(false);
  }
  return <>
    <strong>{bot.name} · {acceptsBotMessages(bot) ? "可接收消息" : "未接收消息"}</strong>
    <p>渠道 · {profile ? profile.label + (profile.unavailable ? "（不可用）" : "") : "未找到"}　模型 · {bot.model || "渠道默认"}</p>
    <p>读取 Host 响应、技能目录和 MCP 配置及上次连接记录。不会调用模型或试运行工具。</p>
    <button type="button" className="btn-primary" disabled={busy || !live} onClick={() => void check()}>{busy ? "体检中…" : "开始体检"}</button>
    <div className="growth-field" role="status">{result.map((s, i) => <p key={i}>{s}</p>)}</div>
  </>;
}

function MapView({ bot, tasks, sessions, onTask, link, live }: Props) {
  const available = new Map(tasks.filter(t => !t.remote && !t.archivedAt && (t.botId === bot.id || relation(t, bot.id))).map(t => [t.id, t]));
  const chats = sessions.filter(s => s.runtime !== "remote" && !s.archivedAt && s.taskId && available.has(s.taskId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [choice, choose] = useState("");
  const chat = chats.find(c => c.id === choice) ?? chats[0];
  const [data, update] = useState<ReturnType<typeof editMap>>([]);
  const [info, show] = useState("");
  const [revision, refresh] = useState(0);
  const id = chat?.id;
  useEffect(() => {
    let active = true;
    update([]); show(live ? "正在读取会话记录…" : "等待工作台连接");
    if (id && live) void call(link, "GET /api/sessions/:id/items", { id }).then(items => {
      if (!active) return;
      const dirs = editMap(items);
      update(dirs); show(dirs.length ? "共 " + dirs.length + " 个目录" : "会话中暂无已完成的文件编辑记录。");
    }).catch(e => { if (active) show(message(e)); });
    return () => { active = false; };
  }, [link.url, link.token, id, live, revision]);
  if (!chat) return <p>暂无关联的本地任务会话。将机器人加入任务后可在这里浏览会话变更。</p>;
  const task = available.get(chat.taskId!)!;
  return <>
    <p>按目录查看关联会话中成功记录的编辑次数，包含其他参与者的操作，不代表代码依赖关系。</p>
    <select aria-label="探索会话" className="field" value={chat.id} onChange={e => choose(e.target.value)}>
      {chats.map(c => <option key={c.id} value={c.id}>{available.get(c.taskId!)?.title} · {c.title || "新会话"}</option>)}
    </select>
    <div className="growth-row"><strong>{info}</strong><button type="button" className="btn-ghost small" onClick={() => refresh(revision + 1)}>刷新</button>
      {!task.botId && <button type="button" className="btn-ghost small" onClick={() => onTask(task.id)}>打开关联任务</button>}</div>
    {data.map(({ dir, files }) => <details key={dir}><summary>{dir} · {files.length} 个文件</summary>
      {files.map(([name, n]) => <p key={name}>└ {name}　× {n}</p>)}</details>)}
  </>;
}
