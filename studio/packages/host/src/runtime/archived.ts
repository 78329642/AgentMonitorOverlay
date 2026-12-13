import { EventEmitter } from "node:events";
import type { Id, McpApply, ProfileChoices, Session, SlashCommandList, SlashCommandResult } from "@amo-studio/protocol";
import type { RuntimeEvents, SendMode, SessionRuntimeApi } from "./runtime.js";
import { HostError } from "../core/shared.js";

// Never route an archived remote session to a local model or to a former team endpoint.
const no = (what: string) => new HostError("read_only", `旧远程会话仅供查看，不能${what}。`);

export class ArchivedRuntime extends EventEmitter<RuntimeEvents> implements SessionRuntimeApi {
  startSession(): Promise<Session> { throw no("发起会话"); }
  async choices(profileId: Id): Promise<ProfileChoices> {
    return { profileId, models: [], permissions: [], defaultPermission: "", source: "builtin" };
  }
  setOptions(): Promise<Session> { throw no("修改模型或权限"); }
  rename(): Promise<Session> { throw no("修改名称"); }
  sendMessage(): never { throw no("发送消息"); }
  sendNow(): Promise<void> { throw no("立即发送"); }
  resend(): Promise<{ mode: SendMode }> { throw no("重新发送"); }
  interrupt(): Promise<void> { throw no("停止会话"); }
  fork(): Promise<Session> { throw no("分支"); }
  archive(): Promise<Session[]> { throw no("归档"); }
  unarchive(): Promise<Session[]> { throw no("恢复"); }
  respondApproval(): Promise<void> { throw no("审批"); }
  answerQuestion(): Promise<void> { throw no("回答问题"); }
  attachInfo(): Promise<{ url: string; token: string; threadId: string }> {
    throw no("在终端打开");
  }
  setWriter(): Session {
    throw no("在终端打开");
  }
  handoff(): Promise<{ command: string; cwd: string; env: Record<string, string> }> {
    throw no("交给终端");
  }
  reclaim(): Promise<Session> {
    throw no("收回");
  }
  async listCommands(): Promise<SlashCommandList> {
    return { commands: [] };
  }
  runCommand(): Promise<SlashCommandResult> {
    throw no("运行命令");
  }
  stopBackground(): Promise<void> {
    throw no("停后台命令");
  }
  setWakeChoice(): Promise<Session> {
    throw no("改循环");
  }
  async refreshMcp(): Promise<McpApply> {
    return "not-running";
  }
  async mcpStatus(): Promise<null> {
    return null;
  }
}
