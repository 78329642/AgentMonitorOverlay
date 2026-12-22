import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { readStoredJson, writeStored, writeStoredJson } from "./stored.js";

interface Size {
  w: number;
  h: number;
}

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function read(key: string): Size | null {
  const value = readStoredJson(key) as Partial<Size> | null | undefined;
  return value && typeof value.w === "number" && typeof value.h === "number" ? { w: value.w, h: value.h } : null;
}

function availableSpace(dialog: HTMLElement): Size {
  const backdrop = dialog.parentElement!;
  const inset = getComputedStyle(backdrop);
  return {
    w: backdrop.clientWidth - parseFloat(inset.paddingLeft) - parseFloat(inset.paddingRight),
    h: backdrop.clientHeight - parseFloat(inset.paddingTop) - parseFloat(inset.paddingBottom),
  };
}

function edgeMultipliers(edge: ResizeEdge, centeredVertically: boolean): [number, number] {
  const mx = edge.includes("e") ? 2 : edge.includes("w") ? -2 : 0;
  const my = edge.includes("s") ? (centeredVertically ? 2 : 1) : edge.includes("n") ? (centeredVertically ? -2 : -1) : 0;
  return [mx, my];
}

export function useDialogSize(key: string, minWidth: number, minHeight: number, centeredVertically = false) {
  const [size, setSize] = useState<Size | null>(() => read(key));
  const [resizing, setResizing] = useState<ResizeEdge | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: Size; edge: ResizeEdge; next?: Size } | null>(null);

  useEffect(() => {
    setSize(read(key));
    drag.current = null;
    setResizing(null);
  }, [key]);

  function fit(dialog: HTMLElement, w: number, h: number): Size {
    const limit = availableSpace(dialog);
    const maxW = Math.max(240, limit.w);
    const maxH = Math.max(200, limit.h);
    return {
      w: Math.round(Math.min(maxW, Math.max(Math.min(minWidth, maxW), w))),
      h: Math.round(Math.min(maxH, Math.max(Math.min(minHeight, maxH), h))),
    };
  }

  function reset() {
    setSize(null);
    writeStored(key, null);
  }

  function handleFor(edge: ResizeEdge) {
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        const dialog = e.currentTarget.closest(".modal") as HTMLElement | null ?? e.currentTarget.parentElement;
        if (!dialog?.parentElement || e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        const { width, height } = dialog.getBoundingClientRect();
        drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, start: { w: width, h: height }, edge };
        setResizing(edge);
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const active = drag.current;
        const dialog = e.currentTarget.closest(".modal") as HTMLElement | null ?? e.currentTarget.parentElement;
        if (active?.pointerId !== e.pointerId || !dialog) return;
        // A centred dialog grows on both sides of an axis while its grab point follows the pointer.
        const [mx, my] = edgeMultipliers(active.edge, centeredVertically);
        const w = active.start.w + mx * (e.clientX - active.x);
        const h = active.start.h + my * (e.clientY - active.y);
        active.next = fit(dialog, w, h);
        setSize(active.next);
      },
      onLostPointerCapture(e: PointerEvent<HTMLElement>) {
        const active = drag.current;
        if (active?.pointerId !== e.pointerId) return;
        drag.current = null;
        setResizing(null);
        if (active.next) writeStoredJson(key, active.next);
      },
      onDoubleClick: reset,
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        const dialog = e.currentTarget.closest(".modal") as HTMLElement | null ?? e.currentTarget.parentElement;
        if (!dialog?.parentElement) return;
        const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const delta = arrows[e.key];
        if (!delta) return;
        e.preventDefault();
        const { width, height } = dialog.getBoundingClientRect();
        const step = e.shiftKey ? 48 : 12;
        const next = fit(dialog, width + delta[0] * step, height + delta[1] * step);
        setSize(next);
        writeStoredJson(key, next);
      },
    };
  }

  const grip = handleFor("se");
  const style: CSSProperties | undefined = size ? { width: Math.max(minWidth, size.w), height: Math.max(minHeight, size.h) } : undefined;
  return { style, grip, handleFor, reset, customized: size !== null, resizing };
}
