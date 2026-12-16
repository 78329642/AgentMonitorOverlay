import type { PointerEvent as ReactPointerEvent } from "react";
import "./botDrag.css";

type Source = { id: string; chip?: HTMLElement; sortable?: boolean };
export type BotDrop = (source: Source, event: PointerEvent, hit: Element, drop: boolean) => void;
const targets = new WeakMap<HTMLElement, BotDrop>();
const dropTimers = new WeakMap<HTMLElement, number>();

function flashDropped(el: HTMLElement, mode: string) {
  if (!mode) return;
  const prev = dropTimers.get(el);
  if (prev !== undefined) window.clearTimeout(prev);
  delete el.dataset.botDropped;
  void el.offsetWidth;
  el.dataset.botDropped = mode;
  dropTimers.set(el, window.setTimeout(() => {
    delete el.dataset.botDropped;
    dropTimers.delete(el);
  }, 560));
}

export function botTarget(handler: BotDrop) {
  return (el: HTMLElement | null) => {
    if (!el) return;
    targets.set(el, handler);
    return () => { targets.delete(el); };
  };
}

function position(preview: HTMLElement, x: number, y: number) {
  preview.style.translate = `${x}px ${y}px`;
  preview.classList.toggle("labels-above", y > innerHeight - 90);
  preview.style.setProperty("--label-shift", `${Math.max(94 - x, Math.min(0, innerWidth - 94 - x))}px`);
}

function makePreview(origin: Element, name: string) {
  const preview = document.createElement("div");
  preview.className = "bot-drag-preview";
  preview.setAttribute("aria-hidden", "true");
  const face = document.createElement("div");
  const avatar = origin.querySelector(".bot-avatar");
  if (avatar) face.append(avatar.cloneNode(true));
  const label = document.createElement("strong");
  label.textContent = name;
  const labels = document.createElement("span");
  labels.append(label, document.createElement("small"));
  preview.append(face, labels);
  document.body.append(preview);
  return preview;
}

export function startBotDrag(event: ReactPointerEvent, id: string, name: string, chip?: HTMLElement, sortable = false) {
  if (event.button !== 0 || !event.isPrimary || document.documentElement.hasAttribute("data-drag-bot")) return;
  if ((event.target as Element).closest("button")?.closest(".tbp-member")) return;
  const origin = chip ?? event.currentTarget;
  const source = { id, chip, sortable };
  const { pointerId, clientX, clientY } = event;
  const root = document.documentElement;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let preview: HTMLElement | undefined;
  let previous: HTMLElement | undefined;

  function resetTarget() {
    if (!previous) return;
    delete previous.dataset.botOver;
    previous.closest(".bot-nav-item")?.removeAttribute("data-drop");
    previous = undefined;
  }

  function update(e: PointerEvent, drop: boolean) {
    if (!preview) return;
    position(preview, e.clientX, e.clientY);
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    let target = hit instanceof HTMLElement ? hit : hit?.parentElement;
    while (target && !targets.has(target)) target = target.parentElement;
    if (target !== previous) resetTarget();
    if (hit && target) {
      previous = target;
      targets.get(target)?.(source, e, hit, drop);
    }
    const mode = target?.dataset.botOver ?? "";
    if (drop && target && mode) flashDropped(target, mode);
    if (preview.dataset.mode !== mode) {
      preview.dataset.mode = mode;
      preview.querySelector("small")!.textContent = mode === "join" ? "松手加入任务" : mode === "message" ? "松手插入标签" : mode === "blocked" ? "已加入或不可用" : "";
    }
  }

  function end() {
    controller.abort();
    if (!preview) return;
    resetTarget();
    delete root.dataset.dragBot;
    if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    const ghost = preview;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) ghost.remove();
    else ghost.animate([{ opacity: 1, scale: "1" }, { opacity: 0, scale: ".5" }], { duration: 145, fill: "forwards" }).onfinish = () => ghost.remove();
  }

  window.addEventListener("pointermove", e => {
    if (e.pointerId !== pointerId) return;
    if (!preview) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
      // Capture on the document so releasing over a button never triggers its normal click.
      root.setPointerCapture(pointerId);
      root.dataset.dragBot = "";
      preview = makePreview(origin, name);
      root.addEventListener("lostpointercapture", e => {
        if (e.target === root && e.pointerId === pointerId) end();
      }, options);
    }
    e.preventDefault();
    update(e, false);
  }, options);
  window.addEventListener("pointerup", e => {
    if (e.pointerId !== pointerId) return;
    try { update(e, true); } finally { end(); }
  }, options);
  window.addEventListener("pointercancel", e => { if (e.pointerId === pointerId) end(); }, options);
  window.addEventListener("blur", end, { signal: controller.signal });
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !preview) return;
    e.preventDefault();
    e.stopPropagation();
    end();
  }, options);
}

export function botSource(bot: { id: string; name: string }, sortable = false) {
  return { "data-bot-source": "", onPointerDown: (event: ReactPointerEvent) => startBotDrag(event, bot.id, bot.name, undefined, sortable) };
}

export function joinBotDrop(candidates: readonly { id: string }[], add: (id: string) => void) {
  return { ref: botTarget((source, _event, hit, drop) => {
    const allowed = candidates.some(item => item.id === source.id);
    const panel = hit.closest<HTMLElement>("[data-bot-join], .draft-bot-drop")!;
    panel.dataset.botOver = allowed ? "join" : "blocked";
    if (drop && allowed) add(source.id);
  }) };
}
