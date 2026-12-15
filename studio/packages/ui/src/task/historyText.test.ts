import { expect, test } from "vitest";
import { composeAnnotationRefs, composeRoleUpdate, withFileRefs } from "@amo-studio/protocol";
import { historyText } from "./historyText.js";

test("history removes AMO context in reverse order while preserving typed mentions and files", () => {
  const context = "[AMO_SHARED_CONTEXT:abc]\n共同需求轻量引用。\n{}";
  const files = ["C:/project/a.ts"];
  const input = withFileRefs("看看 @任务甲\n\n提到的任务：\n- @任务甲：task-a", files);
  const annotated = composeAnnotationRefs(input, [{ n: 1, quote: "引用", note: "备注" }]);
  expect(historyText(composeRoleUpdate(annotated, ["更新"]) + "\n\n" + context)).toBe(withFileRefs("看看 @任务甲", files));
  expect(historyText(context)).toBe("");
  expect(historyText("说明 [AMO_SHARED_CONTEXT:abc] 的意思")).toBe("说明 [AMO_SHARED_CONTEXT:abc] 的意思");
});
