import { randomUUID } from "node:crypto";
import { RpcError } from "./rpc-client.js";
import type { SessionState } from "./state.js";
import type { ModelProfile, ModelPrefs } from "@amo-studio/protocol";
import type { CodexTurnError } from "./account.js";

type Start = (key: string) => Promise<unknown>;

// RPC rejection leaves the original delivery pending. A failed native turn already
// echoed the input, so its replacement gets a fresh id and no second Studio row.
export async function startWithFailover(st: SessionState, clientId: string | undefined, first: Start,
  advance: (reason: string) => Start | undefined, onError: (err: unknown) => void): Promise<void> {
  const dispatch = async (start: Start, echoed: boolean): Promise<void> => {
    const clientKey = echoed ? randomUUID() : clientId ?? randomUUID();
    const next = (reason: string) => {
      try {
        const retry = advance(reason);
        if (!retry) return false;
        void dispatch(retry, true).catch(onError);
        return true;
      } catch (err) {
        onError(err);
        return true;
      }
    };
    st.failover = { clientId: clientKey, retry: echoed, next };
    try {
      await start(clientKey);
    } catch (err) {
      if (st.failover?.clientId === clientKey && !st.failover.turnId) {
        delete st.failover;
        const reason = err instanceof RpcError && modelFailure(err);
        const retry = reason && advance(reason);
        if (retry) return dispatch(retry, echoed);
      }
      throw err;
    }
  };
  await dispatch(first, false);
}

export function fallbackQueue(profiles: readonly ModelProfile[], prefs: ModelPrefs | undefined, origin: string): ModelProfile[] {
  if (!prefs?.failover) return [];
  return [...new Set(prefs.fallbackProfiles)].flatMap(id => {
    const target = profiles.find(p => p.id === id);
    return target && id !== origin && target.runtime === "codex" && !target.hidden && !target.unavailable ? [target] : [];
  });
}

export function modelFailure(error?: CodexTurnError | null): string | undefined {
  if (!error) return;
  const info = error.codexErrorInfo;
  const code = typeof info === "string" ? info : info && typeof info === "object" ? Object.keys(info)[0] : "";
  const message = [error.message, error.additionalDetails].join(" ");
  if (["contextWindowExceeded", "sandboxError", "turnInterrupted"].includes(code ?? "") ||
      /context[_ ]length|context window|permission denied|cancelled|interrupted|上下文过长/i.test(message)) return;
  if (code === "unauthorized" || /\b401\b|unauthorized|invalid[_ ]api[_ ]key|authentication failed|鉴权失败/i.test(message)) return "渠道认证失败";
  if (/\b402\b|insufficient[_ ](?:quota|balance)|余额不足|quota exceeded/i.test(message)) return "额度不足";
  if (code === "rateLimitExceeded" || code === "usageLimitExceeded" || /\b429\b|rate[_ ]limit|too many requests|usage limit|限流|额度已用完/i.test(message)) return "限流或额度不足";
  if (/model[_ -](not[_ -]found|unavailable|not[_ -]supported)|(?:model|模型|型号).{0,100}(?:does not exist|not (?:available|supported|found)|unavailable|不可用|不存在|不支持)|unsupported model|no available channel/i.test(message)) return "型号不可用";
  if (["serverOverloaded", "internalServerError", "httpConnectionFailed", "responseStreamConnectionFailed"].includes(code ?? "") ||
      /\b50[0234]\b|server (?:is )?overloaded|bad gateway|connection refused|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|service unavailable|gateway timeout|服务繁忙/i.test(message)) return "服务故障";
}
