import type { BotRequest } from "@amo-studio/protocol";

export const pending = (reply: BotRequest) => ["running", "queued", "waiting"].includes(reply.status);
