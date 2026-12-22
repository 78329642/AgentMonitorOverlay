import { useLayoutEffect, useRef, useState } from "react";
import type { Session } from "@amo-studio/protocol";
import { call, HostApiError, type HostLink } from "../host/client.js";
import { useSessionItems } from "../host/useSessionItems.js";
import { Markdown } from "../lib/markdown.js";
import { Modal } from "../lib/Modal.js";
import { SESSION_LOOK } from "../lib/status.js";

// 画布审阅「就这条展开聊」的主控讨论（2026-12，plans/amo-bot-roadmap.md 第 1.4 项）：主控的讨论会话以专题为归属
// （taskId: null），这里在画布上直接展示它，人可以继续发言、随时关闭回到原卡片。主控本身仍只读，不提升权限。

export function TopicSessionChat({ link, session, draft, updateDraft, unavailable, onClose }: {
  link: HostLink;
  session: Session;
  draft: string;
  updateDraft(value: string): void;
  unavailable: boolean;
  onClose(): void;
}) {
  const { items } = useSessionItems(link, session.id);
  const text = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Follow the newest message once when the panel opens, then only when the person is already at the bottom.
  const pinned = useRef(true);
  const sending = useRef(false);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [items]);
  const look = SESSION_LOOK[session.status];
  const send = async () => {
    const value = text.trim();
    if (!value || sending.current || unavailable) return;
    sending.current = true;
    pinned.current = true;
    setBusy(true);
    setError(null);
    try {
      await call(link, "POST /api/sessions/:id/messages", { id: session.id }, { text: value });
      updateDraft("");
    } catch (err) {
      setError(err instanceof HostApiError ? err.message : String(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal className="topic-session-chat" label={session.title || "专题讨论"} testId="topic-session-chat" onClose={onClose}>
      <span className="modal-title">{session.title || "专题讨论"}</span>
      <span className="settings-hint">
        主控的只读讨论 · <span style={{ color: look.text }}>{look.label}</span> · 关闭即回到原卡
      </span>
      <div className="topic-session-chat-transcript" ref={listRef} onScroll={e => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}>
        {items.filter((i) => i.type === "user" || i.type === "agent").map((i) =>
          i.type === "user" ? (
            <div className="msg-user-row" key={i.id}>
              <div className="msg-user" data-testid="msg-user" data-item-id={i.id}>{i.text}</div>
            </div>
          ) : (
            <div className="msg-agent" key={i.id} data-testid="msg-agent" data-item-id={i.id}>
              <Markdown source={i.markdown} />
            </div>
          ),
        )}
      </div>
      <div className="topic-session-chat-composer">
        {unavailable && <span className="form-error" role="alert">讨论已不可用，草稿已保留。请返回原卡重新选择讨论。</span>}
        {error && <span className="form-error" role="alert">{error}</span>}
        <textarea
          className="side-textarea"
          aria-label="回复讨论"
          placeholder="回复这条讨论（会发到主控的只读会话）"
          value={text}
          rows={2}
          readOnly={busy}
          onChange={(e) => updateDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="description-dialog-actions">
          <span className="settings-hint">Ctrl+Enter 发送</span>
          <span className="spacer" />
          <button type="button" className="btn-ghost" onClick={onClose}>关闭</button>
          <button type="button" className="btn-primary" disabled={unavailable || busy || !text.trim()} onClick={() => void send()} data-testid="topic-session-send">{busy ? "发送中…" : "发送"}</button>
        </div>
      </div>
    </Modal>
  );
}
