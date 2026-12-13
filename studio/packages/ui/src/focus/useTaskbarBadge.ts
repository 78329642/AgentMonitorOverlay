import { useEffect, useState } from "react";
import { type PlaneBotAttention } from "@amo-studio/protocol";
import type { HostState } from "../host/useHostState.js";
import { useOpenDecisions } from "../collab/DecisionPanel.js";
import { usePendingProposals } from "../planning/ProposalsPanel.js";
import { useTaskPlans } from "../taskplans/TaskPlans.js";
import { useRelays } from "../relays/Relays.js";
import { useWaitingQuestionList } from "../canvas/useCallouts.js";
import { useSettings } from "../settings/useSettings.js";
import { unseenSessions, useSessionSeen, withGrants } from "../lib/sessionSeen.js";
import { needsPerson } from "../lib/status.js";
import { useStoredIds } from "../lib/storedIds.js";
import { ALSO_MINE_KEY } from "./pins.js";
import { decisionNeedsPerson, replyNeedsPerson } from "./managedAttention.js";
import { planeBotNeedsAttention, planeBotTaskIds } from "../teamtasks/planeBotAttention.js";
import type { LeadReviewAttention } from "./leadAttention.js";

const NO_LINK = { url: "", token: "" };

/** Same pending items as Focus, owned by the workbench so closing Focus cannot stop the badge. */
export function useTaskbarBadge(host: HostState, planeJobs: readonly PlaneBotAttention[], leadReviews: readonly LeadReviewAttention[]): void {
  const live = host.kind === "ready" ? host.state : null;
  const link = host.kind === "ready" ? host.link : null;
  const noLink = link ?? NO_LINK;
  const decisions = useOpenDecisions(noLink);
  const proposals = usePendingProposals(noLink);
  const plans = useTaskPlans(noLink);
  const relays = useRelays(noLink);
  const questions = useWaitingQuestionList(link);
  const settings = useSettings(noLink);
  const seenHere = useSessionSeen();
  const seen = live ? withGrants(seenHere, live.tasks, live.sessions) : seenHere;
  const planeWorkers = planeBotTaskIds(planeJobs);
  const waiting = live?.sessions.filter((s) => !s.archivedAt && needsPerson(s.status) && !planeWorkers.has(s.taskId ?? "")) ?? [];
  const finished = live ? unseenSessions(live.sessions, seen).filter((s) => !waiting.includes(s) && !planeWorkers.has(s.taskId ?? "") && replyNeedsPerson(s, live.tasks, live.sessions)) : [];
  const count = live ? waiting.length + finished.length
    + leadReviews.filter((item) => !planeWorkers.has(item.task.id)).length
    + decisions.filter((d) => !planeWorkers.has(d.taskId ?? "") && decisionNeedsPerson(d, live.tasks) && live.sessions.some((s) => s.id === d.sessionId && !s.archivedAt)).length
    + planeJobs.filter(planeBotNeedsAttention).length
    + (settings?.disabledFeatures.includes("planning") ? 0 : proposals.length)
    + plans.filter((p) => p.state === "open").length + relays.filter((r) => r.state === "pending").length
    + Object.keys(questions).filter((id) => live.topics.some((t) => t.id === id && !t.archivedAt)).length
    : 0;
  useEffect(() => {
    window.amo?.setTaskbarBadge?.(count, badgeImage(count));
  }, [count]);
}

/** Windows overlays are raster images; draw at twice their nominal size for high DPI taskbars. */
export function badgeImage(count: number): string | null {
  if (count <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#303238";
  ctx.beginPath();
  ctx.arc(16, 16, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 ${count > 99 ? 14 : count > 9 ? 18 : 23}px "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(count > 99 ? "99+" : String(count), 16, 17);
  return canvas.toDataURL("image/png");
}
