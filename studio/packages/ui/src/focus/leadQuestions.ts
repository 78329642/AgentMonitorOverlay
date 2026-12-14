import { useRef } from "react";
import type { DecisionRequest, PlaneBotAttention, SessionItem, StateSnapshot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import { useStoredIds } from "../lib/storedIds.js";
import { pendingPrompts } from "./managedAttention.js";
import type { LeadReviewAttention } from "./leadAttention.js";

// A conversational question has no request id. Only consider the last completed reply,
// never a quoted question, a command example, or a turn the person has already answered.
export function leadQuestionId(items: readonly SessionItem[]) {
  const last = items.findLast((item) => item.type === "agent" || item.type === "user" || item.type === "question");
  if (last?.type !== "agent" || last.streaming) return;
  const text = last.markdown.replace(/```[\s\S]*?(?:```|$)/g, "").replace(/^\s*>.*$/gm, "").replace(/`[^`\n]*`/g, "").trim();
  const question = /[？?][*）)\s]*$|(?:你|您|是否|要不要|可以吗|怎么|哪|何时|多少)[^。\n]{0,80}[？?]/;
  const request = /(?:^|[。！\n，,：:\s])(?:请[你您]?|(?:还需要|需要|等|等待|想请)[你您])(?:再|先|来|帮忙)?(?:确认|选|决定|拍板|告诉我|回复|补充|提供|指定)/;
  if (question.test(text) || request.test(text)) return last.id;
}

export function useFocusPrompts(link: HostLink | null, state: StateSnapshot | null, decisions: readonly DecisionRequest[], jobs: readonly PlaneBotAttention[], reviews: readonly LeadReviewAttention[]) {
  const prompts = pendingPrompts(state, decisions, jobs);
  const dismissed = useStoredIds("amo.focusDismissedLeadQuestions");
  const leads = new Map(state?.tasks.filter((t) => t.lead && !t.managerTaskId && !t.archivedAt && !t.remote && t.column !== "done").map((t) => [t.id, t]));
  const covered = new Set([...decisions.map((d) => d.taskId), ...reviews.map((r) => r.task.id),
    ...jobs.filter((j) => j.state === "awaiting-user" || j.state === "review").map((j) => j.rootTaskId ?? j.taskId)]);
  const candidates = state?.sessions.filter((s) => {
    const task = s.taskId && leads.get(s.taskId);
    if (!task || covered.has(task.id) || s.archivedAt || s.botConversation || s.kind !== "main" || (s.status !== "idle" && s.status !== "completed")) return false;
    return task.botLead?.kind !== "appointed" || (task.botLead.term.sessionId === s.id && task.botLead.term.runState === "idle");
  }) ?? [];
  const version = (s: typeof candidates[number]) => JSON.stringify([link?.url, s.id, s.endedAt ?? s.updatedAt]);
  const key = JSON.stringify(candidates.map(version));
  // Reuse unchanged tails when a different lead finishes a turn.
  const cache = useRef(new Map<string, Promise<string | undefined>>());
  const [questions] = useLiveResource({
    initial: new Map<string, string | undefined>(),
    load: link ? async () => {
      const next = new Map<string, Promise<string | undefined>>();
      for (const s of candidates) {
        const id = version(s);
        next.set(id, cache.current.get(id) ?? call(link, "GET /api/sessions/:id/items", { id: s.id }, undefined, { tail: "12" })
          .then(leadQuestionId).catch(() => { next.delete(id); return undefined; }));
      }
      cache.current = next;
      return new Map(await Promise.all([...next].map(async ([id, value]) => [id, await value] as const)));
    } : null,
  }, [link, key]);
  const plain = new Map<string, string>();
  for (const s of candidates) {
    const id = questions.get(version(s));
    if (id && !dismissed.has(id)) {
      plain.set(s.id, id);
      prompts.waiting.push(s);
    }
  }
  return { ...prompts, plain, dismiss: dismissed.toggle };
}
