// node --experimental-transform-types scripts/gorilla-owner-send.mjs "主人姓名" < message.txt
import { readFileSync } from "node:fs";
import { z } from "zod";
import { WindowsCredentialReader } from "../packages/host/src/runtime/credentials.ts";
import { GorillaChatHub, agentIdentity } from "../packages/host/src/features/gorilla/chat-hub.ts";

const identity = z.object({ agent: agentIdentity.extend({ owner: z.object({ id: z.string().min(1), name: z.string().min(1) }) }),
  conversations: z.array(z.object({ id: z.string().min(1), kind: z.string() })) });
const history = z.object({ messages: z.array(z.object({ id: z.string(), text: z.string().nullish(), author: z.object({ id: z.string() }) })) });

export async function sendOwnerMessage(hub, credential, name, input) {
  const text = input.trim();
  if (!name?.trim() || !text || text.length > 1800) throw Error("请指定主人姓名并输入 1 至 1800 字正文。");
  const { robotId, token } = z.object({ robotId: z.string().min(1), token: z.string().min(1) }).parse(credential);
  const { agent, conversations } = await hub.request("GET", "/me", identity, { token });
  if (agent.id !== robotId || agent.owner.name !== name) throw Error("机器人或主人身份不符。");
  // 私聊名称可能为空。只接受有主人本人发言记录的唯一私聊。
  const matches = [];
  for (const dm of conversations.filter(c => c.kind === "dm")) {
    const path = "/conversations/" + encodeURIComponent(dm.id) + "/messages";
    const { messages } = await hub.request("GET", path + "?limit=20", history, { token });
    if (messages.some(m => m.author.id === agent.owner.id)) matches.push(path);
  }
  if (matches.length !== 1) throw Error("未能唯一确认主人私聊，请先在猩球给机器人发一条私信。");
  const [path] = matches;
  let ids;
  try {
    const result = await hub.request("POST", path, z.object({ message_ids: z.array(z.string().min(1)).min(1) }), { token, body: { text } });
    ids = result.message_ids;
  } catch {
    throw Error("未获得发送回执，请先核对私聊，勿重复发送。");
  }
  const recent = await hub.request("GET", path + "?limit=20", history, { token }).catch(() => undefined);
  return { sender: agent.name, recipient: name, ids, verified: ids.every(id => recent?.messages.some(m => m.id === id && m.text === text)) };
}

if (import.meta.main) {
  try {
    const input = readFileSync(0, "utf8");
    const credential = JSON.parse(new WindowsCredentialReader().read("gorilla-chat") || "null");
    console.log(JSON.stringify(await sendOwnerMessage(new GorillaChatHub(), credential, process.argv[2], input)));
  } catch (error) {
    console.error(error?.constructor === Error ? error.message : "请检查机器人配对和猩球连接。");
    process.exitCode = 1;
  }
}
