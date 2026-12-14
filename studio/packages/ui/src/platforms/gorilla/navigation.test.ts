import { describe, expect, it } from "vitest";
import { gorillaAttentionOf, settingsForAttention } from "./navigation.js";

describe("猩球 Focus 跳转", () => {
  it("按待办类型定位到对应工单、聊天确认或接单检查状态", () => {
    expect(settingsForAttention({ kind: "intake", id: "ticket" })).toEqual({ section: "board", boardPage: "dispatch", attentionId: "ticket" });
    expect(settingsForAttention({ kind: "chat", id: "request" })).toEqual({ section: "chat", attentionId: "request" });
    expect(settingsForAttention({ kind: "error", id: "intake-error" })).toEqual({ section: "board", boardPage: "rules" });
  });

  it("跨窗口只传目标类型与 ID，忽略格式错误的目标", () => {
    expect(gorillaAttentionOf({ kind: "chat", id: "request", approve: true })).toEqual({ kind: "chat", id: "request" });
    for (const value of [null, "chat", { kind: "intake", id: "" }, { kind: "chat", id: 4 }, { kind: "other", id: "ticket" }]) {
      expect(gorillaAttentionOf(value)).toBeUndefined();
    }
  });
});
