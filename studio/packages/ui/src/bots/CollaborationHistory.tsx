import type { StudioBot, Task } from "@amo-studio/protocol";
import type { useBotWork } from "./BotWork.js";
import { IconChevronDown } from "../chat/icons.js";

// Use the already scope-filtered directory. A past contributor need not still be on the card.
export function CollaborationHistory({ bot, work, tasks, open }: {
  bot: StudioBot; work: ReturnType<typeof useBotWork>; tasks: readonly Task[]; open(id: string): void;
}) {
  const scope = new Set(work.board?.projects.map(p => p.id));
  const topics = new Set(work.board?.topics.map(t => t.id));
  const rows = tasks.filter(t => (!t.topicId || topics.has(t.topicId)) && !t.remote && !t.archivedAt && !t.botId && t.holderBot?.id !== bot.id && scope.has(t.workspaceId) &&
    (t.capabilityBots?.some(b => b.id === bot.id) || t.botParticipation?.some(b => b.id === bot.id && b.workspaceId === t.workspaceId)))
    .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!rows.length) return null;
  return <details className="bot-workspace-section" data-testid="bot-collaboration-history">
    <summary><IconChevronDown/>协作履历<span>{rows.length}</span></summary>
    {rows.map(t => <button key={t.id} type="button" className="bot-workspace-line" onClick={() => open(t.id)}>
      <span>{t.title || "未命名任务"}</span><small>{t.capabilityBots?.some(b => b.id === bot.id) ? "协作" : "曾协作"}</small>
    </button>)}
  </details>;
}
