import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { BotSidebarData, DecisionRequest, PlaneBotAttention, Session, Task } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import type { useLeadWorkStatus } from "../focus/leadAttention.js";
import { replyNeedsPerson } from "../focus/managedAttention.js";
import { unseenSessions, useSessionSeen, withGrants } from "../lib/sessionSeen.js";
import { useActiveSkin } from "../lib/skin.js";
import { needsPerson } from "../lib/status.js";
import { unreadBotHomes, useBots } from "./roster.js";
import { BOT_NAV_STATUS_LABELS, botNavStatusDetails, botNavTickets } from "./botNavStatus.js";

const EMPTY_SIDEBAR: BotSidebarData = { previews: {}, workers: [] };
export const statusLabels = BOT_NAV_STATUS_LABELS;

type Inputs = {
  enabled: boolean;
  link: HostLink; live: boolean; tasks: readonly Task[]; sessions: readonly Session[];
  decisions: readonly DecisionRequest[]; leadWork: ReturnType<typeof useLeadWorkStatus>; planeJobs: readonly PlaneBotAttention[];
};

// The sidebar and the team overview must count the same sessions, workers and tickets, even when the sidebar is folded.
function useActivityData({ enabled, link, live, tasks, sessions, decisions, leadWork, planeJobs }: Inputs) {
  const bots = useBots(link, enabled);
  const seen = useSessionSeen();
  const { maxSegments } = useActiveSkin().botStatus;
  const [detail] = useLiveResource({
    initial: EMPTY_SIDEBAR,
    load: enabled && live ? () => call(link, "GET /api/bots/sidebar") : null,
    reloadOn: (event) => event.type === "bots.changed" || event.type === "data.purged" || event.type === "workspace.upserted" ||
      event.type === "workspace.removed" || event.type === "topic.upserted" ||
      (event.type === "task.upserted" && !event.task.botId) ||
      (event.type === "session.upserted" && bots.some((bot) => bot.taskId && bot.taskId === event.session.taskId)) ||
      (event.type === "item.appended" && event.item.type === "agent" && event.item.streaming === false && sessions.some((session) =>
        session.id === event.item.sessionId && !!session.taskId && bots.some((bot) => bot.taskId === session.taskId))),
    reloadDelay: 250,
  }, [link, live, enabled]);
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const seenData = useMemo(() => withGrants(seen, tasks, sessions), [seen, tasks, sessions]);
  const unseen = useMemo(() => unseenSessions(sessions, seenData), [sessions, seenData]);
  const unseenReplies = useMemo(() => new Set(unreadBotHomes(bots, tasksById, unseen).map(({ session }) => session.id)), [bots, tasksById, unseen]);
  const reviewSessionIds = useMemo(
    () => new Set(unseen.filter((session) => !needsPerson(session.status) && replyNeedsPerson(session, tasks, sessions, bots)).map((session) => session.id)),
    [unseen, tasks, sessions, bots],
  );
  const ticketsByTask = useMemo(() => botNavTickets(planeJobs), [planeJobs]);
  if (!enabled) return null;
  const statusDetails = botNavStatusDetails(tasks, sessions, detail.workers, decisions, leadWork, planeJobs, ticketsByTask, maxSegments, reviewSessionIds);
  return { detail, tasksById, unseenReplies, ticketsByTask, statusDetails, reviews: leadWork.reviews };
}

const ActivityContext = createContext<ReturnType<typeof useActivityData> | null>(null);
export function BotActivityProvider({ children, ...inputs }: Inputs & { children: ReactNode }) {
  const value = useActivityData(inputs);
  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

export function useBotActivity() {
  const value = useContext(ActivityContext);
  if (!value) throw new Error("Missing BotActivityProvider");
  return value;
}
