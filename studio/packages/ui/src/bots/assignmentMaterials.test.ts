import { expect, it } from "vitest";
import { withFileRefs } from "@amo-studio/protocol";
import { arrange, assignmentDraft, assignmentMessage } from "./assignmentMaterials.js";

it("renumbers all mentions of one material, including beside a file, and blocks dangling references", () => {
  const text = withFileRefs("【图片 1：a】【资源 1：req.md】【图片 2：b】【图片 1：a】", [{ path: "req.md", note: "文中资源 1" }]);
  const draft = assignmentDraft({ text, ids: ["one", "two"] });
  const sorted = arrange(draft, 2, 0);
  expect(sorted.text).toBe("【图 2】【文件 1】【图 1】【图 2】");
  expect(assignmentMessage(sorted)).toEqual({ text: text.replaceAll("图片 1：a", "图片 2：a").replace("图片 2：b", "图片 1：b"), attachments: ["two", "one"] });
  const removed = arrange(sorted, 1);
  expect(removed.text).toBe("【已删除：a】【文件 1】【图 1】【已删除：a】");
  expect(() => assignmentMessage(removed)).toThrow("已删除");
  expect(() => assignmentMessage({ ...draft, text: "【图 3】" })).toThrow("找不到");
});
