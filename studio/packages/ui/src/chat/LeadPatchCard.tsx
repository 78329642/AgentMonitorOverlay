import { createContext, useContext, useState } from "react";
import type { LeadPatch, SessionItem } from "@amo-studio/protocol";
import { AttachLink } from "../attach/MessageAttachments.js";
import { call, HostApiError } from "../host/client.js";
import "./lead-patch.css";

export const LeadPatchSession = createContext<string | null>(null);
const labels: Record<LeadPatch["state"], string> = { pending: "待你确认", applied: "已应用", rejected: "已拒绝", expired: "已失效", unconfirmed: "结果待核对" };

// Highlight a correction inside the line, without splitting a surrogate pair.
function changedText(text: string, other: string) {
  const line = Array.from(text), peer = Array.from(other);
  let left = 0, right = 0;
  const limit = Math.min(line.length, peer.length);
  while (left < limit && line[left] === peer[left]) left++;
  while (right < limit - left && line.at(-1 - right) === peer.at(-1 - right)) right++;
  const end = line.length - right;
  return <>{line.slice(0, left).join("")}<mark>{line.slice(left, end).join("")}</mark>{line.slice(end).join("")}</>;
}

export function LeadPatchCard({ item, patch }: { item: SessionItem; patch: LeadPatch }) {
  const link = useContext(AttachLink);
  const active = useContext(LeadPatchSession);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<LeadPatch>();
  const current = patch.state === "pending" && receipt ? receipt : patch;
  const pending = current.state === "pending";
  const actionable = !!link && active === item.sessionId && pending;
  const submit = async (decision: "apply" | "reject") => {
    if (!actionable || busy) return;
    setError("");
    setBusy(true);
    try {
      const response = await call(link, "POST /api/sessions/:id/lead-patches/:itemId", { id: item.sessionId, itemId: item.id },
        { decision, baseHash: patch.baseHash, resultHash: patch.resultHash });
      if (response.type === "notice") setReceipt(response.leadPatch);
    } catch (e) {
      setError(e instanceof HostApiError ? e.message : "未收到处理结果，请重新打开会话核对记录。");
    } finally { setBusy(false); }
  };

  return <section className="lead-patch" data-testid="lead-patch" data-state={current.state} aria-label="单次文档修改">
    <header><strong>单次修改</strong><span role="status">{labels[current.state]}</span></header>
    <div className="lead-patch-path"><bdi>{patch.path}</bdi> · 第 {patch.line} 行</div>
    <div className="lead-patch-reason">{patch.reason}</div>
    <div className="lead-patch-diff">
      <div aria-label="修改前"><span aria-hidden="true">−</span><code>{changedText(patch.before, patch.after)}</code></div>
      <div aria-label="修改后"><span aria-hidden="true">+</span><code>{changedText(patch.after, patch.before)}</code></div>
    </div>
    <details>
      <summary>工作目录与版本{current.decidedAt && " · " + new Date(current.decidedAt).toLocaleString("zh-CN", { hour12: false })}</summary>
      <div>位置 <code>{patch.cwd}</code></div>
      <div>原文 <code>{patch.baseHash}</code></div>
      <div>目标 <code>{patch.resultHash}</code></div>
    </details>
    {current.detail && <div className="lead-patch-error" role="alert">{current.detail}</div>}
    {error && <div className="lead-patch-error" role="alert">{error}</div>}
    {actionable && <footer>
      <span>仅应用上面的差异。主控保持只读，不暂存、不提交。</span>
      <div className="approval-actions">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void submit("reject")}>拒绝</button>
        <button type="button" className="btn-attention" disabled={busy} onClick={() => void submit("apply")}>确认并应用一次</button>
      </div>
    </footer>}
  </section>;
}
