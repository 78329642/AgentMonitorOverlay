import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { observe } from "./gorilla-group.mjs";
import { sendOwnerMessage } from "./gorilla-owner-send.mjs";

const config = { robot: { id: "robot", ownerId: "owner" }, enabled: true, policy: { audience: "everyone", readGroupHistory: true } };
const group = { id: "g", name: "二合", sender: "助手" };
const prefix = "gorilla.chat.receipt:" + createHash("sha256").update("robot").digest("hex") + ":";
let db;
const start = Date.now() - 1000;
function save(key, value) {
  db.prepare("INSERT OR REPLACE INTO kv VALUES(?, ?, ?)").run(key, JSON.stringify(value), new Date().toISOString());
}
function receipt(id, overrides) {
  save(prefix + id, { robotId: "robot", conversationId: "g", conversationKind: "group", messageId: id, at: new Date().toISOString(), question: "@助手 测试", ...overrides });
}
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)");
  save("gorilla.chat.config", config);
});
afterEach(() => { db.close(); });

it("observes only new group mentions, skipping replies, older messages, discussions and other groups", async () => {
  receipt("old", { at: new Date(start - 1).toISOString() });
  receipt("wrong", { conversationId: "other" });
  receipt("peer", { discussion: {} });
  receipt("reply", { wakeReason: "reply" });
  receipt("other", { question: "@助手二号" });
  expect(await observe(db, group, config, 0, start)).toEqual({ group: "二合", timeout: true });
  receipt("mine", { wakeReason: "mention", question: "测试" });
  expect(await observe(db, group, config, 0, start)).toMatchObject({ messageId: "mine", source: "mention" });
});

it("labels legacy matches and stops before reading a revoked group", async () => {
  receipt("mine", {});
  expect(await observe(db, group, config, 0, start)).toMatchObject({ messageId: "mine", source: "text-match" });
  save("gorilla.chat.config", { ...config, policy: { ...config.policy, groupAccess: "off" } });
  await expect(observe(db, group, config, 0, start)).rejects.toThrow("已停止观察");
});

it("sends only to the unique owner DM and verifies the returned ID", async () => {
  const request = vi.fn(async (method, path, schema) => schema.parse(path === "/me"
    ? { agent: { id: "robot", name: "助手", owner: { id: "owner", name: "李林" } }, conversations: [{ id: "g", kind: "group" }, { id: "dm", kind: "dm" }] }
    : method === "POST" ? { message_ids: ["sent"] } : { messages: [{ id: "a", author: { id: "owner" } }, { id: "sent", author: { id: "robot" }, text: "你好" }] }));
  const credential = { robotId: "robot", token: "test" };
  await expect(sendOwnerMessage({ request }, credential, "其他", "你好")).rejects.toThrow("身份不符");
  expect(await sendOwnerMessage({ request }, credential, "李林", "你好")).toMatchObject({ verified: true });
  expect(request.mock.calls.filter(([method]) => method === "POST").map(([, path]) => path)).toEqual(["/conversations/dm/messages"]);
});
