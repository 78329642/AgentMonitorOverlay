import { expect, it } from "vitest";
import type { Session, WorkCheck } from "@amo-studio/protocol";
import { checkCategory, checkGroups, waitLabel } from "./checkAttention.js";
import type { LeadReviewAttention } from "./leadAttention.js";

it("uses one key per delivery across checks, existing attention and the taskbar", () => {
  const row = { taskId: "one", trigger: "delivery", key: "result:v1", resultId: "v1", mode: "analyze" } as WorkCheck;
  const events: WorkCheck[] = [row, { ...row, trigger: "screen", seen: true }];
  const group = checkGroups(events, [], new Set());
  expect(group.extra).toHaveLength(1);
  expect(checkCategory(group.extra[0]!)).toBe("待验收");
  expect(checkGroups(events, [{ resultId: "v1" } as LeadReviewAttention], new Set()).extra).toHaveLength(0);
  expect(checkGroups(events, [], new Set(["one"])).groups.size).toBe(0);
  expect(checkCategory([{ ...row, mode: "propose" }])).toBe("待决定");
  expect(checkCategory([{ ...row, dispatch: "blocked" }])).toBe("异常");
  const failure = checkGroups([{ ...row, key: "failure:x", resultId: undefined, trigger: "failures" }], [], new Set());
  expect(failure.duplicates({ taskId: "one", status: "error" } as Session)).toBe(true);
  expect(failure.duplicates({ taskId: "two", status: "error" } as Session)).toBe(false);
});

it("does not infer waiting time without a valid event timestamp", () => {
  const now = Date.parse("2026-12-21T11:00:00Z");
  expect(waitLabel(undefined, now)).toBe("");
  expect(waitLabel("unknown", now)).toBe("");
  expect(waitLabel("2026-12-21T11:02:00Z", now)).toBe("");
  expect(waitLabel("2026-12-21T10:42:00Z", now)).toBe("已等 18 分钟");
});
