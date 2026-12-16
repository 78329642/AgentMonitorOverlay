import { describe, expect, it } from "vitest";
import { mentionPickKind, mentionTargetKind, REF_KIND_TAGS } from "./refKinds.js";

describe("refKinds", () => {
  it("maps composer mention picks to unified ref link kinds", () => {
    expect(mentionPickKind({ kind: "task", id: "t1" })).toBe("task");
    expect(mentionPickKind({ kind: "topic", id: "tp1" })).toBe("topic");
    expect(mentionPickKind({ kind: "project", id: "w1", path: "E:/repo" })).toBe("project");
    expect(mentionPickKind({ kind: "session", id: "s1", taskId: "t1" })).toBe("session");
    expect(mentionPickKind({ kind: "bot", id: "b1" })).toBe("bot");
    expect(mentionPickKind({ kind: "commit", push: false })).toBe("action");
    expect(mentionPickKind({ kind: "subsession", spec: { profileId: "p", modelId: null, model: "m", modelName: "Opus" } })).toBe("action");
  });

  it("maps sent message mentions and details back to semantic kinds", () => {
    expect(mentionTargetKind("MergeGame主玩法", "AMO 任务 task-1")).toBe("task");
    expect(mentionTargetKind("Merge服务器联调", "AMO 专题 tp-1")).toBe("topic");
    expect(mentionTargetKind("JellybeanUnity", "AMO 项目 ws-1，文件夹 E:/repo")).toBe("project");
    expect(mentionTargetKind("超长会话标题", "AMO 会话 s-1，属于任务 task-1")).toBe("session");
    expect(mentionTargetKind("快速提交", "提交、拉取合并")).toBe("action");
    expect(mentionTargetKind("子会话·Opus·高", 'session_start 带 setup: "子会话·Opus·高"')).toBe("action");
    expect(REF_KIND_TAGS.session).toBe("会话");
    expect(REF_KIND_TAGS.url).toBe("网页");
  });
});
