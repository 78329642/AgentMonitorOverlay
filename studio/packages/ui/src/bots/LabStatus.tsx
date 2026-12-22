import { ChevronRight, FileWarning, Folder, GitFork, History, MessageSquarePlus, MessagesSquare, RefreshCcw } from "lucide-react";
import type { Session, StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import { relativeTime, SESSION_LOOK } from "../lib/status.js";
import { deskSessions, needsAttention, parallelWork, sharedEdits } from "./deskActivity.js";
import "./labStatus.css";

type Props = {
  newChat(): void; requests(): void; open(session: Session): void;
  bot: StudioBot; tasks: readonly Task[]; sessions: readonly Session[];
  link: HostLink; workspaces: readonly Workspace[];
};

function FailureNotice({ link, session }: { link: HostLink; session: Session }) {
  const [failed] = useLiveResource({
    initial: 0, reset: true,
    load: async () => (await call(link, "GET /api/sessions/:id/work-alerts", { id: session.id })).failed,
    reloadOn: e => (e.type === "item.appended" || e.type === "item.updated") && e.item.sessionId === session.id && e.item.type === "turn",
  }, [link.url, link.token, session.id, session.endedAt]);
  return failed >= 2 ? <small className="desk-failed"><RefreshCcw size={13}/>连续失败 {failed} 轮，查看报错</small> : null;
}

function ParallelNotice({ link, directory, group, own }: { link: HostLink; directory: string; group: Session[]; own: Set<string> }) {
  const ids = group.map(s => s.id).sort();
  const [edits] = useLiveResource<{ id: string; paths: string[] }[]>({
    initial: [], reset: true,
    load: () => Promise.all(ids.map(async id => {
      const result = await call(link, "GET /api/sessions/:id/work-alerts", { id }).catch(() => null);
      return { id, paths: result?.paths ?? [] };
    })),
    reloadDelay: 200,
    reloadOn: e => (e.type === "item.appended" || e.type === "item.updated") && ids.includes(e.item.sessionId) &&
      (e.item.type === "turn" || (e.item.type === "tool" && !!e.item.files?.length && e.item.status !== "running")),
  }, [link.url, link.token, JSON.stringify(ids)]);
  const shared = sharedEdits(directory, edits, own);
  const names = (sessions: Session[]) => sessions.map(s => s.title || "未命名会话").join("、");
  return <details className="desk-parallel">
    <summary>
      <span className="desk-signal"><GitFork size={15}/>{group.length} 个会话在同一目录并行工作</span>
      <span className="desk-sample">{names(group)}</span>
      {!!shared.length && <><span className="desk-signal desk-overlap"><FileWarning size={15}/>{shared.length} 个文件有重叠修改</span>
        <span className="desk-sample desk-paths">{shared.map(f => f.path).join("、")}</span></>}
      <ChevronRight size={15} className="desk-expand"/>
    </summary>
    <div className="desk-details">
      <div className="desk-directory"><Folder size={14}/>{directory}</div>
      {!!shared.length && <p>本轮共同修改的文件，请核对是否有冲突。</p>}
      {shared.map(file => <div key={file.path}><strong>{file.path}</strong>
        {file.ids.size < group.length && " · " + names(group.filter(s => file.ids.has(s.id)))}</div>)}
    </div>
  </details>;
}

export function LabStatus({ bot, tasks, sessions, newChat, requests, open, workspaces, link }: Props) {
  const { local, related, valid } = deskSessions(bot, tasks, sessions);
  const own = new Set(related.map(s => s.id));
  const parallel = parallelWork(valid, related, workspaces);
  const attention = related.filter(needsAttention).length;
  return <section className="bot-desk" data-testid="bot-desk" aria-label="执行记录">
    <header>
      <h3><MessagesSquare size={17}/>会话记录 <small>{related.length}</small>
        {attention > 0 && <span className="desk-attention">{attention} 个会话需要处理</span>}</h3>
      <button type="button" className="btn-ghost small" onClick={requests}><History size={14}/>查看请求记录</button>
      <button type="button" className="btn-primary small" disabled={!bot.enabled} onClick={newChat}><MessageSquarePlus size={14}/>起草新聊天</button>
    </header>
    {parallel.map(({ directory, sessions }) => <ParallelNotice key={directory} link={link} directory={directory} group={sessions} own={own}/>)}
    {!related.length && <p className="desk-empty">暂无关联会话</p>}
    {related.map(s => {
      const task = s.taskId ? local.get(s.taskId) : undefined;
      const title = s.title || task?.title || "未命名会话";
      const context = task && !task.botId && task.title !== title ? task.title : "";
      const limit = s.wake?.limit;
      return <button type="button" key={s.id} className="desk-session" onClick={() => open(s)}
        data-tone={needsAttention(s) ? "alert" : s.status} title={[context, title, limit?.message].filter(Boolean).join("\n")}>
        <span className="desk-status">{SESSION_LOOK[s.status].label}</span>
        <span className="desk-caption"><strong>{title}</strong>{context && <small>{context}</small>}
          {limit && <small className="desk-limit">{limit.message || "渠道限流"}</small>}
          {s.status === "error" && <FailureNotice link={link} session={s}/>}</span>
        <time dateTime={s.updatedAt} title={new Date(s.updatedAt).toLocaleString("zh-CN")}>{relativeTime(s.updatedAt)}</time>
        <ChevronRight size={15}/>
      </button>;
    })}
  </section>;
}
