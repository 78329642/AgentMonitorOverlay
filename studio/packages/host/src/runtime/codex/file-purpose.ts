import { tmpdir } from "node:os";
import { FILE_PURPOSE_INSTRUCTIONS } from "@amo-studio/protocol";
import type { CodexConfig } from "../profiles.js";
import type { CodexRpcClient, ServerNotification } from "./rpc-client.js";

const TIMEOUT_MS = 45_000;

/** A single ephemeral turn on the existing channel, with no project or conversation attached. */
export async function codexFilePurpose(client: CodexRpcClient, model: string | null, base: { model?: string; modelProvider?: string }, input: string, instructions = FILE_PURPOSE_INSTRUCTIONS): Promise<string> {
  const cwd = tmpdir();
  const disabled: CodexConfig = {
    features: {
      shell_tool: false,
      multi_agent: false,
      multi_agent_v2: false,
      plugins: false,
      apps: false,
      hooks: false,
      image_generation: false,
      browser_use: false,
      in_app_browser: false,
      computer_use: false,
      skill_search: false,
      skip_host_skill_discovery: true,
    },
    // Older servers can still advertise built-in tools when their feature flags are off. The read-only sandbox
    // blocks edits, and a V1 thread at depth zero cannot start a child when the nesting limit is also zero.
    agents: { max_depth: 0, max_threads: 1 },
    mcp_servers: {},
    web_search: "disabled",
  };
  const { thread } = await client.request("thread/start", {
    ...base,
    ...(model ? { model } : {}),
    cwd,
    ephemeral: true,
    approvalPolicy: "never",
    sandbox: "read-only",
    baseInstructions: instructions,
    developerInstructions: instructions,
    config: disabled,
  }, { timeoutMs: 10_000 });
  return runPurposeTurn(client, thread.id, input);
}

async function runPurposeTurn(client: CodexRpcClient, threadId: string, input: string): Promise<string> {
  let text = "";
  let turnId: string | undefined;
  let finished = false;
  let listener: (event: ServerNotification) => void = () => {};
  let onClose = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = new Promise<string>((resolve, reject) => {
    listener = (event) => {
      if (!event.params || !("threadId" in event.params) || event.params.threadId !== threadId) return;
      if (event.method === "turn/started") turnId = event.params.turn.id;
      if (event.method === "item/completed" && event.params.item.type === "agentMessage" && event.params.item.phase !== "commentary") text = event.params.item.text;
      if (event.method === "turn/completed") {
        finished = true;
        if (event.params.turn.status === "completed") resolve(text);
        else reject(new Error(event.params.turn.error?.message || "模型没有完成文件说明"));
      }
    };
    onClose = () => reject(new Error("模型连接已断开，请重试"));
    client.on("notification", listener);
    client.once("close", onClose);
    timer = setTimeout(() => reject(new Error("生成文件说明超时，请重试")), TIMEOUT_MS);
  });
  try {
    const start = client.request("turn/start", {
      threadId,
      input: [{ type: "text", text: input, text_elements: [] }],
      effort: "low",
      approvalPolicy: "never",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    }, { timeoutMs: TIMEOUT_MS }).then(({ turn }) => { turnId = turn.id; });
    const [reply] = await Promise.all([result, start]);
    return reply;
  } finally {
    clearTimeout(timer);
    client.off("notification", listener);
    client.off("close", onClose);
    if (!finished && turnId) await client.request("turn/interrupt", { threadId, turnId }, { timeoutMs: 2000 }).catch(() => undefined);
    await client.request("thread/unsubscribe", { threadId }, { timeoutMs: 2000 }).catch(() => undefined);
  }
}
