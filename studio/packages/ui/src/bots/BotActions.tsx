import { useEffect, useState } from "react";
import { botItemClosed, BOT_ITEM_STATUS_LABEL, type BotItem, type ModelProfile, type Session, type StudioBot, type Task, type Workspace } from "@amo-studio/protocol";
import { IconX } from "../chat/icons.js";
import { call, type HostLink } from "../host/client.js";
import { useDialogSize, type ResizeEdge } from "../lib/dialogSize.js";
import { Modal } from "../lib/Modal.js";
import { COLUMN_NAMES } from "../lib/status.js";
import { BotAvatar } from "./BotAvatar.js";
import { BotBrief } from "./BotBrief.js";
import { BotDuo } from "./BotDuo.js";
import { BotGrowth } from "./BotGrowth.js";
import { LabPanel } from "./LabPanel.js";
import { Tour } from "./LabGuide.js";
import type { Stop } from "./guideStops.js";
import { BotDesktop, BotDesktopDrop, openBotDesktop } from "./BotDesktop.js";
import { showError } from "../lib/toast.js";
import { readStored, writeStored } from "../lib/stored.js";
import { toyKey } from "./botToys.js";
import { useBotGroups } from "./roster.js";
import type { ActiveBotAction, BotAction } from "./botSurface.js";
import "./botActions.css";

export type BotActionProps = Props;
type Props = {
  sessions: readonly Session[];
  link: HostLink; live: boolean; bots: readonly StudioBot[]; tasks: readonly Task[]; workspaces: readonly Workspace[]; profiles: readonly ModelProfile[];
  onChat(bot: StudioBot, session: Session): void; onGroup(id: string): void; onTask(taskId: string): void;
};
const titles: Record<string, string> = {
  "64": "喂给机器人", lab: "机器人工位",
  "03": "随身口袋", "04": "请它点评", "05": "讨论文字", "06": "诊断报错", "07": "检查文件", "08": "看图分析", "09": "审查提交",
  "10": "安排任务", "11": "梳理专题", "12": "引用会话", "14": "资料背包", "15": "画布圈选", "17": "机器人组队", "21": "小队协作",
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
  const [lab, setLab] = useState(action.number === "lab");
  const { link, bots, tasks, onChat, onGroup, onTask, profiles } = props;
  const groups = useBotGroups(link);
  const [busy, setBusy] = useState(false);
  const [growth, setGrowth] = useState(false);
  const bot = bots.find(b => b.id === action.ids[0]);
  const partner = bots.find(b => b.id === action.partnerIds?.[0]);
  const ids = [...new Set([...action.ids, ...(action.partnerIds ?? [])])];
  const mode = !lab && action.items.length > 0 ? "brief" : lab ? "lab" : growth ? "growth" : action.partnerIds ? "duo" : "pocket";
  const minW = mode === "growth" ? 640 : mode === "lab" ? 460 : 380;
  const minH = mode === "growth" ? 460 : mode === "lab" ? 360 : 300;
  const size = useDialogSize(`amo.botAction.size.${mode}.v2`, minW, minH, true);
  const title = lab ? "机器人工位 · " + (bot?.name ?? "") : growth ? "成长工坊" : titles[action.number] || "机器人操作";
  const dialogClass = ["bot-action", `bot-action--${mode}`, lab ? "lab-dialog" : "", size.customized ? "is-resized" : "", size.resizing ? "is-resizing" : ""].filter(Boolean).join(" ");
  return <Modal portal testId="bot-action" className={dialogClass} style={size.style} backdropClassName="bot-action-layer" label={title} onClose={onClose} busy={busy}>
    <header className="bot-action-head">
      <b className="bot-action-code">{lab ? "62–98" : growth ? "23–26" : action.number}</b>
      <h2>{title}</h2>
      <div className="bot-action-head-tools">
        {!lab && !growth && action.number === "03" && <button type="button" className="btn-ghost small" onClick={()=>setLab(true)}>机器人工位</button>}
        {lab && action.number === "03" && <button type="button" disabled={busy} className="btn-ghost small" onClick={()=>setLab(false)}>返回口袋</button>}
        {!lab && !action.items.length && bot && <button className="btn-ghost small" type="button" disabled={busy} onClick={() => setGrowth(!growth)}>{growth ? "返回" : "成长工坊"}</button>}
        {size.customized && <button className="bot-icon-button" type="button" aria-label="恢复默认大小" title="恢复默认大小" onClick={size.reset}><IconResetSize /></button>}
        <button className="bot-icon-button" type="button" aria-label="关闭" disabled={busy} onClick={onClose}><IconX /></button>
      </div>
    </header>
    <div className="bot-action-body">
      {!lab && action.items.length > 0 ? <BotBrief {...props} action={action} busy={busy} setBusy={setBusy} onRemember={text=>{setSeed(text);setLab(true);}} onClose={onClose} onChat={(b, s) => { onClose(); onChat(b, s); }} /> :
        !bot ? <p role="alert" className="form-error">这位机器人已被移除。</p> : lab ? <LabPanel {...props} bot={bot} busy={busy} onBusy={setBusy} onClose={onClose}
        seed={seed} start={stops=>start(bot,stops)} onTask={id=>{onClose();onTask(id)}} onChat={(b,s)=>{onClose();onChat(b,s)}}/> :
        growth ? <BotGrowth onBusy={setBusy} link={link} bot={bot} partner={partner} profiles={profiles} tasks={tasks} bots={bots} workspaces={props.workspaces} onClose={onClose} /> :
        action.partnerIds ? <BotDuo onBusy={setBusy} link={link} bots={bots} groups={groups} initialIds={ids} onGroup={id => { onClose(); onGroup(id); }} onClose={onClose} /> :
        <Pocket link={link} bot={bot} tasks={tasks} onClose={onClose} onTask={id => { onClose(); onTask(id); }} />}
    </div>
    {resizeEdges.map(edge => (
      <div key={edge} className={`bot-action-resize bot-action-resize-${edge}`} data-active={size.resizing === edge || undefined}
        title="拖动调整弹窗大小 · 双击恢复默认" {...size.handleFor(edge)} />
    ))}
    <button type="button" className="bot-action-grip" data-testid="bot-action-resize-grip" data-active={size.resizing === "se" || undefined}
      aria-label={`调整${title}弹窗大小`} title="拖动或按方向键调整大小，双击或按回车恢复默认"
      {...size.grip} onClick={e => { if (e.detail === 0) size.reset(); }} />
  </Modal>;
}
function Pocket({ link, bot, tasks, onTask, onClose }: Pick<Props, "link" | "tasks" | "onTask"> & { bot: StudioBot; onClose(): void }) {
  const [items, setItems] = useState<BotItem[]>();
  const [stats, setStats] = useState<{ accepted: number; returned: number }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const failed = (e: unknown) => { if (active) setError(e instanceof Error ? e.message : String(e)); };
    void call(link, "GET /api/bots/:id/items", { id: bot.id }).then(rows => {
      if (active) setItems(rows.filter(item => !botItemClosed(item.status)));
    }).catch(failed);
    void call(link, "GET /api/bots/delivery-stats").then(rows => {
      const mine = rows.find(row => row.botId === bot.id)?.rows ?? [];
      if (active) setStats(mine.reduce((sum, row) => ({ accepted: sum.accepted + row.accepted, returned: sum.returned + row.returned }), { accepted: 0, returned: 0 }));
    }).catch(failed);
    return () => { active = false; };
  }, [bot.id, link]);
  const recent = tasks.filter(t => !t.archivedAt && !t.remote && !t.botId && (t.holderBot?.id === bot.id || t.capabilityBots?.some(b => b.id === bot.id) || t.botParticipation?.some(b => b.id === bot.id)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const badge = !stats ? "读取中…" : stats.accepted >= 100 ? "百次验收" : stats.accepted >= 10 ? "交付熟手" : stats.accepted ? "初次过关" : "新面孔";
  return <div className="bot-pocket">
    <div className="bot-pocket-hero">
      <div className="bot-pocket-intro">
        <BotAvatar name={bot.name} avatar={bot.avatar} size={52} />
        <div className="bot-pocket-identity">
          <div className="bot-pocket-name-row">
            <strong>{bot.name}</strong>
            <span className="ui-pill bot-pocket-rank"><b>22</b>{badge}</span>
          </div>
          <p>{bot.purpose || "准备好接收新任务了。"}</p>
        </div>
      </div>
      <div className="bot-pocket-stats">
        <div className="bot-pocket-metric">
          <span>验收通过</span>
          <strong>{stats?.accepted ?? "—"}</strong>
          <small>次</small>
        </div>
        <div className="bot-pocket-metric">
          <span>退回修改</span>
          <strong>{stats?.returned ?? "—"}</strong>
          <small>次</small>
        </div>
        <div className="bot-pocket-metric">
          <span>已装技能</span>
          <strong>{bot.skills?.length ?? 0}</strong>
          <small>项</small>
        </div>
        <div className="bot-pocket-metric">
          <span>未结待办</span>
          <strong>{items?.length ?? "—"}</strong>
          <small>条</small>
        </div>
      </div>
    </div>
    {error && <div role="alert" className="form-error">{error}</div>}
    <BotDesktop link={link} bot={bot} onClose={onClose} />
    <div className="bot-pocket-columns">
      <section className="bot-pocket-card">
        <div className="bot-pocket-card-head">
          <h3>最近关联的任务</h3>
          <span className="ui-pill">{recent.length}</span>
        </div>
        {recent.length ? <div className="bot-pocket-list">{recent.map(task => (
          <button type="button" className="bot-pocket-row" key={task.id} onClick={() => onTask(task.id)}>
            <span>{task.title}</span>
            <small className="ui-pill">{COLUMN_NAMES[task.column]}</small>
          </button>
        ))}</div> : <p className="bot-pocket-empty">还没有关联任务。把我拖到一张卡片上试试。</p>}
      </section>
      {!!items?.length && <section className="bot-pocket-card">
        <div className="bot-pocket-card-head">
          <h3>待办事项</h3>
          <span className="ui-pill">{items.length}</span>
        </div>
        <div className="bot-pocket-list">{items.slice(0, 6).map(item => (
          <div className="bot-pocket-row" key={item.id}>
            <span>{item.title}</span>
            <small className="ui-pill">{BOT_ITEM_STATUS_LABEL[item.status]}</small>
          </div>
        ))}</div>
      </section>}
    </div>
    <div className="bot-pocket-footer">
      <label className="bot-toys"><input type="checkbox" defaultChecked={readStored(toyKey) !== "0"} onChange={event => writeStored(toyKey, event.target.checked ? "1" : "0")} /> 趣味动作 · 牵引线、状态气泡和碰头动画</label>
      <details className="bot-pocket-tips"><summary>拖动小抄</summary><p>拖到回复上获取第二意见，拖到另一位机器人中间组队。按住 Shift 在不同资料上停留收集。进入画布后按住 Ctrl 圈住卡片中心。拖动单个头像到截图起点，按一下 Alt，继续拖动框选，松开左键加入草稿。按 Shift + Alt 开始框选可隐藏工作台。按 Esc 取消。</p></details>
    </div>
  </div>;
}
