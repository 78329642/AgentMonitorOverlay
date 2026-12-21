import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasLink, CanvasNode } from "@amo-studio/protocol";
import { rebaseCanvas } from "./rebase.js";

const node = (id: string, x: number): CanvasNode => ({ id, kind: "task", taskId: id, pos: { x, y: 0 }, groupId: null });
const doc = (nodes: CanvasNode[], version = 1): CanvasDoc => ({ id: "topic", version, nodes, edges: [], groups: [], updatedAt: "" });

describe("canvas concurrent edits", () => {
  it("reapplies a drag and keeps the positions and newly added cards from another window", () => {
    const base = doc([node("a", 0), node("b", 10)]);
    const local = doc([node("a", 40), node("b", 10)]);
    const host = doc([node("a", 0), node("b", 50), node("new", 100)], 2);
    expect(rebaseCanvas(base, local, host)).toEqual({ doc: { ...host, links: [], nodes: [node("a", 40), node("b", 50), node("new", 100)] }, skipped: false });
  });

  it("keeps the Host value for overlapping edits and never recreates a moved card that was removed", () => {
    const base = doc([node("a", 0), node("b", 10)]);
    const local = doc([node("a", 40), node("b", 70)]);
    const host = doc([node("a", 60)], 4);
    expect(rebaseCanvas(base, local, host)).toEqual({ doc: host, skipped: true });
  });

  it("removes a card with its known visual link and retains execution dependencies", () => {
    const link: CanvasLink = { id: "visual", from: "a", to: "b", fromSide: "right", toSide: "left" };
    const base: CanvasDoc = { ...doc([node("a", 0), node("b", 10)]), links: [link], edges: [{ id: "execution", kind: "depends", from: "a", to: "b" }] };
    const local = { ...base, nodes: [base.nodes[0]!] };
    expect(rebaseCanvas(base, local, base)).toEqual({ doc: { ...local, links: [] }, skipped: false });

    const moved = { ...base, version: 2, nodes: [node("a", 0), node("b", 20)] };
    expect(rebaseCanvas(base, local, moved)).toEqual({ doc: moved, skipped: true });
    for (const links of [[{ ...link, label: "另一窗口的文字" }], [link, { ...link, id: "new" }]]) {
      const host = { ...base, version: 2, links };
      expect(rebaseCanvas(base, local, host)).toEqual({ doc: host, skipped: true });
    }
  });
});
