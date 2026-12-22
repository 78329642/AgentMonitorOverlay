import { describe, expect, it } from "vitest";
import type { BotDeliveryStat, Task } from "@amo-studio/protocol";
import { botResponsibleTasks, holderOriginSummary, holderRecordText, projectRecord } from "./holder.js";

const bot = { id: "b1", name: "小橙", profileId: "p1" };
const card = (x: Partial<Task>) => ({ id: "t", title: "卡", workspaceId: "w1", column: "doing", updatedAt: "2026-12-11T00:00:00.000Z", holderBot: bot, ...x }) as Task;
const stat = (x: Partial<BotDeliveryStat>): BotDeliveryStat => ({ workspaceId: "w1", accepted: 0, returned: 0, lastAt: "2026-12-11T00:00:00.000Z", ...x });

describe("Bot 持卡 step 6: held cards and delivery record", () => {
  it("counts unfinished assignments once, excluding borrowed capabilities, chat, done, archived and remote cards", () => {
    const tasks = [
      card({ id: "old", updatedAt: "2026-12-10T00:00:00.000Z" }),
      card({ id: "new", column: "review", updatedAt: "2026-12-11T01:00:00.000Z" }),
      card({ id: "done", column: "done" }),
      card({ id: "archived", archivedAt: "2026-12-11T00:00:00.000Z" }),
      card({ id: "chat", botId: bot.id }),
      card({ id: "borrowed", holderBot: undefined, capabilityBots: [bot] }),
      card({ id: "remote", remote: {} } as Partial<Task>),
      card({ id: "other", holderBot: { ...bot, id: "b2" }, capabilityBots: [bot] }),
      card({ id: "none", holderBot: undefined }),
    ];
    expect(botResponsibleTasks("b1", tasks).map((t) => t.id)).toEqual(["new", "old"]);
  });

  it("aggregates both active lead cards and held execution cards for the sidebar Bot panel", () => {
    const leadTerm = (botId: string, state: "active" | "handing-off" = "active") => ({
      kind: "appointed" as const,
      term: { termId: "term-1", generation: 1, botId, name: "小橙", sessionId: "s1", state, runState: "idle" as const, startedAt: "2026-12-11T00:00:00.000Z" },
    });
    const tasks = [
      card({ id: "exec", updatedAt: "2026-12-11T01:00:00.000Z" }),
      card({ id: "lead-active", lead: true, holderBot: undefined, updatedAt: "2026-12-11T02:00:00.000Z", botLead: leadTerm("b1", "active") }),
      card({ id: "lead-handoff", lead: true, holderBot: undefined, updatedAt: "2026-12-11T03:00:00.000Z", botLead: leadTerm("b1", "handing-off") }),
      card({ id: "lead-other", lead: true, holderBot: undefined, botLead: leadTerm("b2", "active"), capabilityBots: [bot] }),
      card({ id: "done", column: "done" }),
    ];
    expect(botResponsibleTasks("b1", tasks).map((t) => t.id)).toEqual(["lead-handoff", "lead-active", "exec"]);
  });

  it("formats holder origin labels clearly for route, lead dispatch, lead switch and person", () => {
    expect(holderOriginSummary(card({ holderSource: "route", holderReason: "派工组「默认」· 复杂 UI" }))).toEqual({ badge: "路线指派", detail: "派工组「默认」· 复杂 UI" });
    expect(holderOriginSummary(card({ holderSource: "lead", holderGeneration: 1, holderReason: "熟悉侧栏" }))).toEqual({ badge: "主控派", detail: "熟悉侧栏" });
    expect(holderOriginSummary(card({ holderSource: "lead", holderGeneration: 2, holderReason: "换人收尾" }))).toEqual({ badge: "主控换", detail: "换人收尾" });
    expect(holderOriginSummary(card({ holderSource: "person" }))).toEqual({ badge: "人工指派", detail: undefined });
  });

  it("sums a project's execution rows across models and routes, leaving lead terms and other projects out", () => {
    const rows = [stat({ accepted: 2, returned: 1, model: "a" }), stat({ accepted: 1, model: "b", routeKey: "ui" }), stat({ accepted: 5, lead: true }), stat({ workspaceId: "w2", returned: 4 })];
    expect(projectRecord(rows, "w1")).toEqual({ accepted: 3, returned: 1 });
    expect(holderRecordText(rows, "w1", 2)).toBe("这个工程验收 3 次、退回 1 次 · 负责 2 项未完成任务");
    expect(holderRecordText(rows, "w3", 0)).toBe("这个工程还没有验收记录 · 负责 0 项未完成任务");
  });
});
