import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, CheckCircle2, ClipboardCheck, History, PauseCircle, RefreshCw, RotateCcw, Terminal, TriangleAlert, WifiOff, X } from "lucide-react";
import type { RecoveryAction, RecoveryIssue, RecoveryKind, RecoveryRecord, RecoverySnapshot, Task, Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { Modal } from "../lib/Modal.js";
import { relativeTime } from "../lib/status.js";
import "./recovery.css";

const kinds = {
  network: ["连接中断", WifiOff], restart: ["重启中断", RotateCcw], review: ["待主控复查", ClipboardCheck],
  command: ["等待命令恢复", Terminal], stopped: ["会话暂停", PauseCircle], error: ["会话异常", TriangleAlert],
} as const;
const outcomes = { sending: "发送中", sent: "已送达", queued: "排队中", failed: "未送达", unknown: "待核实", ignored: "已忽略" };
const tabs = ["待处理", "暂停与忽略", "恢复记录"] as const;
const stamp = (at: string) => new Date(at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
interface Props {
  link: HostLink;
  tasks: readonly Task[];
  workspaces: readonly Workspace[];
  onOpen(task: Task, sessionId?: string): void;
}

function StateIcon({ kind }: { kind: RecoveryKind }) {
  const Icon = kinds[kind][1];
  return <span className={"rc-icon rc-" + kind}><Icon size={17} aria-hidden="true" /></span>;
}

export function RecoveryCenter(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="bar-btn labeled recovery-entry" onClick={() => setOpen(true)} data-testid="recovery-open">
      <Activity size={15} aria-hidden="true" />任务恢复中心
    </button>
    {open && <RecoveryDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function RecoveryDialog({ link, tasks, workspaces, onOpen, close }: Props & { close(): void }) {
  const [snapshot, setSnapshot] = useState<RecoverySnapshot>();
  const [tab, setTab] = useState<number>(0);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const active = useRef<"quiet" | "user" | null>(null);
  const request = useRef(0);
  const refresh = useCallback(async (action?: RecoveryAction, quiet = false) => {
    if (active.current && (quiet || active.current === "user")) return;
    active.current = quiet ? "quiet" : "user";
    const version = ++request.current;
    if (!quiet) setBusy(true);
    try {
      const data = action ? await call(link, "POST /api/task-recovery", {}, action) : await call(link, "GET /api/task-recovery");
      if (version !== request.current) return;
      setSnapshot(data);
      setError("");
      if (action && action.action !== "configure") {
        const result = data.history.find(r => r.issueId === action.issueId);
        setReceipt(result?.detail ?? "状态已更新，请查看恢复记录。");
      } else if (!quiet) setReceipt("");
    } catch (e) {
      if (version !== request.current) return;
      setReceipt("");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (version === request.current) { active.current = null; setBusy(false); }
    }
  }, [link]);
  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => { if (!document.hidden) void refresh(undefined, true); }, 15_000);
    return () => window.clearInterval(t);
  }, [refresh]);

  const byId = new Map(tasks.map(t => [t.id, t]));
  const names = new Map(workspaces.map(w => [w.id, w.name]));
  const project = (task?: Task) => task ? names.get(task.workspaceId) : undefined;
  const matches = (row: RecoveryIssue | RecoveryRecord) => {
    const t = byId.get(row.taskId);
    return [t?.title, project(t), row.detail, kinds[row.kind][0]].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  };
  const rest = (row: RecoveryIssue) => row.kind === "stopped" || row.ignored;
  const issues = snapshot?.issues ?? [];
  const groups = [issues.filter(r => !rest(r)), issues.filter(rest), snapshot?.history ?? []];
  const records = groups[tab]!.filter(matches);
  const open = (task: Task, sessionId?: string) => { close(); onOpen(task, sessionId); };

  return <Modal label="任务恢复中心" className="recovery-center" testId="recovery-center" portal onClose={close}>
    <header className="rc-header">
      <Activity size={20} aria-hidden="true" /><h2 className="modal-title">任务恢复中心</h2>
      <span>本机全部项目</span>
      <button type="button" className="bar-btn" aria-label="刷新恢复状态" title="刷新恢复状态" disabled={busy} onClick={() => void refresh()}><RefreshCw size={15}/></button>
      <button type="button" className="bar-btn" aria-label="关闭" onClick={close}><X size={17}/></button>
    </header>
    <section className="rc-policy">
      <label><input type="checkbox" role="switch" checked={!!snapshot?.enabledSince} disabled={busy || !snapshot}
        onChange={e => void refresh({ action: "configure", enabled: e.target.checked })} />自动恢复新异常</label>
      <p>连接或重启中断后等 1 分钟重试，仍中断则再等 3 分钟。主控空闲 5 分钟仍有新交付时提醒一次。恢复会消耗模型用量。</p>
      <p>手动停止的会话保持暂停。主控单独登记的命令复查不受此开关影响。</p>
    </section>
    <div className="rc-tools">
      {tabs.map((title, i) => <button key={title} type="button" aria-pressed={tab === i} onClick={() => { setTab(i); setReceipt(""); }}>
        {i === 2 && <History size={14} aria-hidden="true"/>}{title}<span>{groups[i]!.length}</span>
      </button>)}
      <input className="field" type="search" placeholder="搜索任务、项目或原因" aria-label="搜索恢复中心" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {receipt && <p className="rc-receipt" role="status">{receipt}</p>}
    <div className="rc-list" key={tab} aria-busy={busy}>
      {!records.length && <div className="rc-empty">
        <CheckCircle2 size={28} strokeWidth={1.5}/>
        <strong>{!snapshot ? error ? "暂时无法读取任务" : "正在检查任务…" : query.trim() ? "没有匹配的任务" : ["当前没有需要恢复的任务", "没有暂停或忽略的任务", "还没有恢复记录"][tab]}</strong>
        {!query.trim() && snapshot && <span>{["中断的会话和需要主控复查的任务会显示在这里。", "在原会话发送新消息即可继续已停止的工作。", "手动和自动处理的结果会保留在这里。"][tab]}</span>}
      </div>}
      {records.map(row => {
        const task = byId.get(row.taskId);
        const history = "outcome" in row ? row : undefined;
        const issue = "since" in row ? row : undefined;
        const time = issue?.since ?? history!.at;
        const lead = row.kind === "review" || row.kind === "command";
        const actionable = issue && !issue.blocked && !issue.ignored;
        const note = issue && (issue.ignored ? "本次已忽略" : issue.blocked ?? issue.manualReason ??
          (issue.kind === "command" ? "同项目出现成功命令后提醒主控" : issue.automaticAt ? stamp(issue.automaticAt) + " 起自动处理" : "手动处理"));
        return <article key={row.id} className="rc-row">
          <StateIcon kind={row.kind} />
          <div className="rc-body">
            <div className="rc-meta"><strong>{kinds[row.kind][0]}</strong>{project(task) && <span>{project(task)}</span>}
              <time title={stamp(time)} dateTime={time}>{history ? stamp(time) : relativeTime(time)}</time>
            </div>
            <button type="button" className="rc-title" disabled={!task} onClick={() => task && open(task, row.sessionId)}>{task ? task.title || "未命名任务" : "任务不可用"}</button>
            {row.detail !== note && <p>{row.detail}</p>}
            {issue?.relatedTaskIds?.map(id => {
              const child = byId.get(id);
              return child && <button type="button" className="rc-child" key={id} onClick={() => open(child)}>↳ {child.title || "未命名任务"}</button>;
            })}
            {note && <div className="rc-note">{note}</div>}
          </div>
          <div className="rc-actions">
            {history && <span data-outcome={history.outcome}>{history.automatic ? "自动" : "手动"} · {outcomes[history.outcome]}</span>}
            {actionable ? <>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void refresh({ action: "recover", issueId: row.id })}>{lead ? "提醒主控" : "恢复会话"}</button>
              <button type="button" className="link-btn" disabled={busy} onClick={() => void refresh({ action: "ignore", issueId: row.id })}>{row.kind === "command" ? "取消等待" : "忽略本次"}</button>
            </> : task && <button type="button" className="btn-ghost" onClick={() => open(task, row.sessionId)}>打开会话</button>}
          </div>
        </article>;
      })}
    </div>
    <footer>只在原会话继续，不自动验收。{tab === 2 && "保留最近 100 条记录。"}<span>{snapshot && "上次检查 " + new Date(snapshot.checkedAt).toLocaleTimeString("zh-CN", { hour12: false })}</span></footer>
  </Modal>;
}
