import { describe, expect, it } from "vitest";
import { botDispatch } from "./botDispatch.js";

describe("botDispatch", () => {
  const bots = [{ name: "小紫", id: "a" }, { name: "小紫2", id: "b" }, { name: "薄荷", id: "c" }];
  it("keeps list numbers out of the previous assignment and matches the longest name", () => {
    const result = botDispatch("1. @小紫 画界面\n2. @小紫2 写代码\n3、@薄荷 跑测试", bots);
    expect([...result!.messages!]).toEqual([["a", "画界面"], ["b", "写代码"], ["c", "跑测试"]]);
  });
  it("shares a section across adjacent recipients and groups repeated instructions", () => {
    const result = botDispatch("@小紫 @小紫2 一起讨论\n保留记录\n@薄荷 测试\n@小紫 画图", bots);
    expect([...result!.messages!]).toEqual([["a", "一起讨论\n保留记录\n\n画图"], ["b", "一起讨论\n保留记录"], ["c", "测试"]]);
  });
  it("rejects an unfinished assignment and leaves ordinary mentions alone", () => {
    expect(botDispatch("@小紫 设计 @薄荷 ", bots)?.error).toBeTruthy();
    expect(botDispatch("问问 @小紫 和 @薄荷", bots)).toBeUndefined();
    expect(botDispatch("@小紫 @薄荷 一起讨论", bots)).toBeUndefined();
  });
});
