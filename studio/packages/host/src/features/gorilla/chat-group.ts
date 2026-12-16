import { z } from "zod";
import type { GorillaChatPolicy } from "@amo-studio/protocol";
import type { GorillaChatHub } from "./chat-hub.js";

// Also used by the source checkout's CLI. No Host or credential store dependency here.
type Access = Pick<GorillaChatPolicy, "groupAccess" | "groupIds" | "sendGroupMessage" | "readGroupHistory">;
type Robot = { id: string; ownerId: string };
export class GroupError extends Error {}

export function groupAllowed(policy: Access, id: string): boolean {
  return policy.groupAccess === undefined || (policy.groupAccess === "selected" && !!policy.groupIds?.includes(id));
}

const membership = z.object({
  agent: z.object({ id: z.string(), name: z.string(), owner: z.object({ id: z.string() }) }),
  conversations: z.array(z.object({ id: z.string().min(1), kind: z.string(), name: z.string().nullish() })),
});

export async function resolveGroup(hub: GorillaChatHub, token: string, robot: Robot, policy: Access, target: string, signal?: AbortSignal) {
  const { agent, conversations } = await hub.request("GET", "/me", membership, { token, signal });
  if (agent.id !== robot.id || agent.owner.id !== robot.ownerId) throw new GroupError("猩球机器人或主人已变更。");
  const groups = conversations.filter(c => c.kind === "group" && (c.id === target || c.name === target));
  if (groups.length !== 1) throw new GroupError("未找到唯一的猩球群，请检查群名或改用群 ID。");
  const group = groups[0]!;
  if (!groupAllowed(policy, group.id)) throw new GroupError("该群未获猩球群聊授权。");
  return { id: group.id, name: group.name || group.id, sender: agent.name };
}

export async function postGroupText(hub: GorillaChatHub, token: string, policy: Access, groupId: string, input: string, replyTo?: string, signal?: AbortSignal) {
  if (!groupAllowed(policy, groupId) || policy.sendGroupMessage !== "allow") throw new GroupError("直接发群消息需要该群已获授权，且「主动发送群消息」为允许。");
  const text = input.trim();
  if (!text || text.length > 1800) throw new GroupError("请输入 1 至 1800 字的群消息。");
  const path = "/conversations/" + encodeURIComponent(groupId) + "/messages";
  try {
    const result = await hub.request("POST", path, z.object({ message_ids: z.array(z.string().min(1)).min(1) }), {
      token, signal, body: { text, ...(replyTo ? { reply_to: replyTo } : {}) },
    });
    return result.message_ids;
  } catch {
    // The server may already have accepted the message. Never retry an ambiguous POST.
    throw new GroupError("没有拿到群消息回执，请先核对群聊，勿重复发送。");
  }
}
