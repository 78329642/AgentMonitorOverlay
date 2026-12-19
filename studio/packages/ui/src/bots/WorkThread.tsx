import { createContext, useContext, useEffect, useState } from "react";
import { ArrowUpRight, BriefcaseBusiness } from "lucide-react";
import type { BotWorkBrief, BotWorkCard, BotWorkProject, Topic, Workspace, Session, SessionItem, Task } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { showToast } from "../lib/toast.js";
import { finished, personal, progressOf, roleText, runningTime, stepText, watching } from "./workDisplay.js";

type Details = {
  cards: readonly BotWorkCard[]; sessionId?: string; botId: string; tasks: readonly Task[];
  sessions: readonly Session[]; link: HostLink; enabled: boolean;
  open(id: string): void; show(id: string): void;
  projects?: BotWorkProject[]; topics: readonly Topic[]; workspaces: readonly Workspace[]; defaultProject?: string | null; reload(): void; start(mode: "find"): void;
};
export const WorkThread = createContext<Details | null>(null);

export function RunClock({ card }: { card: BotWorkBrief }) {
  const [now, setNow] = useState(Date.now);
  const live = card.activity === "running" && !!card.runningSince && !watching(card);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [live, card.runningSince]);
  const time = runningTime(card, now);
  return time ? <time dateTime={card.runningSince}>{time}</time> : null;
}

export function WorkProgress({ card }: { card: BotWorkBrief }) {
  const p = progressOf(card);
  return p ? <span className="employee-meter" title={p.label === "本轮步骤" ? "仅表示当前执行会话的计划进度，不代表任务验收" : undefined}>
    <progress aria-label={p.label} value={p.done} max={p.total} /><span>{p.label} {p.done}/{p.total}</span>
  </span> : null;
}

// Only an independent execution can take a direct instruction. Managed work always goes through its current lead.
export function WorkControls({ card, details }: { card: BotWorkCard; details: Details }) {
  const [mode, setMode] = useState<"edit" | "stop">();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { link, tasks, sessions, botId } = details;
  const task = tasks.find(t => t.id === card.taskId);
  const session = sessions.find(s => s.id === card.executionSessionId && s.taskId === card.taskId && !s.holderRetired && !s.archivedAt);
  const lead = task?.botLead?.kind === "appointed" && task.botLead.term.state === "active" ? task.botLead.term : undefined;
  const control = lead?.botId === botId && card.roles.includes("lead") ? lead : undefined;
  const direct = session && task?.commissionedWork && !task.managerTaskId && !task.holderSwitch && task.holderBot?.id === botId &&
    ["running", "idle", "error", "returned"].includes(card.activity) && !personal(card) ? session : undefined;
  const target = direct?.id ?? control?.termId;
  useEffect(() => { setMode(undefined); setText(""); setError(""); }, [target]);
  if (!details.enabled || !task || task.archivedAt || finished(card) || !target) return null;
  const stop = !!control || direct?.status === "running";
  const label = control ? control.runState === "paused" ? "恢复主控" : "暂停主控" : "停止本轮";
  async function send() {
    if (busy || !mode) return;
    setBusy(true); setError("");
    try {
      if (control && mode === "stop") {
        await call(link, "POST /api/tasks/:id/bot-lead/control", { id: card.taskId }, {
          action: control.runState === "paused" ? "resume" : "pause", operationId: crypto.randomUUID(),
          expectedTerm: { termId: control.termId, generation: control.generation },
        });
      } else if (direct) {
        const fresh = await call(link, "GET /api/bots/:id/work", { id: botId });
        const current = fresh.cards.find(c => c.taskId === card.taskId);
        if (!current || current.executionSessionId !== direct.id || current.activity !== card.activity ||
            mode === "stop" && current.runningSince !== card.runningSince) throw new Error("执行状态已变化，请重新核对原任务。");
        if (mode === "stop") await call(link, "POST /api/sessions/:id/interrupt", { id: direct.id });
        else {
          const receipt = await call(link, "POST /api/sessions/:id/messages", { id: direct.id }, { text: text.trim() });
          showToast({ text: receipt.mode === "queue" ? "新要求已排队" : "新要求已送到原任务" });
        }
      }
      setMode(undefined); setText("");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  return <div className="employee-controls">
    {!mode ? <>
      {direct && <button type="button" className="link-btn" onClick={() => setMode("edit")}>追加要求</button>}
      {stop && <button type="button" className="link-btn" onClick={() => setMode("stop")}>{label}</button>}
    </> : <>
      {mode === "edit" ? <textarea autoFocus className="field" aria-label="追加要求" value={text} maxLength={20000} rows={2}
        placeholder="直接发到这项工作，继续执行" disabled={busy} onChange={e => setText(e.target.value)} /> :
        <span>{control ? `确认${label}？` : "停止当前执行回合，保留任务和已有改动。"}</span>}
      <button type="button" className="link-btn" disabled={busy || (mode === "edit" ? !text.trim() : !stop)} onClick={() => void send()}>{mode === "edit" ? "发送到原任务" : "确认"}</button>
      <button type="button" className="link-btn" disabled={busy} onClick={() => { setMode(undefined); setError(""); }}>取消</button>
      {error && <span className="form-error" role="alert">{error}</span>}
    </>}
  </div>;
}

export function TurnWork({ inputs }: { inputs: readonly SessionItem[] }) {
  const details = useContext(WorkThread);
  if (!details) return null;
  const sources = new Set(inputs.filter(item => item.type === "user" && item.sessionId === details.sessionId).map(item => item.id));
  const cards = details.cards.filter(c => c.sourceSessionId === details.sessionId && c.sourceItemId && sources.has(c.sourceItemId) ||
    c.follow?.sessionId === details.sessionId && c.follow?.sourceItemId && sources.has(c.follow.sourceItemId) && c.follow.state !== "stopped");
  return <>{cards.map(card => {
    const note = card.decision?.question ?? card.evidence?.summary ?? card.latestNote?.text;
    const status = watching(card) && card.follow?.state === "watching" ? "跟进中" : card.status;
    return <article key={card.taskId} className="turn-work-card" data-activity={card.activity} aria-label={`工作卡 · ${card.title}`}>
      <header><BriefcaseBusiness size={15}/><b>{card.title}</b><strong>{status}</strong></header>
      <small>{card.project} · {roleText(card)}{card.activity === "running" && card.plan?.current && <> · 正在做「{card.plan.current}」</>} <RunClock card={card} /></small>
      <WorkProgress card={card} />
      {note && <p>{note}</p>}
      {!finished(card) && !card.plan?.current && card.checklist?.next && <p>{stepText(card)}</p>}
      <div className="employee-actions">
        <button type="button" className="link-btn" onClick={() => details.open(card.taskId)}>{personal(card) ? card.status === "等你验收" ? "去验收" : "去处理" : "查看任务"}<ArrowUpRight size={12}/></button>
        <button type="button" className="link-btn" onClick={() => details.show(card.taskId)}>{card.leadTaskId && !finished(card) ? "查看主控与追加要求" : "工作详情"}</button>
        <WorkControls card={card} details={details} />
      </div>
    </article>;
  })}</>;
}
