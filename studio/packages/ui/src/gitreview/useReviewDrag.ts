import { useLayoutEffect, useRef } from "react";
import type { DragFace } from "../../../app/src/outside-view.js";
import { targetFrame } from "../bots/botFlight.js";
import { reviewContent, reviewHint, type ReviewHit, type ReviewSnapshot } from "./reviewMaterial.js";
import "../bots/botDrag.css";

// Pointer events are captured by the other renderer. Use the same active/candidate frames and
// skin as a local drag, without synthesising clicks, changing file selection or activating Review.
function showFace(face: DragFace) {
  const preview = document.createElement("div");
  preview.className = "bot-drag-preview";
  preview.setAttribute("aria-hidden", "true");
  const head = document.createElement("div"), avatar = document.createElement("span");
  avatar.className = "bot-avatar";
  if (face.icon) {
    const image = document.createElement("img");
    image.src = face.icon;
    avatar.append(image);
  } else avatar.textContent = "🤖";
  head.append(avatar);
  const labels = document.createElement("span"), name = document.createElement("strong"), note = document.createElement("small");
  name.textContent = face.name || "机器人";
  note.dataset.number = "07";
  labels.append(name, note);
  preview.append(head, labels);
  document.body.append(preview);
  return {
    move(x: number, y: number, text: string, mode: string) {
      preview.style.translate = x + "px " + y + "px";
      preview.classList.toggle("labels-above", y > innerHeight - 90);
      preview.style.setProperty("--label-shift", Math.max(145 - x, Math.min(0, innerWidth - 145 - x)) + "px");
      if (preview.dataset.mode !== mode) preview.dataset.mode = mode;
      if (note.textContent !== text) note.textContent = text;
    },
    remove: () => preview.remove(),
  };
}

export function useReviewDrag(data: ReviewSnapshot | null, embedded = false) {
  const current = useRef(data);
  useLayoutEffect(() => { current.current = data; });
  useLayoutEffect(() => {
    if (embedded || !window.amo?.onReviewDrag || !location.hash.startsWith("#review?")) return;
    const frame = targetFrame();
    const root = document.documentElement;
    let preview: ReturnType<typeof showFace> | undefined, controller: AbortController | undefined;
    let original: string | undefined, style: string | undefined;
    function clear() {
      controller?.abort();
      controller = undefined;
      frame.clear();
      preview?.remove();
      preview = undefined;
      if (style && root.dataset.botDragStyle === style) {
        if (original) root.dataset.botDragStyle = original;
        else delete root.dataset.botDragStyle;
      }
      style = undefined;
    }
    const unsubscribe = window.amo.onReviewDrag(drag => {
      if (!drag) { clear(); return; }
      const { face, x, y, drop } = drag;
      if (face) {
        clear();
        preview = showFace(face);
        original = root.dataset.botDragStyle;
        style = face.style;
        if (style) root.dataset.botDragStyle = style;
        controller = new AbortController();
        frame.watch(controller.signal, el => el.matches(".gr-app,.gr-file,.gr-diff") ? { kind: "file" } : null);
      }
      const source = current.current;
      const hit = document.elementFromPoint(x, y);
      const file = hit?.closest<HTMLElement>("[data-review-path]");
      const diff = source?.selected ? hit?.closest(".gr-diff") : null;
      const target = file || diff || document.querySelector(".gr-app");
      const item: ReviewHit = file ? { kind: "file", path: file.dataset.reviewPath! }
        : diff && source?.selected ? { kind: "diff", path: source.selected } : { kind: "review" };
      const mode = source ? "message" : "blocked";
      preview?.move(x, y, source ? reviewHint(item, source.files.length) : "请等待 Review 加载完成", mode);
      if (target) frame.show(target, mode, !!drop);
      if (!drop) return;
      clear();
      const finish = window.amo?.finishReviewDrop;
      if (!source || !target) { finish?.(drop, null); return; }
      void reviewContent(source, item).then(material => finish?.(drop, material), () => finish?.(drop, null));
    });
    return () => { unsubscribe(); clear(); };
  }, [embedded]);
}
