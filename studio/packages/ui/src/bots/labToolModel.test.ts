import { expect, it } from "vitest";
import type { BotSuggestion, SessionItem } from "@amo-studio/protocol";
import { editMap, groupWishes, readWishes } from "./labToolModel.js";

it("68 pools only pending suggestions without losing authors or distinct actions", () => {
  const wish = (title: string, id: string, status: BotSuggestion["status"] = "open"): BotSuggestion => ({
    title, id, status, botId: id, sessionId: null, action: "给" + id + "安装", reason: "", createdAt: "", updatedAt: "",
  });
  const list = [wish("新工具", "A"), wish(" 查  Prefab ", "B"), wish("查 prefab", "C"), wish("查 Prefab", "D", "adopted")];
  expect(groupWishes(list)).toEqual([[list[1], list[2]], [list[0]]]);
  expect(readWishes([42, { value: "x" }, "  ", "A", "A", "B"])).toEqual(["A", "B"]);
  expect(readWishes(null)).toEqual([]);
});

it("90 groups successful edits by full directory and normalizes separator differences", () => {
  const item = (path: string, success = true): SessionItem => ({
    type: "tool", kind: "edit", name: "edit", status: success ? "completed" : "failed", files: [{ path, change: "add", added: 1, removed: 0 }],
    id: path, createdAt: "", seq: 0, sessionId: "one", summary: "",
  });
  expect(editMap([item("Assets\\UI\\Page.cs"), item("Assets/UI/Page.cs"), item("Assets/B/Page.cs"), item("a.md"), item("not-saved", false)])).toEqual([
    { dir: "Assets/UI/", files: [["Page.cs", 2]] }, { dir: "Assets/B/", files: [["Page.cs", 1]] }, { dir: "根目录", files: [["a.md", 1]] },
  ]);
});
