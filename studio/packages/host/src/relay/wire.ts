import { createHmac, timingSafeEqual } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import type { McpServerSpec, ModelProfile, NetworkSettings } from "@amo-studio/protocol";
import type { CodexProviderDef } from "../runtime/profiles.js";
import type { CodexCheckpoint } from "../runtime/codex/codex-runtime.js";
import type { RelayRpc } from "../runtime/codex/rpc-client.js";
import type { CodexServerHandle } from "../runtime/codex/server-manager.js";

// Bump together with the checkpoint representation. A new generation may use an
// older daemon only if it speaks this entire contract, not just the RPC methods.
// v2 applies the discovered Dxx models when launching the app-server. An older daemon would ignore them.
export const RELAY_VERSION = 2;
export const MAX_PACKET = 128 * 1024 * 1024;
export interface Endpoint { pid: number; port: number; instance: string; version: number }
export type Connection = Omit<CodexServerHandle, "client"> & { generation: number };
export interface Checkpoint {
  codex: CodexCheckpoint;
  connections: (Connection & { settings: Map<string, Record<string, unknown>> })[];
}
export interface LaunchConfig {
  profiles: ModelProfile[];
  providers: Record<string, CodexProviderDef>;
  secrets: Record<string, string>;
  extra: Record<string, McpServerSpec>;
  network?: NetworkSettings;
  baseEnv?: Record<string, string>;
  env?: Record<string, string>;
}
export type Command =
  | { type: "open" }
  | { type: "retireIdle" }
  | { type: "serve"; port: number }
  | { type: "ensure"; profile: string; config: LaunchConfig }
  | { type: "stop"; profile: string }
  | { type: "pause" }
  | { type: "park"; snapshot: Checkpoint; through: number }
  | { type: "stopAll" };
export type ToDaemon =
  | { command: Command; id: number }
  | { ack: number }
  | { generation: number; profile: string; rpc: RelayRpc };
export type Output =
  | { type: "ready"; connection: Connection }
  | { type: "closed"; profile: string; generation: number }
  | { type: "rpc"; profile: string; generation: number; rpc: RelayRpc };
export type FromDaemon =
  | { seq: number; event: Output }
  | { id: number; error?: string; snapshot?: Checkpoint; through?: number; busy?: boolean; retired?: boolean; reconnect?: Connection[] };
export type Receipt = Extract<FromDaemon, { id: number }>;

export function proof(token: string, instance: string, side: string, nonce: string, version = RELAY_VERSION) {
  return createHmac("sha256", token).update([version, instance, side, nonce].join("/")).digest("hex");
}
export function matches(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Binary messages only on the mutually authenticated socket. Maps and Sets (thread
// and item identities) must survive; JSON would silently turn them into {}.
export function encode(message: ToDaemon | FromDaemon) {
  const bytes = serialize(message);
  if (bytes.byteLength > MAX_PACKET) throw new Error("会话状态过大，无法在线交接。");
  return bytes;
}
export function decode<T extends ToDaemon | FromDaemon>(bytes: Buffer): T {
  return deserialize(bytes) as T;
}
