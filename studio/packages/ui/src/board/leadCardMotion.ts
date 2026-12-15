import { motionEnabled } from "../shell/motion.js";

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CardFlightSpec {
  fromX: number;
  fromY: number;
  scale: number;
  rotateDeg: number;
  delayMs: number;
  durationMs: number;
  zIndex: number;
}

export interface FlightController {
  cancel(): void;
}

export interface CloseFlightController extends FlightController {
  finished: Promise<void>;
}

export const MAX_FLYING_CARDS = 16;

const OPEN_CARD_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
const CLOSE_CARD_EASING = "cubic-bezier(0.32, 0.02, 0.2, 1)";
const OPEN_MODAL_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
const CLOSE_MODAL_EASING = "cubic-bezier(0.4, 0, 0.85, 1)";
const OPEN_SCRIM_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const CLOSE_SCRIM_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function rectFromDom(el: Element | null): RectBox | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

export function findSourceCardElement(taskId: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid="task-card"][data-task-id]')) {
    if (el.getAttribute("data-task-id") === taskId) return el;
  }
  return null;
}

export function isVisibleInViewport(cardRect: RectBox, viewportRect: RectBox, margin = 16): boolean {
  const cardRight = cardRect.left + cardRect.width;
  const cardBottom = cardRect.top + cardRect.height;
  const viewRight = viewportRect.left + viewportRect.width;
  const viewBottom = viewportRect.top + viewportRect.height;
  return (
    cardRight >= viewportRect.left - margin &&
    cardRect.left <= viewRight + margin &&
    cardBottom >= viewportRect.top - margin &&
    cardRect.top <= viewBottom + margin
  );
}

/**
 * Computes a gentle directional offset for the modal container toward the source deck card,
 * keeping the shell grounded while the cards themselves travel the full deck-to-slot trajectory.
 */
export function computeModalOriginShift(modalRect: RectBox, sourceRect: RectBox | null, factor: number): { dx: number; dy: number } {
  if (!sourceRect) return { dx: 0, dy: 14 };
  const sourceCx = sourceRect.left + sourceRect.width / 2;
  const sourceCy = sourceRect.top + sourceRect.height / 2;
  const modalCx = modalRect.left + modalRect.width / 2;
  const modalCy = modalRect.top + modalRect.height / 2;
  return {
    dx: Math.round(clamp((sourceCx - modalCx) * factor, -240, 240)),
    dy: Math.round(clamp((sourceCy - modalCy) * factor, -180, 180)),
  };
}

/**
 * Pure geometry and timing calculation for a single execution card flying out from
 * (or recalling back into) its root lead deck card.
 */
export function computeCardFlight(
  cardRect: RectBox,
  sourceRect: RectBox,
  index: number,
  total: number,
  direction: "open" | "close",
): CardFlightSpec {
  const safeTotal = Math.max(total, 1);
  const deckCx = sourceRect.left + sourceRect.width / 2;
  const deckCy = sourceRect.top + sourceRect.height / 2 + Math.min(index, 5) * 2.5;
  const cardCx = cardRect.left + cardRect.width / 2;
  const cardCy = cardRect.top + cardRect.height / 2;
  const fromX = deckCx - cardCx;
  const fromY = deckCy - cardCy;
  const widthRatio = sourceRect.width / Math.max(cardRect.width, 1);
  const scale = Number(clamp(widthRatio * 0.86, 0.62, 0.92).toFixed(3));
  const fanOffset = ((index % 3) - 1) * 1.35;
  const rotateDeg = Number((clamp(-fromX * 0.011, -7.5, 7.5) + fanOffset).toFixed(2));

  let delayMs = 0;
  let durationMs = 310;
  if (direction === "open") {
    const spread = Math.min(Math.max(safeTotal - 1, 0) * 16, 130);
    delayMs = safeTotal <= 1 ? 0 : Math.round((index / (safeTotal - 1)) * spread);
    durationMs = 310;
  } else {
    const reverseIndex = Math.max(safeTotal - 1 - index, 0);
    const spread = Math.min(Math.max(safeTotal - 1, 0) * 11, 80);
    delayMs = safeTotal <= 1 ? 0 : Math.round((reverseIndex / (safeTotal - 1)) * spread);
    durationMs = 245;
  }

  return {
    fromX: Math.round(fromX),
    fromY: Math.round(fromY),
    scale,
    rotateDeg,
    delayMs,
    durationMs,
    zIndex: 100 + Math.max(safeTotal - index, 1),
  };
}

function fallbackDeckRect(modalRect: RectBox): RectBox {
  const width = Math.min(280, modalRect.width * 0.45);
  const height = 140;
  return {
    left: modalRect.left + (modalRect.width - width) / 2,
    top: modalRect.top + (modalRect.height - height) / 2,
    width,
    height,
  };
}

function collectVisibleCards(modalEl: HTMLElement): Array<{ el: HTMLElement; rect: RectBox }> {
  const viewportEl = modalEl.querySelector(".lead-v3-grid, .lead-v8-body") ?? modalEl;
  const viewportRect = rectFromDom(viewportEl);
  if (!viewportRect) return [];
  const visible: Array<{ el: HTMLElement; rect: RectBox }> = [];
  for (const el of modalEl.querySelectorAll<HTMLElement>(".lead-exec-card")) {
    const rect = rectFromDom(el);
    if (!rect || !isVisibleInViewport(rect, viewportRect)) continue;
    visible.push({ el, rect });
    if (visible.length >= MAX_FLYING_CARDS) break;
  }
  return visible;
}

function cloneCardForFlight(el: HTMLElement, rect: RectBox, zIndex: number): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-testid");
  clone.removeAttribute("data-task-id");
  clone.removeAttribute("id");
  for (const child of clone.querySelectorAll("[data-testid], [id]")) {
    child.removeAttribute("data-testid");
    child.removeAttribute("id");
  }
  clone.setAttribute("aria-hidden", "true");
  clone.tabIndex = -1;
  clone.classList.add("lead-flight-card");
  clone.style.position = "fixed";
  clone.style.left = `${rect.left}px`;
  clone.style.top = `${rect.top}px`;
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.margin = "0";
  clone.style.zIndex = String(zIndex);
  clone.style.pointerEvents = "none";
  return clone;
}

function canAnimateElement(el: HTMLElement | null): el is HTMLElement {
  return !!el && typeof el.animate === "function";
}

export function shouldAnimateLeadCommand(): boolean {
  return motionEnabled() && !document.hidden;
}

/**
 * Plays the card fly-out opening choreography (2026-12-15):
 * 1) Single read pass measures modal, viewport, source deck card, and visible execution cards.
 * 2) Single write pass clones visible cards into the unclipped fixed flight layer and animates
 *    exclusively with GPU-composited transform + opacity via Web Animations API.
 */
export function playCommandOpenMotion({
  scrimEl,
  modalEl,
  flightLayerEl,
  sourceRect,
  sourceTaskId,
}: {
  scrimEl: HTMLElement | null;
  modalEl: HTMLElement | null;
  flightLayerEl: HTMLElement | null;
  sourceRect: RectBox | null;
  sourceTaskId: string;
}): FlightController {
  const noop: FlightController = { cancel() {} };
  if (!shouldAnimateLeadCommand() || !canAnimateElement(modalEl) || !flightLayerEl) return noop;

  // Phase 1: Single read pass (no DOM mutations yet, avoids forced reflow).
  const modalRect = rectFromDom(modalEl);
  if (!modalRect) return noop;
  const resolvedSource = sourceRect ?? rectFromDom(findSourceCardElement(sourceTaskId));
  const deckRect = resolvedSource ?? fallbackDeckRect(modalRect);
  const cards = collectVisibleCards(modalEl);
  const shift = computeModalOriginShift(modalRect, resolvedSource, 0.28);

  // Phase 2: Single write pass.
  const animations: Animation[] = [];
  const hiddenCards: HTMLElement[] = [];
  const clones: HTMLElement[] = [];
  let cancelled = false;

  if (canAnimateElement(scrimEl)) {
    animations.push(
      scrimEl.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 230,
        easing: OPEN_SCRIM_EASING,
        fill: "none",
      }),
    );
  }

  animations.push(
    modalEl.animate(
      [
        { transform: `translate3d(${shift.dx}px, ${shift.dy}px, 0) scale(0.92)`, opacity: 0 },
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
      ],
      {
        duration: 260,
        easing: OPEN_MODAL_EASING,
        fill: "none",
      },
    ),
  );

  if (cards.length > 0) {
    const fragment = document.createDocumentFragment();
    const pending: Array<{ el: HTMLElement; clone: HTMLElement; spec: CardFlightSpec }> = [];
    for (let i = 0; i < cards.length; i++) {
      const { el, rect } = cards[i]!;
      const spec = computeCardFlight(rect, deckRect, i, cards.length, "open");
      const clone = cloneCardForFlight(el, rect, spec.zIndex);
      clone.dataset.leadFlightDir = "open";
      fragment.appendChild(clone);
      clones.push(clone);
      hiddenCards.push(el);
      pending.push({ el, clone, spec });
    }
    flightLayerEl.replaceChildren(fragment);

    for (const { el, clone, spec } of pending) {
      el.style.opacity = "0";
      el.dataset.leadFlying = "open";
      const anim = clone.animate(
        [
          {
            transform: `translate3d(${spec.fromX}px, ${spec.fromY}px, 0) scale(${spec.scale}) rotate(${spec.rotateDeg}deg)`,
            opacity: 0,
            offset: 0,
          },
          { opacity: 1, offset: 0.14 },
          {
            transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)",
            opacity: 1,
            offset: 1,
          },
        ],
        {
          duration: spec.durationMs,
          delay: spec.delayMs,
          easing: OPEN_CARD_EASING,
          fill: "both",
        },
      );
      animations.push(anim);
      void anim.finished.then(
        () => {
          if (cancelled) return;
          el.style.opacity = "";
          delete el.dataset.leadFlying;
          clone.remove();
        },
        () => {
          // Cancelled animations are cleaned up synchronously in cancel().
        },
      );
    }
  }

  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      for (const anim of animations) anim.cancel();
      for (const el of hiddenCards) {
        el.style.opacity = "";
        delete el.dataset.leadFlying;
      }
      for (const clone of clones) clone.remove();
      flightLayerEl.replaceChildren();
    },
  };
}

/**
 * Plays the card recall closing choreography (2026-12-15):
 * Visible execution cards lift out of the fading modal and sweep back into the live source deck card.
 */
export function playCommandCloseMotion({
  scrimEl,
  modalEl,
  flightLayerEl,
  fallbackSourceRect,
  sourceTaskId,
}: {
  scrimEl: HTMLElement | null;
  modalEl: HTMLElement | null;
  flightLayerEl: HTMLElement | null;
  fallbackSourceRect: RectBox | null;
  sourceTaskId: string;
}): CloseFlightController {
  if (!shouldAnimateLeadCommand() || !canAnimateElement(modalEl) || !flightLayerEl) {
    return { cancel() {}, finished: Promise.resolve() };
  }

  // Phase 1: Single read pass.
  const modalRect = rectFromDom(modalEl);
  if (!modalRect) return { cancel() {}, finished: Promise.resolve() };
  const liveSourceRect = rectFromDom(findSourceCardElement(sourceTaskId)) ?? fallbackSourceRect;
  const deckRect = liveSourceRect ?? fallbackDeckRect(modalRect);
  const cards = collectVisibleCards(modalEl);
  const shift = computeModalOriginShift(modalRect, liveSourceRect, 0.24);

  // Phase 2: Single write pass.
  const animations: Animation[] = [];
  const hiddenCards: HTMLElement[] = [];
  const clones: HTMLElement[] = [];
  let cancelled = false;
  let maxEndMs = 250;

  if (canAnimateElement(scrimEl)) {
    animations.push(
      scrimEl.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 250,
        easing: CLOSE_SCRIM_EASING,
        fill: "forwards",
      }),
    );
  }

  animations.push(
    modalEl.animate(
      [
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        { transform: `translate3d(${shift.dx}px, ${shift.dy}px, 0) scale(0.93)`, opacity: 0 },
      ],
      {
        duration: 185,
        easing: CLOSE_MODAL_EASING,
        fill: "forwards",
      },
    ),
  );

  if (cards.length > 0) {
    const fragment = document.createDocumentFragment();
    const pending: Array<{ el: HTMLElement; clone: HTMLElement; spec: CardFlightSpec }> = [];
    for (let i = 0; i < cards.length; i++) {
      const { el, rect } = cards[i]!;
      const spec = computeCardFlight(rect, deckRect, i, cards.length, "close");
      maxEndMs = Math.max(maxEndMs, spec.delayMs + spec.durationMs);
      const clone = cloneCardForFlight(el, rect, spec.zIndex);
      clone.dataset.leadFlightDir = "close";
      fragment.appendChild(clone);
      clones.push(clone);
      hiddenCards.push(el);
      pending.push({ el, clone, spec });
    }
    flightLayerEl.replaceChildren(fragment);

    for (const { el, clone, spec } of pending) {
      el.style.opacity = "0";
      el.dataset.leadFlying = "close";
      const anim = clone.animate(
        [
          {
            transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)",
            opacity: 1,
            offset: 0,
          },
          { opacity: 0.94, offset: 0.74 },
          {
            transform: `translate3d(${spec.fromX}px, ${spec.fromY}px, 0) scale(${spec.scale}) rotate(${spec.rotateDeg}deg)`,
            opacity: 0,
            offset: 1,
          },
        ],
        {
          duration: spec.durationMs,
          delay: spec.delayMs,
          easing: CLOSE_CARD_EASING,
          fill: "both",
        },
      );
      animations.push(anim);
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const finished = new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(done, maxEndMs + 600);
    void Promise.allSettled(animations.map((a) => a.finished)).then(done);
  });

  return {
    finished,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      for (const anim of animations) anim.cancel();
      for (const el of hiddenCards) {
        el.style.opacity = "";
        delete el.dataset.leadFlying;
      }
      for (const clone of clones) clone.remove();
      flightLayerEl.replaceChildren();
    },
  };
}
