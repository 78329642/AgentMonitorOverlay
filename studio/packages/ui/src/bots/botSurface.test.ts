import { describe, expect, it } from "vitest";
import type { StudioBot, Task, Workspace } from "@amo-studio/protocol";
import { briefText, joinReason, suggestions } from "./briefContent.js";
import { collect, insideLoop, materialKey, shakeDetector, surfaceNumbers, type BotMaterial } from "./botSurface.js";

const item = (key: string): BotMaterial => ({ kind: "task", title: key, key, text: "内容", hint: "安排" });

describe("bot drag", () => {
  it("03 counts real reversals only, resets after a pause or vertical travel", () => {
    const shake = shakeDetector();
    const go = (x: number, t: number, y = 10) => shake({ x, y }, t);
    expect([1, 2, 1, 2, 1, 50, 1].some((x, i) => go(x, i + 1))).toBe(false);
    expect(go(92, 1000)).toBe(false);
    expect(go(4, 1110, 120)).toBe(false);
    expect(go(90, 1150, 120)).toBe(false);
    expect(go(4, 1190, 120)).toBe(false);
    expect(go(90, 1220, 120)).toBe(false);
    expect(go(4, 1270, 120)).toBe(true);
  });
  it("04–13 distinct stable IDs, previews include only the requested object and editable instruction", () => {
    expect(new Set(Object.values(surfaceNumbers)).size).toBe(Object.keys(surfaceNumbers).length);
    for (const kind of Object.keys(surfaceNumbers) as BotMaterial["kind"][]) {
      const m = { ...item("目标"), kind, hint: "勿传", key: "private-key" };
      const text = briefText(suggestions([m])[0]![1], [m]);
      expect(text).toContain("目标"); expect(text).toContain("内容");
      expect(text).not.toContain("勿传"); expect(text).not.toContain("private-key");
    }
  });
  it("14 deduplicates a card in two views, separates kinds, stops at 20", () => {
    const bag: BotMaterial[] = [];
    collect(bag, item("A")); collect(bag, { ...item("A"), title: "新标题" });
    collect(bag, { ...item("A"), kind: "topic" });
    expect(bag.map(materialKey)).toEqual(["task:A", "topic:A"]);
    for (let i = 0; i < 30; i++) collect(bag, item(String(i)));
    expect(bag).toHaveLength(20);
    expect(suggestions(bag)[0]![0]).toBe("对照分析");
  });
  it("15 checks actual concave shape, either direction, empty stroke and horizontal segments", () => {
    const path = [[0, 0], [0, 80], [40, 80], [40, 40], [80, 40], [80, 0]].map(p => ({ x: p[0]!, y: p[1]! }));
    for (const loop of [path, [...path].reverse()]) {
      expect(insideLoop(loop, { x: 20, y: 60 })).toBe(true);
      expect(insideLoop(loop, { x: 60, y: 60 })).toBe(false);
    }
    expect(insideLoop([], { x: 0, y: 0 })).toBe(false);
  });
  it("16 excludes duplicates, active holders, disabled bots, remote or stale cards and project restrictions", () => {
    const bot = { enabled: true, id: "1" } as StudioBot;
    const task = { id: "2" } as Task;
    expect(joinReason(task, bot)).toBe("");
    for (const change of [{ archivedAt: "yesterday" }, { remote: true }, { holderSwitch: {} }, { holderBot: bot }, { capabilityBots: [bot] }, { botLead: { kind: "appointed", term: { botId: "1" } } }]) {
      expect(joinReason({ ...task, ...change } as Task, bot)).toBeTruthy();
    }
    expect(joinReason(task, undefined)).toBeTruthy();
    expect(joinReason(task, bot, { allowedBotIds: [] } as unknown as Workspace)).toContain("项目");
    expect(joinReason(task, { ...bot, enabled: false })).toBeTruthy();
  });
});
