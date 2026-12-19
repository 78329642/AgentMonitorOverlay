import { History, MessagesSquare } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { botItemClosed, BOT_ITEM_STATUS_LABEL, type BotItem, type Session, type StudioBot, type Task } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { needsPerson, SESSION_LOOK } from "../lib/status.js";
import { readStoredJson } from "../lib/stored.js";
import { showError, showToast } from "../lib/toast.js";
import { storedWatches } from "./watchActivity.js";
import { deskHistory, deskSessions, overlaps, sameDesk } from "./deskActivity.js";
import { useLab } from "./labFlags.js";
import { BotAvatar } from "./BotAvatar.js";
import { playful } from "./botToys.js";
import "./labStatus.css";

type Props = {
  newChat(): void; requests(): void;
  bot: StudioBot; tasks: readonly Task[]; sessions: readonly Session[]; bots: readonly StudioBot[];
  link: HostLink; onTask(id: string): void;
};
function Tile({ n, name, children, alert = false, wide = false }: { n: number; name: string; children: ReactNode; alert?: boolean; wide?: boolean }) {
  return <div className={"bot-desk-tile" + (wide ? " is-wide" : "")} data-alert={alert || undefined}><strong><b>{n}</b><span>{name}</span></strong><div className="bot-desk-tile-body">{children}</div></div>;
}

// This view only retains derived counters and tool summaries. Refresh is deliberate, as a transcript may be large.
function useHistory(link: HostLink, id: string, epoch: number) {
  const [result, setResult] = useState<{ id: string; epoch: number; data?: ReturnType<typeof deskHistory> }>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    void call(link, "GET /api/sessions/:id/items", { id }).then(items => {
      if (active) setResult({ id, epoch, data: deskHistory(items) });
    }).catch(() => { if (active) setResult({ id, epoch }); });
    return () => { active = false; };
  }, [link, id, epoch]);
  return result && result.id === id && result.epoch === epoch ? result : undefined;
}
const toolStatus = { running: "执行中", completed: "完成", failed: "失败", declined: "已拒绝" };

export function LabStatus({ bot, tasks, sessions, link, onTask, newChat, requests }: Props) {
  const enabled = useLab();
  const [picked, setPicked] = useState("");
  const [peer, setPeer] = useState("");
  const [epoch, refresh] = useState(0);
  const [notes, setNotes] = useState<BotItem[] | null>();
  const { local, valid, related } = deskSessions(bot, tasks, sessions);
  const current = related.find(s => s.id === picked) ?? related[0];
  const others = current ? valid.filter(s => sameDesk(current, s)) : [];
  const other = others.find(s => s.id === peer);
  const title = (s: Session) => [s.taskId && local.get(s.taskId)?.title, s.title || "未命名会话"].filter(Boolean).join(" · ");
  const open = (s: Session) => s.taskId && !local.get(s.taskId)?.botId ?
    <button type="button" className="link-btn" onClick={() => onTask(s.taskId!)}>{title(s)}</button> : <span>{title(s)}</span>;
  const history = [78, 79, 80, 81, 82, 84, 86, 89].some(n => enabled(n));
  const result = useHistory(link, history && current ? current.id : "", epoch);
  const compare = useHistory(link, enabled(84) && other ? other.id : "", epoch);
  const data = result?.data;
  const shared = data && compare?.data ? overlaps(data.edits, compare.data.edits) : [];
  const raised = related.filter(s => needsPerson(s.status) || s.status === "error");
  const concurrent = others.filter(s => s.status === "running");
  const watched = new Set(storedWatches(readStoredJson("amo.bots.watches")).filter(w => w.botId === bot.id && w.kind === "session").map(w => w.id));
  const listening = valid.filter(s => watched.has(s.id));
  const sticky = enabled(91);
  const sign = enabled(66) && raised.length ? "✋" : enabled(89) && data && data.failed >= 2 ? "🧭" : enabled(77) && current?.wake?.limit ? "🪫" :
    enabled(82) && data?.writing ? "🚧" : enabled(81) && data?.checks.some(t => t.status === "running") ? "🔍" :
    enabled(83) && current?.options?.permission === "read-only" ? "🛡" : enabled(91) && notes?.length ? "📝" : enabled(92) && listening.length ? "🍉" : "";
  useEffect(() => {
    if (!sticky) return;
    let active = true;
    setNotes(undefined);
    void call(link, "GET /api/bots/:id/items", { id: bot.id }).then(items => {
      if (active) setNotes(items.filter(i => !botItemClosed(i.status)));
    }).catch(() => { if (active) setNotes(null); });
    return () => { active = false; };
  }, [link, bot.id, epoch, sticky]);
  async function pack() {
    if (!current || !data) return;
    try {
      await navigator.clipboard.writeText([title(current), "会话 " + current.id, "工具报告的成功改动（未核对当前 Git 状态）", ...data.edits.map(p => "- " + p)].join("\n"));
      showToast({ key: "bot-desk-package", text: "已复制文件清单" });
    } catch { showError("无法复制文件清单，请检查剪贴板权限。"); }
  }
  return <div className="bot-desk" data-testid="bot-desk" data-toys={playful() || undefined}>
    <div className="orbit-history">
      <section className="orbit-pane"><h3><MessagesSquare/>会话记录 <small>{related.length} 个</small></h3>
        {related.map(s => <button type="button" key={s.id} aria-pressed={s.id === current?.id} className="orbit-session" onClick={() => { setPicked(s.id); setPeer(""); }}>
          <b>{title(s)}</b><small>{SESSION_LOOK[s.status].label} · {new Date(s.updatedAt).toLocaleString("zh-CN", { hour12: false })}</small>
        </button>)}
        {!related.length && <p className="settings-hint">暂无关联会话</p>}
      </section>
      <section className="orbit-pane"><h3><History/>执行记录</h3>
        {current && <><strong>{title(current)}</strong><p>{SESSION_LOOK[current.status].label} · 更新于 {new Date(current.updatedAt).toLocaleString("zh-CN", { hour12: false })}</p></>}
        <p>机器人　{bot.name}</p><p>执行环境　本地 Windows {current?.runtime}</p>
        <div className="settings-row"><button type="button" className="btn-ghost small" disabled={!bot.enabled} onClick={newChat}>起草新聊天</button>
          <button type="button" className="link-btn" onClick={requests}>查看请求记录</button></div>
      </section>
    </div>
    <details className="orbit-more" open={!!raised.length || undefined}>
      <summary>更多执行详情 · 待办、工具调用与文件改动</summary>
      <div className="bot-desk">
    <div className="bot-desk-top"><span className="bot-desk-face"><BotAvatar name={bot.name} avatar={bot.avatar} size={40} />
      {sign && <i key={sign} aria-hidden="true">{sign}</i>}</span>
      <div><strong>{bot.name} 的工位</strong><p>{related.length ? "关联任务和聊天共 " + related.length + " 个会话，包含其他成员的操作。点刷新更新记录。" : "暂无关联会话。开始聊天或加入任务后，再来查看工作记录。"}</p></div>
      <button type="button" className="btn-ghost small" onClick={() => refresh(n => n + 1)}>刷新</button>
    </div>
    <div className="bot-desk-grid">
      {enabled(66) && <Tile n={66} name="举手" alert={!!raised.length}>
        {raised.length ? raised.map(s => <div key={s.id}>{SESSION_LOOK[s.status].label} · {open(s)}</div>) : "暂无需要处理的会话"}
      </Tile>}
      {sticky && <Tile n={91} name="待办便签">{notes === undefined ? "读取中…" : !notes ? "读取失败，请刷新" : notes.length ? notes.map(i =>
        <div key={i.id}>{BOT_ITEM_STATUS_LABEL[i.status]} · {i.title}{i.waitNote && "　" + i.waitNote}</div>) : "没有未结事项"}</Tile>}
      {enabled(92) && <Tile n={92} name="旁听席">{listening.length ? listening.map(s => <div key={s.id}>{SESSION_LOOK[s.status].label} · {open(s)}</div>) : "拖到会话上，选择「旁听会话」"}</Tile>}
    </div>
    {current && (history || enabled(75) || enabled(77) || enabled(83)) && <>
      <div className="bot-desk-session-bar">
        <label className="bot-desk-session-label">当前检视会话</label>
        <select className="field" aria-label="工位会话" value={current.id} onChange={e => { setPicked(e.target.value); setPeer(""); }}>
          {related.map(s => <option key={s.id} value={s.id}>{SESSION_LOOK[s.status].label} · {title(s)}</option>)}
        </select>
      </div>
      <div className="bot-desk-grid">
        {enabled(75) && <Tile n={75} name="并行信号灯" alert={!!concurrent.length}>{concurrent.length ? concurrent.map(s => <div key={s.id}>同工作区正在运行 · {open(s)}</div>) : "未发现同工作区的其他运行会话"}</Tile>}
        {enabled(77) && <Tile n={77} name="限流提醒" alert={!!current.wake?.limit}>{current.wake?.limit?.message || "无已报告的限流信息"}</Tile>}
        {enabled(83) && <Tile n={83} name="权限盾牌">{current.options?.permission === "read-only" ? "只读权限" : current.options?.permission === "plan" ? "计划模式" : current.options?.permission || "渠道默认"}</Tile>}
      </div>
      {history && !data && <p className="bot-desk-loading">{result ? "会话记录读取失败，请刷新。" : "正在读取会话记录…"}</p>}
      {data && <div className="bot-desk-grid">
        {enabled(78) && <Tile n={78} name="钱包">{data.charged ? "渠道估费 " + data.costs.map(([unit, amount]) => Number(amount.toPrecision(8)) + " " + unit).join("、") + "（已结束 " + data.turns + " 轮中有 " + data.charged + " 轮报告）" : "渠道未报告费用"}</Tile>}
        {enabled(89) && <Tile n={89} name="迷路提醒" alert={data.failed >= 2}>最近连续失败 {data.failed} 轮{data.failed >= 2 && "，建议回看报错或请同伴复核。"}</Tile>}
        {enabled(79) && <Tile n={79} name="阅读书架">{data.reads.length ? <details><summary>{data.reads.length} 条不同的成功读取摘要</summary>{data.reads.map(r => <div key={r}>{r}</div>)}</details> : "无已记录的成功读取"}</Tile>}
        {enabled(80) && <Tile n={80} name="工具脚印">{data.recent.length ? data.recent.map(t => <div key={t.id}>{toolStatus[t.status]} · {t.summary || t.name}</div>) : "暂无工具调用"}</Tile>}
        {enabled(81) && <Tile n={81} name="搜索与审查">{data.checks.length ? data.checks.slice(0, 3).map(t => <div key={t.id}>{toolStatus[t.status]} · {t.summary || t.name}</div>) : "暂无搜索或审查记录"}</Tile>}
        {enabled(82) && <Tile n={82} name="施工记录">{data.writing && "正在编辑 · "}{data.edits.length ? <details><summary>成功改动 {data.edits.length} 个文件</summary>{data.edits.map(file => <div key={file}>{file}</div>)}</details> : "未记录成功改动"}</Tile>}
        {enabled(84) && <Tile n={84} name="文件红线" alert={!!shared.length} wide>
          {others.length ? <select className="field" aria-label="比对会话" value={other?.id ?? ""} onChange={e => setPeer(e.target.value)}>
            <option value="">选择同工作区会话比对</option>
            {others.map(s => <option key={s.id} value={s.id}>{title(s)}</option>)}
          </select> : "暂无同工作区会话"}
          {other && (!compare ? "比对中…" : !compare.data ? "读取失败，请刷新" : shared.length ? shared.map(file => <div key={file}>共同改过 · {file}</div>) : "未见相同路径")}
          <p>仅比较工具报告的改动路径，重叠不代表发生冲突。</p>
        </Tile>}
        {enabled(86) && <Tile n={86} name="打包"><button type="button" className="btn-ghost small" disabled={!data.edits.length} onClick={() => void pack()}>复制变更清单 · {data.edits.length} 个文件</button></Tile>}
      </div>}
    </>}
      </div>
    </details>
  </div>;
}
