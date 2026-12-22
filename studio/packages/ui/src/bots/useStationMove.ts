import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

// Offset from the centred modal. CSS clamps the offset after a resize, including window resizes.
export function useStationMove() {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  function down(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
    const rect = event.currentTarget.closest(".modal")!.getBoundingClientRect();
    drag.current = { id: event.pointerId, x: event.clientX - rect.x - rect.width / 2, y: event.clientY - rect.y - rect.height / 2 };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function move(event: PointerEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    setPosition({ x: event.clientX - start.x - innerWidth / 2, y: event.clientY - start.y - innerHeight / 2 });
  }
  function reset() { setPosition({ x: 0, y: 0 }); }
  return {
    moved: position.x !== 0 || position.y !== 0, reset,
    style: { "--station-x": position.x + "px", "--station-y": position.y + "px" } as CSSProperties,
    handle: { onPointerDown: down, onPointerMove: move, onLostPointerCapture: () => { drag.current = null; } },
  };
}
