import type { Point } from "./botSurface.js";
import type { SkinBotWheelStyle } from "../lib/skin.js";

export interface WheelItem {
  id: "desktop" | "outside" | "snip" | "cancel" | "pocket" | "bag";
  label: string;
  short: string;
  sub: string;
  tone?: "danger" | "violet";
}

function polar(cx: number, cy: number, r: number, deg: number): Point {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function slicePath(cx: number, cy: number, rIn: number, rOut: number, startDeg: number, endDeg: number) {
  const p1 = polar(cx, cy, rOut, startDeg);
  const p2 = polar(cx, cy, rOut, endDeg);
  const p3 = polar(cx, cy, rIn, endDeg);
  const p4 = polar(cx, cy, rIn, startDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${p1.x} ${p1.y} A ${rOut} ${rOut} 0 ${large} 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${rIn} ${rIn} 0 ${large} 0 ${p4.x} ${p4.y} Z`;
}

type RenderedEntry = {
  item: WheelItem;
  mid: number;
  dom?: HTMLElement;
  pos?: Point;
  path?: SVGPathElement;
  t1?: SVGTextElement;
  t2?: SVGTextElement;
};

export function createBotWheel(origin: Element) {
  const backdrop = document.createElement("div");
  backdrop.className = "bot-wheel-backdrop";
  backdrop.setAttribute("aria-hidden", "true");

  const root = document.createElement("div");
  root.className = "bot-wheel-root";
  root.setAttribute("aria-hidden", "true");

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "bot-wheel-svg");
  svg.setAttribute("viewBox", "0 0 280 280");

  const nodesLayer = document.createElement("div");
  nodesLayer.className = "bot-wheel-nodes";

  const hub = document.createElement("div");
  hub.className = "bot-wheel-hub";
  const avatarWrap = document.createElement("div");
  avatarWrap.className = "bot-wheel-avatar";
  const cloned = origin.querySelector(".bot-group-faces, .bot-avatar");
  if (cloned) avatarWrap.append(cloned.cloneNode(true));
  const hubTitle = document.createElement("strong");
  hubTitle.textContent = "继续拖动";
  hub.append(avatarWrap, hubTitle);

  const dot = document.createElement("div");
  dot.className = "bot-wheel-dot";
  dot.style.left = "140px";
  dot.style.top = "140px";

  root.append(svg, nodesLayer, hub, dot);
  document.body.append(backdrop, root);

  let opened = false;
  let center: Point = { x: 0, y: 0 };
  let entries: RenderedEntry[] = [];
  let activeIdx = -1;
  let beam: SVGLineElement | null = null;

  function currentStyle(): SkinBotWheelStyle {
    const raw = document.documentElement.dataset.botWheelStyle;
    if (raw === "tactical" || raw === "pills" || raw === "orbs" || raw === "airy-solid" || raw === "aurora-jewel") return raw;
    return "airy-solid";
  }

  function build(items: WheelItem[], style: SkinBotWheelStyle) {
    root.dataset.wheelStyle = style;
    backdrop.dataset.wheelStyle = style;
    svg.innerHTML = "";
    nodesLayer.innerHTML = "";
    entries = [];
    beam = null;

    const ns = "http://www.w3.org/2000/svg" as const;
    const defs = document.createElementNS(ns, "defs");
    defs.innerHTML = `<linearGradient id="amoWheelPrism" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38f2c8"/><stop offset="50%" stop-color="#a875ff"/><stop offset="100%" stop-color="#ff5ea8"/>
    </linearGradient>
    <linearGradient id="amoWheelAurora" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="rgba(56,242,200,0.34)"/><stop offset="50%" stop-color="rgba(168,117,255,0.38)"/><stop offset="100%" stop-color="rgba(255,94,168,0.34)"/>
    </linearGradient>`;
    svg.append(defs);

    const n = items.length;
    if (!n) return;
    const step = 360 / n;
    const offset = -step / 2;

    if (style === "pills" || style === "orbs") {
      const ring = document.createElementNS(ns, "circle");
      ring.setAttribute("cx", "140");
      ring.setAttribute("cy", "140");
      ring.setAttribute("r", "96");
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", "rgba(255,255,255,0.12)");
      if (style === "orbs") ring.setAttribute("stroke-dasharray", "3 7");
      svg.append(ring);

      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", "140");
      line.setAttribute("y1", "140");
      line.setAttribute("x2", "140");
      line.setAttribute("y2", "140");
      line.setAttribute("stroke", "#2de6c6");
      line.setAttribute("stroke-width", "2");
      line.setAttribute("opacity", "0");
      svg.append(line);
      beam = line;

      items.forEach((item, i) => {
        const mid = i * step;
        const pos = polar(140, 140, 98, mid);
        const dom = document.createElement("div");
        dom.className = (style === "pills" ? "bot-wheel-pill" : "bot-wheel-orb") + (item.tone ? ` is-${item.tone}` : "");
        dom.style.left = `${pos.x}px`;
        dom.style.top = `${pos.y}px`;
        dom.textContent = style === "pills" ? item.label : item.short;
        nodesLayer.append(dom);
        entries.push({ item, mid, dom, pos });
      });
      return;
    }

    items.forEach((item, i) => {
      const start = offset + i * step + 2;
      const end = offset + (i + 1) * step - 2;
      const mid = (start + end) / 2;

      const g = document.createElementNS(ns, "g");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", slicePath(140, 140, 54, 130, start, end));
      path.setAttribute("class", "bot-wheel-slice" + (item.tone ? ` is-${item.tone}` : ""));

      const lp = polar(140, 140, 92, mid);
      const toneCls = item.tone ? ` is-${item.tone}` : "";
      const t1 = document.createElementNS(ns, "text");
      t1.setAttribute("x", String(lp.x));
      t1.setAttribute("y", String(lp.y - 6));
      t1.setAttribute("class", "bot-wheel-label" + toneCls);
      t1.textContent = item.label;

      const t2 = document.createElementNS(ns, "text");
      t2.setAttribute("x", String(lp.x));
      t2.setAttribute("y", String(lp.y + 10));
      t2.setAttribute("class", "bot-wheel-sub" + toneCls);
      t2.textContent = item.sub;

      g.append(path, t1, t2);
      svg.append(g);
      entries.push({ item, mid, path, t1, t2 });
    });
  }

  function update(point: Point) {
    if (!opened || !entries.length) return;
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    const dist = Math.hypot(dx, dy);
    const rad = Math.atan2(dy, dx);
    const clamped = Math.min(dist, 120);
    dot.style.left = `${140 + Math.cos(rad) * clamped}px`;
    dot.style.top = `${140 + Math.sin(rad) * clamped}px`;

    if (dist < 44) {
      activeIdx = -1;
    } else {
      const deg = ((rad * 180) / Math.PI + 90 + 360) % 360;
      const step = 360 / entries.length;
      activeIdx = Math.floor(((deg + step / 2) % 360) / step);
    }

    if (beam) {
      const active = entries[activeIdx];
      if (active?.pos) {
        beam.setAttribute("x2", String(active.pos.x));
        beam.setAttribute("y2", String(active.pos.y));
        beam.setAttribute("opacity", "0.75");
      } else {
        beam.setAttribute("opacity", "0");
      }
    }

    entries.forEach((entry, i) => {
      const on = i === activeIdx;
      entry.dom?.classList.toggle("is-on", on);
      if (entry.path) {
        entry.path.classList.toggle("is-on", on);
        entry.t1?.classList.toggle("is-on", on);
        entry.t2?.classList.toggle("is-on", on);
        if (on) {
          const shift = polar(0, 0, 6, entry.mid);
          entry.path.style.transform = `translate(${shift.x}px, ${shift.y}px)`;
        } else {
          entry.path.style.transform = "";
        }
      }
    });

    const chosen = entries[activeIdx];
    hub.classList.toggle("has-pick", !!chosen);
    if (chosen) {
      hubTitle.textContent = chosen.item.label;
      const look = polar(0, 0, 4, chosen.mid);
      avatarWrap.style.transform = `translate(${look.x}px, ${look.y}px) scale(1.06)`;
    } else {
      hubTitle.textContent = "继续拖动";
      avatarWrap.style.transform = "";
    }
    // Hover activation requires entering the visible control, not just its direction.
    if (chosen?.item.id === "snip") {
      if (chosen.dom) {
        const rect = chosen.dom.getBoundingClientRect();
        if (point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom) return chosen.item;
      } else if (dist >= 54 && dist <= 136) return chosen.item;
    }
  }

  return {
    get isOpen() { return opened; },
    open(at: Point, items: WheelItem[]) {
      if (!items.length) return;
      center = {
        x: Math.max(150, Math.min(innerWidth - 150, at.x)),
        y: Math.max(150, Math.min(innerHeight - 150, at.y)),
      };
      opened = true;
      activeIdx = -1;
      build(items, currentStyle());
      root.style.left = `${center.x}px`;
      root.style.top = `${center.y}px`;
      backdrop.classList.add("is-open");
      root.classList.add("is-open");
      update(at);
    },
    move: update,
    close(trigger: boolean): WheelItem | null {
      if (!opened) return null;
      const picked = trigger ? (entries[activeIdx]?.item ?? null) : null;
      opened = false;
      activeIdx = -1;
      backdrop.classList.remove("is-open");
      root.classList.remove("is-open");
      return picked;
    },
    destroy() {
      opened = false;
      backdrop.remove();
      root.remove();
    },
  };
}
