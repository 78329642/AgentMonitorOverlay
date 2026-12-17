import { useEffect, useMemo, useRef, useState } from "react";
import type { Session, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { call, copyText, type HostLink } from "../host/client.js";
import { attachmentUrl } from "../lib/attachments.js";
import { IconX } from "../chat/icons.js";
import { BotAvatar } from "./BotAvatar.js";
import { briefRecipients, briefText, estimateBriefTokens, joinCards, joinPairs, materialUses, reviewBranches, submittedMembers, suggestions, type ClassifiedMaterial } from "./briefContent.js";
import { surfaceNumbers, type BotAction } from "./botSurface.js";
import { BotWatch } from "./BotWatch.js";
import { useLab } from "./labFlags.js";
import "./briefTools.css";

type Props = {
  onRemember(text: string): void;
  action: BotAction; link: HostLink; live: boolean; bots: readonly StudioBot[]; tasks: readonly Task[]; workspaces: readonly Workspace[];
  busy: boolean; setBusy(value: boolean): void; onClose(): void; onChat(bot: StudioBot, session: Session): void;
};
export function BotBrief({ action, link, live, bots, tasks, workspaces, busy, setBusy, onClose, onChat, onRemember }: Props) {
  const enabled = useLab();
  const [items, setItems] = useState<ClassifiedMaterial[]>(action.items);
  const docs = useRef<HTMLDivElement>(null);
  const [locate, setLocate] = useState(false);
  const [contract, setContract] = useState(false);
  const [delivery, setDelivery] = useState(false);
  const [scope, setScope] = useState("");
  const [acceptance, setAcceptance] = useState("");
  const [evidence, setEvidence] = useState("");
  const [pending, setPending] = useState("");
  const [receipt, setReceipt] = useState<{ text: string; message: string }>();
  const [instruction, setInstruction] = useState(() => suggestions(items)[0]![1]);
  const [join, setJoin] = useState(false);
  const [reports, setReports] = useState<Record<string, string>>({});
  const [delivered, setDelivered] = useState<Record<string, Session>>({});
  const [joined, setJoined] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const attempts = useRef(new Map<string, string>());
  const sending = useRef(false);
  const { recipients, ready, remaining, blocked } = briefRecipients(action.ids, bots, delivered);
  const cards = useMemo(() => items.filter(item => item.kind === "task" && item.taskId), [items]);
  const targets = useMemo(() => join && live ? joinCards(cards, tasks) : [], [join, live, cards, tasks]);
  const branches = useMemo(() => reviewBranches(targets), [targets]);
  const [checked, setChecked] = useState<{ branches: typeof branches; submitted?: Map<string, Set<string>>; error?: string }>();
  useEffect(() => {
    if (!branches.size) return;
    let active = true;
    void submittedMembers(branches, (id, parentTaskId, cursor) =>
      call(link, "GET /api/tasks/:id/workflow/summary", { id }, undefined, { parentTaskId, ...(cursor ? { cursor } : {}) })
    ).then(submitted => {
      if (active) setChecked({ branches, submitted });
    }, () => {
      if (active) setChecked({ branches, error: "未能核对下级交付，请切回「咨询意见」后重新选择「加入任务」。" });
    });
    return () => { active = false; };
  }, [link, branches]);
  const review = checked?.branches === branches ? checked : undefined;
  const pairs = joinPairs(targets, action.ids, recipients, workspaces, joined, skipped, review?.submitted);
  const eligible = pairs.filter(pair => pair.selected && !pair.conflict);
  const joinWarning = branches.size && !review ? "正在核对下级交付…" : review?.error || (pairs.some(pair => pair.conflict) ? "同一机器人不能同时加入上下级任务，请取消勾选其中一张卡片。" : "");
  const text = briefText(instruction, items, {
    locate: enabled(62) && locate ? tasks : undefined,
    classify: enabled(63),
    contract: enabled(74) && contract ? { scope, acceptance } : undefined,
    delivery: enabled(76) && delivery ? { evidence, pending } : undefined,
  });
  const attachments = [...new Set(items.flatMap(item => item.attachmentId || []))];
  const locked = busy || Object.keys(delivered).length > 0 || joined.length > 0;
  const warning = !live ? "工作台正在重新连接" : join ? joinWarning : blocked ? "待发送成员已暂停、移除或关闭接收消息，请先核对成员。" : text.length > 20000 ? "消息超过 20,000 字，请精简引用内容。" : "";
  const single = items.length === 1 && recipients.length === 1 && recipients[0];
  function changeTab(next: boolean) { setJoin(next); setReports({}); if (!next) setSkipped([]); }
  async function apply() {
    if (sending.current || warning || !live) return;
    sending.current = true;
    setBusy(true);
    const errors: Record<string, string> = {};
    const report = (key: string, error: unknown) => { errors[key] = error instanceof Error ? error.message : String(error); };
    try {
      if (join) {
        for (const { key, item, bot } of eligible) {
          if (!bot) continue;
          try {
            await call(link, "PATCH /api/tasks/:id/capabilities", { id: item.taskId! }, { add: bot.id });
            setJoined(old => [...old, key]);
          } catch (error) { report(key, error); }
        }
      } else {
        // Reuse an attempt ID across lost receipts, including a partial team delivery.
        for (const bot of ready) {
          const key = JSON.stringify([bot.id, text, attachments]);
          const id = attempts.current.get(key) ?? crypto.randomUUID();
          attempts.current.set(key, id);
          try {
            const session = await call(link, "POST /api/bots/:id/chat", { id: bot.id }, { id, text, attachments });
            setDelivered(old => ({ ...old, [bot.id]: session }));
            if (single) onChat(bot, session);
          } catch (error) { report(bot.id, error); }
        }
      }
      setReports(errors);
    } finally { sending.current = false; setBusy(false); }
  }
  return <div className="bot-brief">
    <div className="bot-brief-people">{recipients.map((bot, i) => <span key={action.ids[i]}>
      {bot && <BotAvatar name={bot.name} avatar={bot.avatar} size={21} />}{bot?.name ?? (delivered[action.ids[i]!] ? "成员已移除 · 已送达" : "成员已移除")}
      {bot && delivered[bot.id] && <button type="button" className="link-btn" onClick={() => onChat(bot, delivered[bot.id]!)}>打开聊天</button>}
      {reports[action.ids[i]!] && <small role="alert">{reports[action.ids[i]!]}</small>}
    </span>)}</div>
    {cards.length > 0 && <div className="bot-brief-picks">
      <button type="button" className="btn-ghost" aria-pressed={!join} disabled={locked} onClick={() => changeTab(false)}>咨询意见</button>
      <button type="button" className="btn-ghost" aria-pressed={join} disabled={locked} onClick={() => changeTab(true)}><b aria-hidden="true">16</b> 加入任务</button>
    </div>}
    {join ? <>
      <p>只添加参与成员，下一轮生效。不会转移负责人或启动会话。{items.length > cards.length && "其他资料不参与此操作。"}</p>
      <div className="bot-brief-pairs">{pairs.map(({ item, bot, key, reason, selected, conflict }) => <div key={key}>
        <label>{cards.length > 1 && <input type="checkbox" checked={selected} disabled={busy || !!reason}
          onChange={() => setSkipped(old => selected ? [...old, key] : old.filter(k => k !== key))} />}
          {item.title} · {bot?.name ?? "成员已移除"}
        </label>
        <strong>{reason || (conflict ? "上下级冲突" : !selected ? "不加入" : reports[key] || "待加入")}</strong>
      </div>)}</div>
    </> : <>
      {enabled(85) && items.length > 1 && <div className="lab-meal"><b>85 · 资料餐盘</b>{items.map((item,i)=>
        <button className="btn-ghost small" type="button" key={i} title={item.title} onClick={()=>{
          const details = docs.current?.querySelectorAll("details")[i];
          if (details) { details.open = true; details.scrollIntoView({block:"nearest"}); details.querySelector("summary")?.focus({preventScroll:true}); }
        }}>{item.kind==="image" ? "🍓" : item.kind==="task" ? "🍙" : "🍪"} {i+1} · {item.title}</button>)}</div>}
      <div ref={docs} className="bot-brief-docs">{items.map((item, i) => <div className="bot-brief-doc" key={i}>
        <details><summary><b>{surfaceNumbers[item.kind]}</b> {item.title} <small>{item.attachmentId ? "图片附件" : item.text.length + " 字"}</small></summary>
          {item.attachmentId ? <img alt={item.title} src={attachmentUrl(link, item.attachmentId)} /> : <textarea aria-label={"引用内容 " + (i + 1)} disabled={locked} value={item.text}
            onChange={event => setItems(items.map((row, at) => i === at ? { ...row, text: event.target.value } : row))} />}
        </details>
        {enabled(63) && <label className="brief-use"><b aria-hidden="true">63</b>
          <select aria-label={"资料用途 " + (i + 1)} disabled={locked} value={item.usage ?? materialUses[0]} onChange={event => {
            const usage = materialUses[event.currentTarget.selectedIndex];
            setItems(items.map((row, at) => i === at ? { ...row, usage } : row));
          }}>{materialUses.map(use => <option key={use}>{use}</option>)}</select>
        </label>}
        {items.length > 1 && <button className="bot-icon-button" disabled={locked} aria-label={"移除" + item.title} onClick={() => setItems(items.filter((_, at) => at !== i))}><IconX /></button>}
      </div>)}</div>
      {enabled(70) && single && (items[0]?.kind === "text" || items[0]?.kind === "reply") && <div className="bot-brief-picks">
        <button type="button" className="btn-ghost small" disabled={locked || !items[0].text.trim()} onClick={()=>onRemember(items[0]!.text)}>70 存入记忆</button>
        <small>仅带入引用文字，核对后保存</small>
      </div>}
      <div className="bot-brief-picks">{suggestions(items).map(([name, prompt]) => <button type="button" key={name} className="btn-ghost" aria-pressed={instruction === prompt} disabled={locked} onClick={() => setInstruction(prompt)}>{name}</button>)}
        <button type="button" className="btn-ghost" disabled={locked} onClick={() => setInstruction("")}>自定义</button>
      </div>
      <textarea aria-label="给机器人的要求" placeholder="你希望它做什么？" value={instruction} disabled={locked} onChange={event => setInstruction(event.target.value)} />
      {(enabled(62) || enabled(74) || enabled(76)) && <div className="brief-tools">
        {enabled(62) && <label><input type="checkbox" disabled={locked} checked={locate} onChange={e => setLocate(e.target.checked)} /><b aria-hidden="true">62</b> 附上对象定位</label>}
        {enabled(74) && <label><input type="checkbox" disabled={locked} checked={contract} onChange={e => setContract(e.target.checked)} /><b aria-hidden="true">74</b> 加入工作契约</label>}
        {enabled(76) && <label><input type="checkbox" disabled={locked} checked={delivery} onChange={e => setDelivery(e.target.checked)} /><b aria-hidden="true">76</b> 加入交付包</label>}
        {enabled(62) && locate && <p>展开下方发送全文，核对可用的对象编号、文件路径或提交号。</p>}
        {enabled(74) && contract && <div className="brief-extra">
          <label>核对范围<textarea disabled={locked} placeholder="仅以下资料" value={scope} onChange={e => setScope(e.target.value)} /></label>
          <label>验收标准<textarea disabled={locked} placeholder="逐项给出依据，标明未核实项" value={acceptance} onChange={e => setAcceptance(e.target.value)} /></label>
          <p>只向机器人提出分析要求，不改变工具权限或任务负责人。</p>
        </div>}
        {enabled(76) && delivery && <div className="brief-extra">
          <label>验证证据<textarea disabled={locked} placeholder="测试结果、提交号、截图说明" value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
          <label>遗留问题<textarea disabled={locked} placeholder="待确认项和建议的下一步" value={pending} onChange={e => setPending(e.target.value)} /></label>
          <div className="bot-brief-picks">
            <button className="btn-ghost small" type="button" onClick={() => void copyText(text).then(
              () => setReceipt({ text, message: "已复制交付包文字" }),
              () => setReceipt({ text, message: "复制失败，请展开全文手动复制" }),
            )}>复制交付包</button>
            <span role="status">{receipt?.text === text ? receipt.message : "只复制文字，不含图片，不提交验收。"}</span>
          </div>
        </div>}
      </div>}
      {enabled(69) && <div className="brief-cost">
        <span><b>69</b> 本条约 {estimateBriefTokens(text).toLocaleString()} Token · 不含图片和历史</span>
        <progress aria-label="消息字数占比" max={20000} value={Math.min(text.length, 20000)} />
        <span>{text.length.toLocaleString()} / 20,000 字</span>
      </div>}
      <details className="bot-brief-preview"><summary>查看发送全文 · {text.length.toLocaleString()} 字{attachments.length ? " · " + attachments.length + " 张图片" : ""}</summary><pre>{text}</pre></details>
      {single && (items[0]!.kind === "topic" || items[0]!.kind === "session") && <BotWatch bot={single} item={items[0]!} onClose={onClose} />}
    </>}
    {warning && <div role="alert" className="form-error">{warning}</div>}
    <div className="bot-brief-foot"><span>{join ? "已加入 " + joined.length + " 项" : "每位成员独立新开聊天"}</span>
      <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>{locked ? "完成" : "取消"}</button>
      <button type="button" className="btn-primary" disabled={busy || !!warning || (join ? !eligible.length : !ready.length || !instruction.trim())} onClick={() => void apply()}>
        {busy ? "处理中…" : join ? "确认加入 · " + eligible.length : remaining ? "发送给 " + remaining + " 位机器人" : "已送达"}
      </button>
    </div>
  </div>;
}
