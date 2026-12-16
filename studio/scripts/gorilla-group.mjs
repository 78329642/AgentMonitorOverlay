// Run from studio with Node 24: node --experimental-transform-types scripts/gorilla-group.mjs check 二合
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { WindowsCredentialReader } from "../packages/host/src/runtime/credentials.ts";
import { GorillaChatHub } from "../packages/host/src/features/gorilla/chat-hub.ts";
import { GroupError, groupAllowed, postGroupText, resolveGroup } from "../packages/host/src/features/gorilla/chat-group.ts";

const config = z.object({
  robot: z.object({ id: z.string().min(1), ownerId: z.string().min(1) }), enabled: z.literal(true),
  policy: z.object({
    audience: z.enum(["owner", "everyone"]), groupAccess: z.enum(["selected", "off"]).optional(),
    groupIds: z.array(z.string()).optional(), sendGroupMessage: z.enum(["allow", "confirm"]).optional(), readGroupHistory: z.boolean().optional(),
  }),
});

function settings(db) {
  const raw = db.prepare("SELECT value FROM kv WHERE key='gorilla.chat.config'").get()?.value;
  const parsed = config.safeParse(JSON.parse(raw ?? "null"));
  if (!parsed.success) throw new GroupError("请在当前 Studio 配对机器人、配置权限并开启接收。");
  return parsed.data;
}

// Older Hosts only store the question, not the wake reason. This is an observer of local
// receipts, never a second /events consumer. It cannot ACK, reply or start a model turn.
export async function observe(db, group, snapshot, seconds, start = Date.now()) {
  const prefix = "gorilla.chat.receipt:" + createHash("sha256").update(snapshot.robot.id).digest("hex") + ":";
  const rows = db.prepare("SELECT value FROM kv WHERE key >= ? AND key < ? AND updated_at >= ? ORDER BY updated_at");
  const since = new Date(start).toISOString();
  const mention = "@" + group.sender;
  do {
    const current = settings(db);
    if (JSON.stringify(current) !== JSON.stringify(snapshot) || !current.policy.readGroupHistory || !groupAllowed(current.policy, group.id)) {
      throw new GroupError("群或阅读权限已变化，已停止观察。");
    }
    for (const { value } of rows.all(prefix, prefix + "\uffff", since)) {
      const row = JSON.parse(value);
      if (row.robotId !== snapshot.robot.id || row.conversationKind !== "group" || row.conversationId !== group.id ||
          row.discussion || !(Date.parse(row.at) >= start) || !row.question) continue;
      if (row.wakeReason) {
        if (row.wakeReason !== "mention") continue;
      } else {
        const index = row.question.indexOf(mention);
        if (index < 0 || !/^(?:$|[\s，,。！？!?:：])/u.test(row.question.slice(index + mention.length))) continue;
      }
      return { group: group.name, actor: row.actor, messageId: row.messageId, text: row.question, source: row.wakeReason ? "mention" : "text-match" };
    }
    const remaining = start + seconds * 1000 - Date.now();
    if (remaining <= 0) return { group: group.name, timeout: true };
    await delay(Math.min(1000, remaining));
  } while (true);
}

async function run(db, [command, target, timeout, ...extra]) {
  const duration = timeout ?? "120";
  if (!["check", "send", "wait"].includes(command) || !target?.trim() || extra.length || (command !== "wait" && timeout !== undefined) ||
      !/^\d+$/u.test(duration) || +duration < 1 || +duration > 3600) {
    throw new GroupError("用法：check 群名、send 群名（正文从标准输入读取）、wait 群名 [1 至 3600 秒]。");
  }
  const start = Date.now();
  const input = command === "send" ? readFileSync(0, "utf8") : "";
  const initial = settings(db);
  const credential = JSON.parse(new WindowsCredentialReader().read("gorilla-chat") || "null");
  if (!credential?.token || credential.robotId !== initial.robot.id) throw new GroupError("当前 Studio 与本机配对身份不一致。");
  const hub = new GorillaChatHub();
  const group = await resolveGroup(hub, credential.token, initial.robot, initial.policy, target.trim());
  const current = settings(db);
  if (JSON.stringify(initial) !== JSON.stringify(current)) throw new GroupError("配置已改变，请重试。");
  const { policy } = current;
  if (command === "check") return { ...group, audience: policy.audience, canSend: policy.sendGroupMessage === "allow", canObserve: !!policy.readGroupHistory };
  if (command === "wait") return observe(db, group, current, +duration, start);
  if (input.includes("\uFFFD")) throw new GroupError("检测到编码问题，请用 UTF-8 输入。");
  const ids = await postGroupText(hub, credential.token, policy, group.id, input);
  const result = { sender: group.sender, group: group.name, ids };
  // An accepted POST must still return its IDs if permissions or the network change before read-back.
  if (!policy.readGroupHistory) return result;
  try {
    if (JSON.stringify(current) !== JSON.stringify(settings(db))) return result;
  } catch { return result; }
  const page = await hub.request("GET", "/conversations/" + encodeURIComponent(group.id) + "/messages?limit=20",
    z.object({ messages: z.array(z.object({ id: z.string(), text: z.string().nullish() })) }), { token: credential.token }).catch(() => undefined);
  return { ...result, verified: ids.every(id => page?.messages.some(m => m.id === id && m.text === input.trim())) };
}

if (import.meta.main) {
  let db;
  try {
    const dir = process.env.AMO_STUDIO_DATA_DIR || join(import.meta.dirname, "../.data");
    db = new DatabaseSync(join(dir, "studio.db"), { readOnly: true });
    console.log(JSON.stringify(await run(db, process.argv.slice(2))));
  } catch (error) {
    console.error(error instanceof GroupError ? error.message : "无法访问 Studio 数据或猩球服务，请检查配对和网络。");
    process.exitCode = 1;
  } finally { db?.close(); }
}
