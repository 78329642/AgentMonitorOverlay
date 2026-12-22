import { isDeepStrictEqual } from "node:util";
import { defaultLeadFilePolicy, type LeadFileMode, type LeadFilePolicy } from "@amo-studio/protocol";
import { HostError } from "../core/shared.js";
import type { Store } from "./store.js";

const key = "lead.filePolicy";
const mode = (v: unknown): v is LeadFileMode => v === "readonly" || v === "autowrite";
const id = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 256 && !(v in Object.prototype);
function valid(raw: unknown): raw is LeadFilePolicy {
  const p = raw as LeadFilePolicy;
  return !!p && mode(p.defaultMode) && (mode(p.botDefault) || p.botDefault === "project")
    && Array.isArray(p.overrides) && p.overrides.every(o => o && id(o.projectId) && typeof o.enabled === "boolean" && mode(o.mode))
    && new Set(p.overrides.map(o => o.projectId)).size === p.overrides.length
    && !!p.botOverrides && typeof p.botOverrides === "object" && !Array.isArray(p.botOverrides)
    && Object.entries(p.botOverrides).every(([k,v]) => id(k) && mode(v));
}

export function readLeadPolicy(store: Store): LeadFilePolicy {
  const raw = store.getKv(key)?.value;
  if (raw) {
    try { const p: unknown = JSON.parse(raw); if (valid(p)) return p; } catch { /* Invalid policy never grants write access. */ }
  }
  return defaultLeadFilePolicy();
}

export function saveLeadPolicy(store: Store, input: unknown) {
  const change = input as { expected: unknown; value: unknown };
  if (!change || !valid(change.value) || !valid(change.expected)) throw new HostError("bad_request", "主控读写权限格式有误，请重新打开设置。");
  if (!isDeepStrictEqual(readLeadPolicy(store), change.expected)) throw new HostError("conflict", "其他窗口已修改主控权限，请重新打开设置后再修改。");
  store.setKv(key, JSON.stringify(change.value));
}
