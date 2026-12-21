import { restoreMessageDraft } from "../attach/useAttachments.js";
import { fileToken, urlResource } from "../attach/inlineResources.js";
import { draftRoutingPicks, readComposerDraft, writeSessionDraft } from "../task/sessionDraft.js";

const EVENT = "amo:append-outcome-draft";
type Reference = { sessionId: string; text: string; image?: string; file?: string; url?: string };
const append = (before: string, reference: string) => before.includes(reference) ? before : [before.trimEnd(), reference].filter(Boolean).join("\n\n");

export function appendOutcomeDraft({ sessionId, text, image, file, url }: Reference) {
  const resource = image ? restoreMessageDraft("【图片 1：成果快照】", [{ id: image }]) : file ? fileToken({ path: file }) : url ? urlResource(url) : undefined;
  const reference = resource ? text + "\n" + resource : text;
  const appendToDraft = (before: string) => append(before, reference);
  if (!window.dispatchEvent(new CustomEvent(EVENT, { cancelable: true, detail: { sessionId, appendToDraft } }))) return;
  const draft = readComposerDraft(sessionId);
  const next = appendToDraft(draft.text);
  writeSessionDraft(sessionId, next, Date.now(), draft.goal, draft.goalBudget, draftRoutingPicks(sessionId));
  if (readComposerDraft(sessionId).text !== next) throw new Error("无法保存任务草稿，请检查本地存储。");
}

export function listenOutcomeDraft(sessionId: string | null, update: (appendToDraft: (before: string) => string) => void) {
  const listener = (event: Event) => {
    const { detail } = event as CustomEvent<{ sessionId: string; appendToDraft(before: string): string }>;
    if (detail.sessionId !== sessionId || event.defaultPrevented) return;
    event.preventDefault();
    update(detail.appendToDraft);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
