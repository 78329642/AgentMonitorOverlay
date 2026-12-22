import type { Point } from "./botSurface.js";
import { SPATIAL_BOT_DRAG_STYLES, type SkinBotDragStyle } from "../lib/skin.js";

export type SpatialBox = { left: number; right: number; top: number; bottom: number };

export interface SpatialTarget {
  el: Element;
  nodes: HTMLElement[];
  boxes: SpatialBox[];
}

export function isSpatialStyle(style: string): style is SkinBotDragStyle {
  return SPATIAL_BOT_DRAG_STYLES.has(style as SkinBotDragStyle);
}

function unionBox(boxes: SpatialBox[]): SpatialBox {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const b of boxes) {
    if (b.left < left) left = b.left;
    if (b.top < top) top = b.top;
    if (b.right > right) right = b.right;
    if (b.bottom > bottom) bottom = b.bottom;
  }
  return { left, top, right, bottom };
}

function distToBox(px: number, py: number, b: SpatialBox) {
  const dx = Math.max(b.left - px, 0, px - b.right);
  const dy = Math.max(b.top - py, 0, py - b.bottom);
  return Math.hypot(dx, dy);
}

function nearestPoint(px: number, py: number, b: SpatialBox) {
  return { x: Math.max(b.left, Math.min(px, b.right)), y: Math.max(b.top, Math.min(py, b.bottom)) };
}

function nearestEdge(px: number, py: number, b: SpatialBox): "left" | "right" | "top" | "bottom" {
  const dl = Math.abs(px - b.left), dr = Math.abs(px - b.right);
  const dt = Math.abs(py - b.top), db = Math.abs(py - b.bottom);
  const m = Math.min(dl, dr, dt, db);
  if (m === dl) return "left";
  if (m === dr) return "right";
  if (m === dt) return "top";
  return "bottom";
}

function drawCurve(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, stroke: string | CanvasGradient, width: number, alpha: number, dashed?: number[], bend = 0.16) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const dx = x2 - x1, dy = y2 - y1;
  const cx = mx - dy * bend, cy = my + dx * bend;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.strokeStyle = stroke;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  if (dashed) ctx.setLineDash(dashed);
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
  return { cx, cy };
}

function quadPoint(t: number, x1: number, y1: number, cx: number, cy: number, x2: number, y2: number) {
  const mt = 1 - t;
  return { x: mt * mt * x1 + 2 * mt * t * cx + t * t * x2, y: mt * mt * y1 + 2 * mt * t * cy + t * t * y2 };
}

function drawLightning(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, alpha: number, now: number, reduced: boolean) {
  const steps = reduced ? 2 : 8;
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const pts: Point[] = [{ x: x1, y: y1 }];
  const seed = Math.floor(now / 45);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const jitter = reduced ? 0 : Math.sin(seed * 12.7 + i * 4.3) * Math.min(14, len * 0.12) * Math.sin(t * Math.PI);
    pts.push({ x: x1 + dx * t + nx * jitter, y: y1 + dy * t + ny * jitter });
  }
  pts.push({ x: x2, y: y2 });
  ctx.save();
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.strokeStyle = "#a45cff";
  ctx.lineWidth = 5;
  ctx.globalAlpha = alpha * 0.42;
  ctx.shadowColor = "#4df6ff";
  ctx.shadowBlur = 14;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.strokeStyle = "#d8feff";
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = alpha;
  ctx.stroke();
  ctx.restore();
}

function drawSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(0, 0, size, 0);
  ctx.quadraticCurveTo(0, 0, 0, size);
  ctx.quadraticCurveTo(0, 0, -size, 0);
  ctx.quadraticCurveTo(0, 0, 0, -size);
  ctx.fill();
  ctx.restore();
}

export function createSpatialFx(
  signal: AbortSignal,
  readTargets: () => { current?: Element; targets: SpatialTarget[] },
) {
  const canvas = document.createElement("canvas");
  canvas.className = "bot-flight-fx";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  let pointer: Point | null = null;
  let prevPointer: Point | null = null;
  let raf = 0;
  let lastNow = performance.now();

  const sonarRings: Array<{ x: number; y: number; r: number; maxR: number }> = [];
  let lastSonarTime = 0;
  let lastSonarPos: Point | null = null;
  const sonarLit = new Map<Element, number>();
  const holoLit = new Map<Element, number>();
  const stardust: Array<{ x: number; y: number; vx: number; vy: number; life: number; size: number; color: string }> = [];
  let lastStyle = "";

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize, { signal });

  function resetNode(node: HTMLElement, spatial: boolean) {
    if (spatial) {
      node.style.setProperty("--bd-op", "0");
    } else {
      node.style.removeProperty("--bd-op");
      node.style.removeProperty("--bd-lx");
      node.style.removeProperty("--bd-ly");
    }
    delete node.dataset.bdEdge;
  }

  function applyLight(nodes: HTMLElement[], boxes: SpatialBox[], p: Point) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const b = boxes[i] ?? boxes[0];
      if (!node || !b) continue;
      node.style.setProperty("--bd-lx", `${p.x - b.left}px`);
      node.style.setProperty("--bd-ly", `${p.y - b.top}px`);
    }
  }

  function setOp(nodes: HTMLElement[], op: number) {
    const v = op.toFixed(3);
    for (const n of nodes) n.style.setProperty("--bd-op", v);
  }

  function setEdge(nodes: HTMLElement[], edge: "left" | "right" | "top" | "bottom") {
    for (const n of nodes) n.dataset.bdEdge = edge;
  }

  function tick(now: number) {
    if (signal.aborted) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastNow) / 1000);
    lastNow = now;

    const style = document.documentElement.dataset.botDragStyle || "marching";
    if (style !== lastStyle) {
      lastStyle = style;
      sonarRings.length = 0;
      sonarLit.clear();
      holoLit.clear();
      stardust.length = 0;
      if (style === "sonar" && pointer) sonarRings.push({ x: pointer.x, y: pointer.y, r: 12, maxR: 340 });
    }

    if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight);
    const spatial = isSpatialStyle(style);
    const { current, targets } = readTargets();

    if (!spatial) {
      for (const t of targets) for (const n of t.nodes) resetNode(n, false);
      return;
    }

    for (const t of targets) {
      for (const n of t.nodes) resetNode(n, true);
    }

    if (!pointer || !ctx) return;
    const p = pointer;
    const moveDist = prevPointer ? Math.hypot(p.x - prevPointer.x, p.y - prevPointer.y) : 0;
    prevPointer = { ...p };

    const items = targets
      .filter(t => t.boxes.length > 0)
      .map(t => {
        const box = unionBox(t.boxes);
        return {
          ...t,
          box,
          cx: (box.left + box.right) / 2,
          cy: (box.top + box.bottom) / 2,
          d: distToBox(p.x, p.y, box),
          np: nearestPoint(p.x, p.y, box),
        };
      });
    items.sort((a, b) => a.d - b.d);

    // 命中子元素时自动隐藏其祖先容器的候选框，彻底消灭嵌套套娃
    const hideAncestor = (el: Element) => !!current && el !== current && el.contains(current);

    if (style === "spotlight") {
      for (const it of items) {
        if (it.el === current || hideAncestor(it.el)) continue;
        if (it.d < 230) {
          const f = 1 - it.d / 230;
          setOp(it.nodes, f * f * 0.86);
        }
      }
    } else if (style === "tether") {
      const top3 = items.filter(it => !hideAncestor(it.el)).slice(0, 3);
      top3.forEach((it, idx) => {
        if (it.el !== current) setOp(it.nodes, idx === 0 ? 0.92 : idx === 1 ? 0.48 : 0.24);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(it.cx, it.cy);
        ctx.strokeStyle = it.el === current ? "#18c2a5" : "#7aa2ff";
        ctx.globalAlpha = it.el === current ? 0.82 : idx === 1 ? 0.42 : 0.2;
        ctx.lineWidth = it.el === current ? 1.6 : 1;
        if (it.el !== current) ctx.setLineDash([3, 5]);
        ctx.stroke();
        ctx.restore();
      });
    } else if (style === "edge-magnet") {
      items.filter(it => it.d < 220 && !hideAncestor(it.el)).slice(0, 4).forEach(it => {
        if (it.el === current) return;
        setOp(it.nodes, Math.max(0.2, (1 - it.d / 220) * 0.92));
        setEdge(it.nodes, nearestEdge(p.x, p.y, it.box));
      });
    } else if (style === "sonar") {
      const moved = lastSonarPos ? Math.hypot(p.x - lastSonarPos.x, p.y - lastSonarPos.y) : Infinity;
      if (!reduced && (now - lastSonarTime > 1250 || moved > 150)) {
        sonarRings.push({ x: p.x, y: p.y, r: 16, maxR: 340 });
        lastSonarTime = now;
        lastSonarPos = { ...p };
      }
      for (let i = sonarRings.length - 1; i >= 0; i--) {
        const ring = sonarRings[i];
        if (!ring) continue;
        ring.r += dt * 360;
        const life = 1 - ring.r / ring.maxR;
        if (life <= 0) { sonarRings.splice(i, 1); continue; }
        ctx.save();
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        ctx.strokeStyle = "#38d9c0";
        ctx.globalAlpha = life * 0.42;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
        for (const it of items) {
          if (Math.abs(Math.hypot(it.cx - ring.x, it.cy - ring.y) - ring.r) < 24) {
            sonarLit.set(it.el, Math.min(1, Math.max(sonarLit.get(it.el) || 0, life * 0.95)));
          }
        }
      }
      for (const it of items) {
        if (reduced && it.d < 200 && it.el !== current && !hideAncestor(it.el)) {
          setOp(it.nodes, (1 - it.d / 200) * 0.6);
          continue;
        }
        const v = (sonarLit.get(it.el) || 0) - dt * 1.45;
        if (v > 0.02) {
          sonarLit.set(it.el, v);
          if (it.el !== current && !hideAncestor(it.el)) setOp(it.nodes, v);
        } else sonarLit.delete(it.el);
      }
    } else if (style === "compass") {
      const R = 52;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(122, 162, 255, 0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
      items.filter(it => it.el !== current && !hideAncestor(it.el)).slice(0, 3).forEach((it, idx) => {
        const ang = Math.atan2(it.cy - p.y, it.cx - p.x);
        const px = p.x + Math.cos(ang) * R, py = p.y + Math.sin(ang) * R;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(p.x + Math.cos(ang) * (R + (idx === 0 ? 9 : 6)), p.y + Math.sin(ang) * (R + (idx === 0 ? 9 : 6)));
        ctx.strokeStyle = idx === 0 ? "#18c2a5" : "#7aa2ff";
        ctx.globalAlpha = idx === 0 ? 0.95 : idx === 1 ? 0.58 : 0.32;
        ctx.lineWidth = idx === 0 ? 2.5 : 1.6;
        ctx.lineCap = "round";
        ctx.stroke();
      });
      ctx.restore();
    } else if (style === "rim-light") {
      for (const it of items) {
        if (it.el === current || hideAncestor(it.el) || it.d >= 245) continue;
        setOp(it.nodes, Math.pow(1 - it.d / 245, 0.7));
        applyLight(it.nodes, it.boxes, p);
      }
    } else if (style === "firefly") {
      items.filter(it => !hideAncestor(it.el)).slice(0, 2).forEach((it, idx) => {
        if (it.el !== current) setOp(it.nodes, idx === 0 ? 0.75 : 0.3);
        if (it.el === current) return;
        const { cx, cy } = drawCurve(ctx, p.x, p.y, it.np.x, it.np.y, "#7aa2ff", 1, idx === 0 ? 0.24 : 0.11);
        const count = reduced ? 1 : (idx === 0 ? 3 : 2);
        for (let k = 0; k < count; k++) {
          const t = reduced ? 0.5 : ((now * 0.0012 + k / count + idx * 0.37) % 1);
          const pt = quadPoint(t, p.x, p.y, cx, cy, it.np.x, it.np.y);
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, idx === 0 ? 3 : 2, 0, Math.PI * 2);
          ctx.fillStyle = idx === 0 ? "#4de6c8" : "#8fb4ff";
          ctx.globalAlpha = reduced ? 0.85 : Math.sin(t * Math.PI) * (idx === 0 ? 0.95 : 0.45);
          ctx.shadowColor = "#18c2a5";
          ctx.shadowBlur = 8;
          ctx.fill();
          ctx.restore();
        }
      });
    } else if (style === "prism-caustics") {
      const g = ctx.createRadialGradient(p.x, p.y, 8, p.x, p.y, 210);
      g.addColorStop(0, "rgba(168, 117, 255, 0.16)");
      g.addColorStop(0.45, "rgba(56, 242, 200, 0.07)");
      g.addColorStop(1, "rgba(255, 94, 168, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 210, 0, Math.PI * 2);
      ctx.fill();

      for (const it of items) {
        if (it.el === current || hideAncestor(it.el) || it.d >= 235) continue;
        setOp(it.nodes, Math.pow(1 - it.d / 235, 0.68));
        applyLight(it.nodes, it.boxes, p);
      }
      if (current) {
        const cur = items.find(it => it.el === current);
        if (cur) {
          const pulse = reduced ? 0.85 : (0.6 + 0.4 * Math.sin(now * 0.008));
          drawSparkle(ctx, cur.box.left, cur.box.top, 8 * pulse, "#ffffff", 0.9);
          drawSparkle(ctx, cur.box.right, cur.box.bottom, 7 * (1.2 - pulse * 0.4), "#6fffe9", 0.85);
        }
      }
    } else if (style === "plasma-arc") {
      items.filter(it => it.d < 260 && !hideAncestor(it.el)).slice(0, 2).forEach((it, idx) => {
        if (it.el === current) return;
        setOp(it.nodes, idx === 0 ? 0.95 : 0.45);
        setEdge(it.nodes, nearestEdge(p.x, p.y, it.box));
        drawLightning(ctx, p.x, p.y, it.np.x, it.np.y, idx === 0 ? 0.92 : 0.36, now + idx * 100, reduced);
        ctx.save();
        ctx.beginPath();
        ctx.arc(it.np.x, it.np.y, idx === 0 ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#4df6ff";
        ctx.shadowBlur = 12;
        ctx.globalAlpha = idx === 0 ? 0.95 : 0.45;
        ctx.fill();
        ctx.restore();
      });
    } else if (style === "stardust") {
      if (!reduced && (moveDist > 1.5 || Math.random() < 0.25)) {
        const colors = ["#ffd166", "#ff85c0", "#b37feb", "#5cdbd3"];
        stardust.push({
          x: p.x + (Math.random() - 0.5) * 18,
          y: p.y + (Math.random() - 0.5) * 18,
          vx: (Math.random() - 0.5) * 24,
          vy: (Math.random() - 0.5) * 24 - 8,
          life: 1,
          size: 2 + Math.random() * 4,
          color: colors[Math.floor(Math.random() * colors.length)] ?? "#ffd166",
        });
      }
      for (let i = stardust.length - 1; i >= 0; i--) {
        const sp = stardust[i];
        if (!sp) continue;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.life -= dt * 1.4;
        if (sp.life <= 0) { stardust.splice(i, 1); continue; }
        drawSparkle(ctx, sp.x, sp.y, sp.size * sp.life, sp.color, sp.life * 0.9);
      }
      items.filter(it => it.d < 220 && !hideAncestor(it.el)).slice(0, 3).forEach((it, idx) => {
        if (it.el === current) return;
        setOp(it.nodes, (1 - it.d / 220) * (idx === 0 ? 0.95 : 0.52));
        applyLight(it.nodes, it.boxes, p);
        if (idx === 0) {
          drawSparkle(ctx, it.np.x, it.np.y, reduced ? 7 : (7 + Math.sin(now * 0.01) * 2), "#ffd166", 0.9);
        }
      });
    } else if (style === "aurora-ribbon") {
      items.filter(it => it.d < 270 && !hideAncestor(it.el)).slice(0, 3).forEach((it, idx) => {
        if (it.el === current) return;
        setOp(it.nodes, idx === 0 ? 0.92 : idx === 1 ? 0.48 : 0.24);
        applyLight(it.nodes, it.boxes, p);
        const grad = ctx.createLinearGradient(p.x, p.y, it.np.x, it.np.y);
        grad.addColorStop(0, "#38f2c8");
        grad.addColorStop(0.5, "#8b6bff");
        grad.addColorStop(1, "#ff5ea8");
        const sway = (reduced ? 0 : Math.sin(now * 0.003 + idx * 1.8) * 0.14) + (idx % 2 ? 0.12 : -0.12);
        const baseAlpha = idx === 0 ? 0.82 : idx === 1 ? 0.42 : 0.2;
        drawCurve(ctx, p.x, p.y, it.np.x, it.np.y, grad, idx === 0 ? 9 : 5, baseAlpha * 0.28, undefined, sway);
        drawCurve(ctx, p.x, p.y, it.np.x, it.np.y, grad, idx === 0 ? 2 : 1.2, baseAlpha, undefined, sway);
        ctx.save();
        ctx.beginPath();
        ctx.arc(it.np.x, it.np.y, idx === 0 ? 5 : 3, 0, Math.PI * 2);
        ctx.fillStyle = "#38f2c8";
        ctx.shadowColor = "#ff5ea8";
        ctx.shadowBlur = 12;
        ctx.globalAlpha = baseAlpha;
        ctx.fill();
        ctx.restore();
      });
    } else if (style === "holo-scan") {
      const R = 215;
      const sweep = reduced ? 0 : ((now * 0.0024) % (Math.PI * 2));
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(64, 242, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 8]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, R * 0.55, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 64, 180, 0.16)";
      ctx.setLineDash([3, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (!reduced) {
        ctx.translate(p.x, p.y);
        ctx.rotate(sweep);
        const sg = ctx.createRadialGradient(0, 0, 12, 0, 0, R);
        sg.addColorStop(0, "rgba(64, 242, 255, 0.22)");
        sg.addColorStop(0.65, "rgba(255, 64, 180, 0.1)");
        sg.addColorStop(1, "rgba(64, 242, 255, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R, -0.55, 0);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(R, 0);
        ctx.strokeStyle = "rgba(64, 242, 255, 0.72)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();

      for (const it of items) {
        if (reduced) {
          if (it.d < R && it.el !== current && !hideAncestor(it.el)) setOp(it.nodes, (1 - it.d / R) * 0.7);
          continue;
        }
        if (it.d < R) {
          let ang = Math.atan2(it.cy - p.y, it.cx - p.x);
          if (ang < 0) ang += Math.PI * 2;
          let diff = Math.abs(ang - sweep);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          if (diff < 0.24) holoLit.set(it.el, 1);
        }
        const v = (holoLit.get(it.el) || 0) - dt * 1.1;
        if (v > 0.02) {
          holoLit.set(it.el, v);
          if (it.el !== current && !hideAncestor(it.el)) setOp(it.nodes, v);
        } else holoLit.delete(it.el);
      }
    }
  }

  raf = requestAnimationFrame(tick);
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(raf);
    canvas.remove();
  }, { once: true });

  return {
    point(next: Point | null) {
      pointer = next ? { x: next.x, y: next.y } : null;
    },
  };
}
