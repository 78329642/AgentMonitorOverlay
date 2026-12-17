import { useEffect, useState } from "react";
import { type ModelProfile, type Session, type StudioBot, type Task, type Workspace } from "@amo-studio/protocol";
import { IconX } from "../chat/icons.js";
import type { HostLink } from "../host/client.js";
import { useDialogSize, type ResizeEdge } from "../lib/dialogSize.js";
import { Modal } from "../lib/Modal.js";
import type { ViewContext } from "../shell/views.js";
import type { LeadCanvasOpen } from "./LeadAppointment.js";
import { useStationMove } from "./useStationMove.js";
import { BotBrief } from "./BotBrief.js";
import { LabPanel } from "./LabPanel.js";
import { Tour } from "./LabGuide.js";
import type { Stop } from "./guideStops.js";
import { BotDesktopDrop, openBotDesktop } from "./BotDesktop.js";
import { showError } from "../lib/toast.js";
import type { ActiveBotAction, BotAction } from "./botSurface.js";
import "./botActions.css";

export type BotActionProps = Props;
type Props = {
  context: ViewContext; onCanvas: LeadCanvasOpen;
  sessions: readonly Session[];
  link: HostLink; live: boolean; bots: readonly StudioBot[]; tasks: readonly Task[]; workspaces: readonly Workspace[]; profiles: readonly ModelProfile[];
  onChat(bot: StudioBot, session: Session): void; onGroup(id: string): void; onTask(taskId: string, sessionId?: string): void;
};
const titles: Record<string, string> = {
  "64": "喂给机器人",
  "04": "请它点评", "05": "讨论文字", "06": "诊断报错", "07": "检查文件", "08": "看图分析", "09": "审查提交",
  "10": "安排任务", "11": "梳理专题", "12": "引用会话", "14": "资料背包", "15": "画布圈选",
};
const resizeEdges: readonly ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "sw"];

function IconResetSize() {
  return <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6V2.5H6M13.5 10v3.5H10M2.5 2.5 6 6M13.5 13.5 10 10" />
  </svg>;
}

export function BotActions(props: Props) {
  const [action, setAction] = useState<ActiveBotAction>();
  const [tour, setTour] = useState<{ bot: StudioBot; stops: Stop[] }>();
  useEffect(() => {
    const receive = (event: Event) => {
      const next = (event as CustomEvent<ActiveBotAction>).detail;
      setTour(undefined);
      if (next.number === "30" && next.ids[0]) {
        void openBotDesktop(next.ids[0]).catch(error => showError(error instanceof Error ? error.message : "桌面助手打开失败"));
      } else setAction(current => current ?? next);
    };
    window.addEventListener("amo:bot-action", receive);
    return () => window.removeEventListener("amo:bot-action", receive);
  }, []);
  return action ? <ActionDialog key={action.serial} {...props} action={action} start={(bot,stops) => { setAction(undefined); setTour({bot,stops}); }} onClose={() => setAction(undefined)} /> :
    <><BotDesktopDrop link={props.link} bots={props.bots} live={props.live} />{tour && <Tour {...tour} close={()=>setTour(undefined)}/>}</>;
}
function ActionDialog({ action, onClose, start, ...props }: Props & { action: BotAction; onClose(): void; start(bot:StudioBot, stops:Stop[]):void }) {
  const [seed,setSeed] = useState<string>();
  const { bots, onChat, onGroup, onTask } = props;
  const [busy, setBusy] = useState(false);
  const bot = bots.find(b => b.id === action.ids[0]);
  const team = action.number === "17" || action.number === "21";
  const members = team ? [...new Set([...action.ids, ...(action.partnerIds ?? [])])] : undefined;
  const station = !action.items.length || seed !== undefined;
  const mode = station ? "station" : "brief";
  const move = useStationMove();
  const size = useDialogSize(`amo.botAction.size.${mode}.v2`, station ? 560 : 380, station ? 410 : 300, true);
  const title = station ? "机器人工位 · " + (bot?.name ?? "") : titles[action.number] || "机器人操作";
  const dialogClass = ["bot-action", `bot-action--${mode}`, station ? "station-dialog" : "", size.customized ? "is-resized" : "", size.resizing ? "is-resizing" : ""].filter(Boolean).join(" ");
  function reset() { size.reset(); move.reset(); }
  return <Modal portal testId="bot-action" className={dialogClass} style={station ? { ...size.style, ...move.style } : size.style} backdropClassName={station ? "bot-action-layer station-layer" : "bot-action-layer"} label={title} onClose={onClose} busy={busy}>
    <header className="bot-action-head" {...(station ? move.handle : {})} onDoubleClick={event => { if (station && !(event.target as Element).closest("button")) reset(); }}>
      {!station && <b className="bot-action-code">{action.number}</b>}
      <h2>{title}</h2>
      <div className="bot-action-head-tools">
        {(size.customized || move.moved) && <button className="bot-icon-button" type="button" aria-label="恢复默认大小" title="恢复默认大小" onClick={reset}><IconResetSize /></button>}
        <button className="bot-icon-button" type="button" aria-label="关闭" disabled={busy} onClick={onClose}><IconX /></button>
      </div>
    </header>
    <div className="bot-action-body">
      {!station ? <BotBrief {...props} action={action} busy={busy} setBusy={setBusy} onRemember={setSeed} onClose={onClose} onChat={(b, s) => { onClose(); onChat(b, s); }} /> :
        !bot ? <p role="alert" className="form-error">这位机器人已被移除。</p> : <LabPanel {...props} bot={bot} busy={busy} onBusy={setBusy} onClose={onClose}
        seed={seed} members={members} target={team ? {page:"组队"} : action.station} start={stops=>start(bot,stops)}
        onCanvas={(...args) => { onClose(); props.onCanvas(...args); }} onTask={(id,sessionId)=>{onClose();onTask(id,sessionId)}}
        onChat={(b,s)=>{onClose();onChat(b,s)}} onGroup={id=>{onClose();onGroup(id)}}/>}
    </div>
    {resizeEdges.map(edge => (
      <div key={edge} className={`bot-action-resize bot-action-resize-${edge}`} data-active={size.resizing === edge || undefined}
        title="拖动调整弹窗大小 · 双击恢复默认" {...size.handleFor(edge)} onDoubleClick={reset} />
    ))}
    <button type="button" className="bot-action-grip" data-testid="bot-action-resize-grip" data-active={size.resizing === "se" || undefined}
      aria-label={`调整${title}弹窗大小`} title="拖动或按方向键调整大小，双击或按回车恢复默认"
      {...size.grip} onDoubleClick={reset} onClick={e => { if (e.detail === 0) reset(); }} />
  </Modal>;
}
