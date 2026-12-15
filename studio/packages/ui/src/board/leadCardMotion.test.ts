import { describe, expect, it } from "vitest";
import { computeCardFlight, computeModalOriginShift, isVisibleInViewport, type RectBox } from "./leadCardMotion.js";

describe("leadCardMotion", () => {
  const deck: RectBox = { left: 80, top: 140, width: 280, height: 180 };
  const modal: RectBox = { left: 100, top: 60, width: 1120, height: 740 };

  it("shifts modal shell gently toward the source deck card and clamps large offsets", () => {
    const near = computeModalOriginShift(modal, deck, 0.28);
    expect(near.dx).toBeLessThan(0);
    expect(near.dy).toBeLessThan(0);

    const farLeft: RectBox = { left: -2000, top: -1500, width: 280, height: 180 };
    const clamped = computeModalOriginShift(modal, farLeft, 0.5);
    expect(clamped.dx).toBe(-240);
    expect(clamped.dy).toBe(-180);

    expect(computeModalOriginShift(modal, null, 0.28)).toEqual({ dx: 0, dy: 14 });
  });

  it("deals cards out in forward stagger order and recalls them in reverse order", () => {
    const cards: RectBox[] = [
      { left: 360, top: 200, width: 260, height: 120 },
      { left: 640, top: 200, width: 260, height: 120 },
      { left: 920, top: 200, width: 260, height: 120 },
      { left: 360, top: 340, width: 260, height: 120 },
    ];

    const opens = cards.map((r, i) => computeCardFlight(r, deck, i, cards.length, "open"));
    expect(opens[0]!.delayMs).toBe(0);
    expect(opens[1]!.delayMs).toBeGreaterThan(opens[0]!.delayMs);
    expect(opens[3]!.delayMs).toBeGreaterThan(opens[2]!.delayMs);
    expect(opens[0]!.zIndex).toBeGreaterThan(opens[3]!.zIndex);
    // Card to the right of deck flies in from negative X (left).
    expect(opens[2]!.fromX).toBeLessThan(opens[0]!.fromX);

    const closes = cards.map((r, i) => computeCardFlight(r, deck, i, cards.length, "close"));
    // On recall, the last card starts first and the top card lands last on top.
    expect(closes[3]!.delayMs).toBe(0);
    expect(closes[0]!.delayMs).toBeGreaterThan(closes[3]!.delayMs);
    expect(closes[0]!.zIndex).toBeGreaterThan(closes[3]!.zIndex);
    expect(closes[0]!.durationMs).toBeLessThan(opens[0]!.durationMs);
  });

  it("caps stagger spread when many cards are visible so animations stay crisp", () => {
    const card: RectBox = { left: 500, top: 300, width: 260, height: 120 };
    const lastOpen = computeCardFlight(card, deck, 15, 16, "open");
    const firstClose = computeCardFlight(card, deck, 0, 16, "close");
    expect(lastOpen.delayMs).toBeLessThanOrEqual(130);
    expect(firstClose.delayMs).toBeLessThanOrEqual(80);
  });

  it("filters only cards visible inside the scroll viewport", () => {
    const viewport: RectBox = { left: 300, top: 180, width: 900, height: 500 };
    expect(isVisibleInViewport({ left: 320, top: 200, width: 260, height: 120 }, viewport)).toBe(true);
    expect(isVisibleInViewport({ left: 320, top: 750, width: 260, height: 120 }, viewport)).toBe(false);
    expect(isVisibleInViewport({ left: 320, top: 10, width: 260, height: 120 }, viewport)).toBe(false);
  });
});
