import { expect, test } from "vitest";
import type { SessionItem } from "@amo-studio/protocol";
import { inputHistory, rememberInput, repeatedReferences } from "./inputHistory.js";
import { withMentionRefs, type MentionPick } from "../attach/mentions.js";

function row(sessionId: string, seq: number, text: string): Extract<SessionItem, { type: "user" }> {
  return { type: "user", sessionId, id: String(seq), seq, createdAt: new Date(seq).toISOString(), text, fromPerson: true };
}

test("plain duplicates inherit only unambiguous references from earlier identical messages", () => {
  const text = "@项目 @任务 @快速提交";
  const message = (id: string) => withMentionRefs(text, new Map<string, MentionPick>([
    ["项目", { kind: "project", id: "ws-a", path: "E:/a" }],
    ["任务", { kind: "task", id }],
    ["快速提交", { kind: "commit", push: true }],
  ]));
  const rows = [row("repeat", 1, message("a")), row("repeat", 2, message("b")), row("repeat", 3, text)];
  expect([...repeatedReferences(text, rows, 1).keys()]).toEqual(["项目", "任务"]);
  expect([...repeatedReferences(text.replace(" ", "\u00a0 "), rows, 1).keys()]).toEqual(["项目", "任务"]);
  expect([...repeatedReferences(text, rows).keys()]).toEqual(["项目"]);
  expect(repeatedReferences(text + "修改", rows).size).toBe(0);
});

test("merges repeated sends and standalone commands in input order, independent of acknowledgement order", () => {
  const id = "mixed";
  const rows = [row(id, 1, "重复"), row(id, 3, "重复\n\n【AMO：你的任务有变化】\n- 更新"), row(id, 6, "重复")];
  rememberInput(id, "重复", new Map(), { at: 5, previous: "3", sent: "重复" });
  rememberInput(id, "/context", new Map(), { at: 4 });
  rememberInput(id, "重复 ", new Map(), { at: 2, previous: "1", sent: "重复" });
  expect(inputHistory(id, rows, true).map(e => "draft" in e ? e.draft : e.text)).toEqual(["重复", "重复 ", "/context", "重复"]);
  expect(inputHistory("other", rows, true)).toEqual([]);
});

test("omits cancelled and automatic rows and drops removed mention settings", () => {
  const id = "queue";
  rememberInput(id, "撤回", new Map(), { at: 1, sent: "撤回" });
  rememberInput(id, "完成", new Map([["快速提交", { kind: "commit", push: true }]]), { at: 3, sent: "完成" });
  const entries = inputHistory(id, [{ ...row(id, 1, "撤回"), queueCancelled: true }, { ...row(id, 2, "通知"), messagePurpose: "notification" }, row(id, 3, "完成")], true);
  expect(entries).toMatchObject([{ draft: "完成", picks: [] }]);
});
