import { BOT_HOME_WORK_MODES, botCanSeeProject, type BotHomeWorkDraft, type BotHomeWorkMode, type BotHomeWorkPreview, type ModelProfile, type StudioBot, type Workspace } from "@amo-studio/protocol";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { call, type HostLink } from "../host/client.js";
import { Modal } from "../lib/Modal.js";
import { readStoredJson, writeStored, writeStoredJson } from "../lib/stored.js";
import { showToast } from "../lib/toast.js";
import { BotAvatar } from "./BotAvatar.js";
import { useModelSummary } from "./BotSettingsSections.js";
import "./HomeWorkComposer.css";

const names: Record<BotHomeWorkMode, string> = { chat: "仅聊天", execute: "自动执行", lead: "自主带队" };
type Action = "execute" | "lead" | "append";
type Attempt = { request: BotHomeWorkDraft; preview: BotHomeWorkPreview };

export function homeWorkConsequence(preview: BotHomeWorkPreview | undefined, mode: BotHomeWorkMode, project?: string): string {
  const label = preview?.project?.name ?? project;
  switch (preview?.kind) {
    case "project": return "暂不开工 · 请写明一个已授权项目的完整名称或编号";
    case "existing": return preview.candidates?.length ? `${label} · 先核对原任务，可选择追加` : "暂不开工 · 请写明原任务的标题或编号";
    case "suggest": return `${label} · 建议带队，发送时选择工作方式`;
    case "execute": return `${label} · ${preview.confirmation ? "首次确认后" : "发送后"}建普通任务并开工`;
    case "lead": return `${label} · ${preview.confirmation ? "首次确认后" : "发送后"}建主控任务并带队`;
    case "chat": return "发送消息，仅聊天";
    default: return label ? `默认项目 ${label} · ${mode === "chat" ? "发送消息，仅聊天" : "明确交办时可建任务"}` :
      mode === "chat" ? "发送消息，仅聊天" : "交办请写明目标项目";
  }
}

export function useHomeWorkComposer({ link, bot, sessionId, text, eligible, disabled, workspaces, profiles, onError, onOriginal, onSent }: {
  link: HostLink;
  bot?: StudioBot;
  sessionId: string | null;
  text: string;
  eligible: boolean;
  disabled: boolean;
  workspaces: readonly Workspace[];
  profiles: readonly ModelProfile[];
  onError?(message: string): void;
  onOriginal?(taskId: string): void;
  onSent(): void;
}) {
  const active = !!bot && !!sessionId && bot.homeSessionId === sessionId && !disabled;
  const savedMode = bot?.preferences?.homeWorkMode ?? (bot?.preferences?.directWork ? "execute" : "chat");
  const [modeChange, setModeChange] = useState<{ sessionId: string; previous: BotHomeWorkMode; value: BotHomeWorkMode }>();
  const mode = modeChange?.sessionId === sessionId && modeChange.previous === savedMode ? modeChange.value : savedMode;
  const [selection, setSelection] = useState<{ sessionId: string; id: string }>();
  const project = selection?.sessionId === sessionId ? selection.id : "";
  const projects = bot ? workspaces.filter(w => botCanSeeProject(bot, w)) : [];
  const projectName = projects.find(w => w.id === (project || bot?.workspaceId))?.name;
  const storageKey = "amo.botHomeWork." + sessionId;
  const request = useMemo((): BotHomeWorkDraft | undefined => {
    if (!active || !eligible || !sessionId || mode === "chat" || !text.trim() || text.length > 20_000) return;
    const draft = { sessionId, text: text.trim(), ...(project ? { workspaceId: project } : {}) };
    const saved = readStoredJson(storageKey) as BotHomeWorkDraft | undefined;
    const operationId = saved?.sessionId === sessionId && saved.text === draft.text && saved.workspaceId === draft.workspaceId ? saved.operationId : crypto.randomUUID();
    return { ...draft, operationId };
  }, [active, eligible, mode, project, sessionId, storageKey, text]);
  const [latest, setLatest] = useState<Attempt>();
  const [pending, setPending] = useState<Attempt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const current = useRef(request);
  current.current = request;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const botId = bot?.id;
  useEffect(() => {
    if (!request || !botId) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void call(link, "POST /api/bots/:id/home-work/preview", { id: botId }, request).then(preview => {
        if (!cancelled) setLatest({ request, preview });
      }).catch(() => { if (!cancelled) setLatest(undefined); });
    }, 220);
    return () => { clearTimeout(timer); cancelled = true; };
  }, [botId, link, request, bot?.preferences, workspaces]);

  async function setMode(value: BotHomeWorkMode) {
    if (!botId || !sessionId || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await call(link, "PUT /api/bots/:id/home-work/mode", { id: botId }, { sessionId, mode: value });
      if (mounted.current) { setPending(undefined); setModeChange({ sessionId, previous: savedMode, value }); }
    } catch (err) { onError?.(err instanceof Error ? err.message : String(err)); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  function finish(attempt: Attempt, receipt: NonNullable<BotHomeWorkPreview["receipt"]>) {
    const key = "amo.botHomeWork." + attempt.request.sessionId;
    if ((readStoredJson(key) as BotHomeWorkDraft | undefined)?.operationId === attempt.request.operationId) writeStored(key, null);
    if (!mounted.current || current.current !== attempt.request) return;
    setPending(undefined);
    onSent();
    if (receipt.status) showToast({ text: receipt.status, error: receipt.state === "failed" || receipt.state === "unknown" });
  }

  async function dispatch(attempt: Attempt, action: Action, taskId?: string) {
    if (!botId || !attempt.preview.revision) return;
    const receipt = await call(link, "POST /api/bots/:id/home-work/dispatch", { id: botId }, {
      ...attempt.request, revision: attempt.preview.revision, action, ...(taskId ? { taskId } : {}),
      ...(attempt.preview.confirmation ? { confirm: true } : {}),
    });
    finish(attempt, receipt);
    if (action === "append" && mounted.current && current.current === attempt.request) onOriginal?.(receipt.taskId);
  }

  async function intercept(): Promise<boolean> {
    if (locked.current) return true;
    if (!request || !botId) return false;
    locked.current = true;
    setBusy(true); setError("");
    writeStoredJson(storageKey, request);
    try {
      const preview = await call(link, "POST /api/bots/:id/home-work/preview", { id: botId }, request);
      if (!mounted.current || current.current !== request) return true;
      const attempt = { request, preview };
      setLatest(attempt);
      if (preview.receipt) { finish(attempt, preview.receipt); return true; }
      if (preview.kind === "chat") { writeStored(storageKey, null); return false; }
      if (!preview.confirmation && (preview.kind === "execute" || preview.kind === "lead")) await dispatch(attempt, preview.kind);
      else setPending(attempt);
    } catch (err) {
      if (mounted.current && current.current === request) onError?.(err instanceof Error ? err.message : String(err));
    } finally { locked.current = false; if (mounted.current) setBusy(false); }
    return true;
  }

  async function confirm(attempt: Attempt, action: Action, taskId?: string) {
    if (locked.current || attempt.request !== current.current) return;
    locked.current = true;
    setBusy(true); setError("");
    try { await dispatch(attempt, action, taskId); }
    catch (err) { if (mounted.current && current.current === attempt.request) setError(err instanceof Error ? err.message : String(err)); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  const prepared = pending && pending.request === request ? pending : undefined;
  const preview = latest && latest.request === request ? latest.preview : undefined;
  const bar = active && <div className="bot-home-work-bar">
    <select aria-label="主聊天模式" title="主聊天模式" value={mode} disabled={busy} onChange={e => void setMode(e.target.value as BotHomeWorkMode)}>
      {BOT_HOME_WORK_MODES.map(option => <option key={option} value={option}>{names[option]}</option>)}
    </select>
    {mode !== "chat" && <select aria-label="开工项目" title="开工项目" value={project} disabled={busy}
      onChange={e => { if (sessionId) setSelection({ sessionId, id: e.target.value }); }}>
      <option value="">{projects.some(w => w.id === bot.workspaceId) ? "使用默认项目" : "从消息识别项目"}</option>
      {projects.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
    </select>}
    <span role="status">{busy ? "正在核对发送后果…" : homeWorkConsequence(preview, mode, projectName)}</span>
  </div>;
  function renderDialog(sendChat: () => void) {
    if (!prepared || !bot) return null;
    return <HomeWorkDialog link={link} bot={bot} profile={profiles.find(p => p.id === bot.profileId)} attempt={prepared}
      busy={busy} error={error} onClose={() => setPending(undefined)} confirm={(action, taskId) => void confirm(prepared, action, taskId)}
      onChat={() => { setPending(undefined); writeStored(storageKey, null); sendChat(); }}
      onChatMode={() => void setMode("chat")} onOriginal={onOriginal} />;
  }
  return { intercept, bar, renderDialog, busy };
}

function HomeWorkDialog({ link, bot, profile, attempt, busy, error, onClose, confirm, onChat, onChatMode, onOriginal }: {
  link: HostLink; bot: StudioBot; profile?: ModelProfile; attempt: Attempt; busy: boolean; error: string;
  onClose(): void; confirm(action: Action, taskId?: string): void; onChat(): void; onChatMode(): void; onOriginal?(taskId: string): void;
}) {
  const heading = useId();
  const model = useModelSummary(link, bot, profile);
  const plan = attempt.preview;
  const title = plan.kind === "existing" ? "核对原任务" : plan.kind === "project" ? "请确认开工项目" :
    plan.kind === "suggest" ? "选择工作方式" : plan.kind === "lead" ? "允许自动开主控并带队？" : "允许自动建卡并开工？";
  const [original, setOriginal] = useState("");
  const card = plan.candidates?.find(row => row.taskId === original);
  return <Modal portal labelledBy={heading} busy={busy} onClose={onClose} className="bot-home-work-dialog">
    <h2 id={heading}>{title}</h2>
    <div className="bot-home-work-identity"><BotAvatar name={bot.name} avatar={bot.avatar} size={30} /><strong>{bot.name}</strong>{model.content}</div>
    {plan.project && <div className="side-note">开工项目 {plan.project.name}</div>}
    <blockquote>{attempt.request.text}</blockquote>
    {plan.confirmation && <p>{homeWorkConsequence(plan, "execute")}。允许后，同一机器人在该项目的此类自动开工无需再次确认。切换到「仅聊天」会撤销自动开工授权。</p>}
    {plan.kind === "suggest" && <p>这项工作可能需要拆分。可以创建一张普通任务直接执行，也可以开一个主控任务，由机器人带队。</p>}
    {plan.kind === "project" && <p>请返回草稿，核对已授权项目的完整名称或编号。</p>}
    {plan.kind === "existing" && (plan.candidates?.length ? <>
      <label>原任务 <select value={original} disabled={busy} onChange={e => setOriginal(e.target.value)}>
        <option value="">选择原任务</option>
        {plan.candidates.map(row => <option key={row.taskId} value={row.taskId}>{row.title} · {row.taskId}</option>)}
      </select></label>
      {card && <div className="bot-home-work-actions">
        <button className="link-btn" type="button" disabled={busy || !onOriginal} onClick={() => onOriginal?.(card.taskId)}>打开原任务</button>
        <button className="btn-primary small" type="button" disabled={busy || !card.canAppend} onClick={() => confirm("append", card.taskId)}>追加要求</button>
      </div>}
    </> : <p>请补充原任务的标题或编号，或者先发消息查找原任务。</p>)}
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="bot-home-work-actions">
      <button className="btn-ghost small" type="button" disabled={busy} autoFocus onClick={onClose}>取消</button>
      {plan.confirmation ? <button className="btn-ghost small" type="button" disabled={busy} onClick={onChatMode}>切到仅聊天</button>
        : <button className="btn-ghost small" type="button" disabled={busy} onClick={onChat}>仅发送聊天</button>}
      {(plan.kind === "suggest" || plan.kind === "execute") && <button className="btn-primary small" type="button" disabled={busy} onClick={() => confirm("execute")}>{plan.confirmation ? "确认建卡并开工" : "建普通任务并开工"}</button>}
      {(plan.kind === "suggest" || plan.kind === "lead") && <button className="btn-primary small" type="button" disabled={busy} onClick={() => confirm("lead")}>{plan.confirmation ? "确认建卡并带队" : "建主控任务并带队"}</button>}
    </footer>
  </Modal>;
}
