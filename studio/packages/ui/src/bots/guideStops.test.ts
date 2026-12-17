import { expect, it } from "vitest";
import { guidePrompt, guideSteps, type Stop } from "./guideStops.js";
import { labNames } from "./labFlags.js";
const stops = ["按钮","背景"].map(title => ({title, key:"hidden", element:{} as Element, note:"private"}));
it("65/93 only send titles, map each known object once, never resolve model-supplied selectors",()=>{
  const prompt = guidePrompt(stops);
  expect(prompt).not.toMatch(/hidden|private/);
  const chosen = guideSteps(stops,"2 | 核对明度\n5 | 未知\n0 | 越界\nbody | 越界\n2 | 重复\n1｜检查按钮");
  expect(chosen.map(x=>x.note)).toEqual(["核对明度","检查按钮"]);
  expect(chosen[0]!.element).toBe(stops[1]!.element);
  expect(guideSteps(stops,"1 | " + "测".repeat(900))[0]!.note.length).toBe(180);
});
it("62–93 have unique names and permanent numbers",()=>{
  expect(new Set(labNames).size).toBe(37);
  expect(labNames[98-62]).toBe("视频选帧");
  expect(labNames[70-62]).toBe("记忆保险箱");
  expect(labNames[93-62]).toBe("机器人导览");
});
