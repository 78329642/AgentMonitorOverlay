import { playful } from "./botToys.js";
import type { Point } from "./botSurface.js";
import { createSpatialFx, isSpatialStyle } from "./botSpatialFx.js";

type Box = { left: number; right: number; top: number; bottom: number };
type Clips = Map<Element, Box>;
type Candidate = { kind: string; range?: Range };

function intersect(rect: Box, clip: Box): Box {
  return { left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) };
}
function nonempty(box: Box) { return box.right > box.left && box.bottom > box.top; }

// Coordinates stay in viewport pixels, including the canvas transform. Share the
// scrollport measurements between siblings and exclude borders and scrollbar gutters.
function clipAt(parent: HTMLElement | null, clips: Clips): Box {
  if (!parent) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const cached = clips.get(parent);
  if (cached) return cached;
  let clip = clipAt(parent.parentElement, clips);
  const style = getComputedStyle(parent);
  const x = style.overflowX !== "visible", y = style.overflowY !== "visible";
  if ((x || y) && parent.offsetWidth && parent.offsetHeight) {
    const rect = parent.getBoundingClientRect();
    const sx = rect.width / parent.offsetWidth, sy = rect.height / parent.offsetHeight;
    const left = rect.left + parent.clientLeft * sx, top = rect.top + parent.clientTop * sy;
    clip = intersect(clip, { left: x ? left : clip.left, right: x ? left + parent.clientWidth * sx : clip.right,
      top: y ? top : clip.top, bottom: y ? top + parent.clientHeight * sy : clip.bottom });
  }
  clips.set(parent, clip);
  return clip;
}

// A Range can include whole Markdown elements. Their boxes span unselected space,
// so measure just text runs and join adjacent fragments of the same visual line.
function selectionBoxes(range: Range, clips: Clips) {
  const lines: Box[] = [];
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const part = document.createRange();
  for (let node: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    if (part.collapsed) continue;
    const clip = clipAt(node.parentElement, clips);
    for (const rect of part.getClientRects()) {
      const box = intersect(rect, clip);
      if (!nonempty(box)) continue;
      const last = lines.at(-1);
      if (last && Math.abs(last.top - box.top) < 3 && Math.abs(last.bottom - box.bottom) < 3 && box.left <= last.right + 2 && box.right >= last.left - 2) {
        last.left = Math.min(last.left, box.left); last.right = Math.max(last.right, box.right);
        last.top = Math.min(last.top, box.top); last.bottom = Math.max(last.bottom, box.bottom);
      } else lines.push(box);
    }
  }
  return lines;
}

const surfaceSelector = "[data-bot-surface], [data-flight-pad]";
function exposed(target: Element, box: Box) {
  // Ignore a mounted view behind a dialog. A nested link or card may cover its
  // parent's centre while the rest of the message or canvas still accepts drops.
  return [.5, .1, .9].some(k => {
    const hit = document.elementFromPoint(box.left + k * (box.right - box.left), box.top + k * (box.bottom - box.top));
    return hit?.closest(surfaceSelector) === target;
  });
}

// Independent frames leave native pseudo-elements, hit testing and stacking intact.
// Only the active target follows every frame. Candidates are measured in batches
// when the viewport, mounted targets or available gestures change.
export function targetFrame() {
  const frames = new Map<Element, HTMLElement[]>();
  const frameBoxes = new Map<Element, Box[]>();
  let current: Element | undefined;
  let activeRange: Range | undefined;
  let mode = "", raf = 0;
  let refresh = () => {};
  let spatial: ReturnType<typeof createSpatialFx> | undefined;
  let lastPoint: Point | null = null;
  function remove(target: Element) {
    frames.get(target)?.forEach(node => node.remove());
    frames.delete(target);
    frameBoxes.delete(target);
  }
  function geometry(target: Element, clips: Clips, range?: Range) {
    if (!target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    if (range) return selectionBoxes(range, clips);
    const clip = clipAt(target.parentElement, clips);
    return Array.from(target.getClientRects(), rect => intersect(rect, clip)).filter(nonempty);
  }
  function paint(target: Element, boxes: Box[], range?: Range, kind?: string) {
    if (!boxes.length) { remove(target); return; }
    const nodes = frames.get(target) ?? [];
    const style = document.documentElement.dataset.botDragStyle || "marching";
    while (nodes.length > boxes.length) nodes.pop()!.remove();
    boxes.forEach(({ top, right, bottom, left }, i) => {
      let node = nodes[i];
      if (!node) {
        node = document.createElement("div");
        node.className = "bot-drag-zone bot-flight-frame";
        node.setAttribute("aria-hidden", "true");
        nodes.push(node);
        document.body.append(node);
      }
      const inset = [top, innerWidth - right, innerHeight - bottom, left].map(v => v + "px").join(" ");
      if (node.style.inset !== inset) node.style.inset = inset;
      if (node.dataset.dragStyle !== style) node.dataset.dragStyle = style;
      node.toggleAttribute("data-bot-selection", !!range);
      if (kind) {
        delete node.dataset.botOver;
        if (node.dataset.botCandidate !== kind) node.dataset.botCandidate = kind;
        if (isSpatialStyle(style) && !node.style.getPropertyValue("--bd-op")) node.style.setProperty("--bd-op", "0");
      } else {
        delete node.dataset.botCandidate;
        node.style.removeProperty("--bd-op");
        delete node.dataset.bdEdge;
        if (node.dataset.botOver !== mode) node.dataset.botOver = mode;
      }
    });
    frames.set(target, nodes);
    frameBoxes.set(target, boxes);
  }
  function follow() {
    if (!current?.isConnected) { clear(); return; }
    paint(current, geometry(current, new Map(), activeRange), activeRange);
    // A long selection can include thousands of text nodes. Remeasure it with
    // the visible batch on scroll, resize or DOM changes, never on every tick.
    if (!activeRange) raf = requestAnimationFrame(follow);
  }
  function clear() {
    if (!current) return;
    cancelAnimationFrame(raf);
    remove(current);
    current = undefined;
    activeRange = undefined;
    refresh();
  }
  function watch(signal: AbortSignal, candidate: (target: HTMLElement) => Candidate | null) {
    const visible = new Set<HTMLElement>();
    let pending = 0;
    refresh = () => {
      if (pending || signal.aborted) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        const clips: Clips = new Map();
        const selection = current && activeRange ? geometry(current, clips, activeRange) : undefined;
        const ready = new Map<Element, { boxes: Box[]; info: Candidate }>();
        for (const target of visible) {
          if (target === current || !target.isConnected) continue;
          const info = candidate(target);
          if (!info) continue;
          const boxes = geometry(target, clips, info.range).filter(box => exposed(target, box));
          if (boxes.length) ready.set(target, { boxes, info });
        }
        if (current && selection) paint(current, selection, activeRange);
        for (const target of frames.keys()) if (target !== current && !ready.has(target)) remove(target);
        for (const [target, { boxes, info }] of ready) paint(target, boxes, info.range, info.kind);
      });
    };
    const resize = new ResizeObserver(refresh);
    const observer = new IntersectionObserver(entries => {
      if (signal.aborted) return;
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        if (entry.isIntersecting) { visible.add(target); resize.observe(target); }
        else { visible.delete(target); resize.unobserve(target); }
      }
      refresh();
    });
    const track = (node: Node, add: boolean) => {
      if (!(node instanceof HTMLElement)) return;
      const update = (el: HTMLElement) => {
        if (add) observer.observe(el);
        else { observer.unobserve(el); visible.delete(el); resize.unobserve(el); }
      };
      if (node.matches(surfaceSelector)) update(node);
      node.querySelectorAll<HTMLElement>(surfaceSelector).forEach(update);
    };
    track(document.body, true);
    const mutations = new MutationObserver(records => {
      for (const change of records) {
        if (change.attributeName === "data-bot-surface") {
          const target = change.target as HTMLElement;
          if (target.matches(surfaceSelector)) observer.observe(target);
          else { observer.unobserve(target); visible.delete(target); resize.unobserve(target); }
        }
        change.removedNodes.forEach(node => track(node, false));
        change.addedNodes.forEach(node => track(node, true));
      }
      refresh();
    });
    const root = document.getElementById("root");
    if (root) mutations.observe(root, { subtree: true, childList: true, attributeFilter: ["data-bot-surface", "style", "class", "hidden", "data-paused"] });
    mutations.observe(document.documentElement, { attributeFilter: ["data-bot-drag-style"] });
    root?.addEventListener("transitionend", refresh, { signal });
    root?.addEventListener("animationend", refresh, { signal });
    window.addEventListener("scroll", refresh, { capture: true, signal });
    window.addEventListener("resize", refresh, { signal });
    spatial = createSpatialFx(signal, () => {
      const targets: Array<{ el: Element; nodes: HTMLElement[]; boxes: Box[] }> = [];
      for (const [el, nodes] of frames) {
        const boxes = frameBoxes.get(el);
        if (boxes?.length) targets.push({ el, nodes, boxes });
      }
      return { current, targets };
    });
    if (lastPoint) spatial.point(lastPoint);
    signal.addEventListener("abort", () => {
      mutations.disconnect(); observer.disconnect(); resize.disconnect();
      cancelAnimationFrame(pending);
      spatial = undefined;
      clear();
      for (const target of frames.keys()) remove(target);
    }, { once: true });
  }
  return {
    clear, watch, refresh: () => refresh(),
    point(p: Point | null) {
      lastPoint = p;
      spatial?.point(p);
    },
    show(target: Element, next: string, drop: boolean, range?: Range) {
      if (current !== target || mode !== next || activeRange !== range || drop) {
        if (current !== target) clear();
        cancelAnimationFrame(raf);
        current = target; activeRange = range; mode = next;
        follow();
      }
      if (drop) {
        const pulses = frames.get(target)?.map(node => {
          const pulse = node.cloneNode(false) as HTMLElement;
          delete pulse.dataset.botOver;
          pulse.dataset.botDropped = mode;
          document.body.append(pulse);
          return pulse;
        });
        window.setTimeout(() => pulses?.forEach(pulse => pulse.remove()), 560);
      }
    },
  };
}

export function flightEffects(preview: HTMLElement, start: Point) {
  const face = preview.firstElementChild as HTMLElement;
  const motion = playful();
  const ribbon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  ribbon.setAttribute("class", "bot-flight-path");
  ribbon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ribbon.namespaceURI, "path");
  ribbon.append(path);
  document.body.append(ribbon);
  let last = start, stamp = performance.now(), speed = 0, vertical = 0, settle = 0;
  return {
    outside(beyond: boolean) {
      if (preview.hidden === beyond) return;
      preview.hidden = beyond;
      ribbon.style.display = beyond ? "none" : "";
      if (beyond) path.removeAttribute("d");
    },
    move(point: Point, loop: Point[]) {
      const now = performance.now();
      const dt = Math.max(12, now - stamp);
      speed = Math.min(2, Math.max(-2, (point.x - last.x) / dt));
      vertical = Math.min(2, Math.max(-2, (point.y - last.y) / dt));
      stamp = now;
      last = point;
      if (motion) {
        face.style.rotate = speed * 10 + "deg";
        clearTimeout(settle);
        settle = window.setTimeout(() => { face.style.rotate = "0deg"; }, 85);
      }
      ribbon.classList.toggle("loop", loop.length > 0);
      if (loop.length) path.setAttribute("d", "M" + loop.map(p => p.x + " " + p.y).join(" L") + " Z");
      else path.removeAttribute("d");
    },
    finish(landed: boolean, thrown: boolean) {
      clearTimeout(settle);
      ribbon.remove();
      if (!motion || preview.hidden) { preview.remove(); return; }
      // A throw is visual only. Never activate something the ghost flies over.
      const fling = thrown && !landed && performance.now() - stamp < 100 && Math.hypot(speed, vertical) > 1.25;
      const dx = Math.max(24 - last.x, Math.min(innerWidth - 24 - last.x, speed * 110));
      const dy = Math.max(24 - last.y, Math.min(innerHeight - 24 - last.y, vertical * 110));
      const back = (start.x - last.x) + "px," + (start.y - last.y) + "px";
      const frames = landed ? [{ scale: "1" }, { scale: "1.18", offset: .32 }, { scale: ".5", opacity: 0 }] : [
        { transform: "none" },
        ...(fling ? [{ transform: "translate(" + dx + "px," + dy + "px) rotate(18deg)", offset: .32 }] : []),
        { transform: "translate(" + back + ") scale(.7)", opacity: .1 },
      ];
      preview.lastElementChild?.remove();
      const animation = preview.animate(frames, { duration: landed ? 190 : fling ? 440 : 245, easing: "ease-out", fill: "forwards" });
      animation.onfinish = animation.oncancel = () => preview.remove();
    },
  };
}
