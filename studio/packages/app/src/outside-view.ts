export type OutsidePick = boolean | { start: Point; hide: boolean };
export type OutsideDelivery = OutsideDrop | { screenshot: Uint8Array };
export interface OutsideDrop {
  token: string;
  kind: "web" | "file" | "image" | "video" | "window";
  title: string;
  url?: string;
  path?: string;
  detail?: string;
  preview?: string;
}
type Rect = { x:number; y:number; width:number; height:number };
type Point = { x:number; y:number };
// Keep the selection on the monitor where Alt was pressed, even if the cursor leaves it.
export function regionArea(start: Point, end: Point, display: Rect) {
  const x = (p:Point) => Math.max(0,Math.min(1,(p.x-display.x)/display.width));
  const y = (p:Point) => Math.max(0,Math.min(1,(p.y-display.y)/display.height));
  return [x(start),y(start),x(end),y(end)] as const;
}
// Only allocate a window for the outline and its size tag. Keep the tag on-screen.
export function regionOutline(start:Point, end:Point, display:Rect, pixels:{width:number;height:number}) {
  const area = regionArea(start,end,display);
  const box = regionClip(area,display), crop = regionClip(area,pixels);
  if (!box || !crop) return;
  const width = Math.min(display.width,Math.max(112,box.width+4));
  const height = Math.min(display.height,box.height+34);
  const x = Math.max(0,Math.min(display.width-width,box.x-2));
  const y = Math.max(0,Math.min(display.height-height,box.y-(box.y>=32 ? 32 : 2)));
  return {
    bounds:{x:display.x+x,y:display.y+y,width,height},
    box:{...box,x:box.x-x,y:box.y-y},
    label:{x:Math.min(width-112,box.x-x),y:box.y>=32 ? box.y-y-30 : Math.min(height-24,box.y-y+box.height+6),text:crop.width+" × "+crop.height},
  };
}
export function regionClip(value: unknown, image: {width:number;height:number}): Rect | undefined {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return;
  const [ax, ay, bx, by] = value;
  const x = Math.round(Math.min(ax, bx) * image.width), y = Math.round(Math.min(ay, by) * image.height);
  const width = Math.round(Math.max(ax, bx) * image.width) - x, height = Math.round(Math.max(ay, by) * image.height) - y;
  if (width < 2 || height < 2) return;
  return { x, y, width, height };
}
export type DragFace = { icon: string; name: string; style?: string };
export type ReviewDrag = { x: number; y: number; face?: DragFace; drop?: string };
export type ReviewMaterial = { kind: "file"; title: string; text: string; hint: string };

// Capture an external target at release, before UI Automation can delay a video frame.
// For an ambiguous overlap allow the native hit test one frame. Only external drops
// retain the preview. Disabled capture and test mode supply no capture function.
export async function releaseFrame(covered: boolean,
  drop: (identified: () => void) => Promise<ReviewMaterial | undefined> | undefined,
  capture?: () => Promise<string | undefined>): Promise<{ item?: ReviewMaterial; preview?: Promise<string | undefined> }> {
  let preview = covered ? capture?.() : undefined;
  const deadline = capture && !preview ? setTimeout(() => { preview = capture(); }, 16) : undefined;
  try {
    const pending = drop(() => clearTimeout(deadline));
    const item = pending && await pending;
    return item ? { item } : { preview: preview ?? capture?.() };
  } finally { clearTimeout(deadline); }
}

// Both Electron coordinates are DIP. Only the destination page's zoom applies to elementFromPoint.
export function reviewPoint(at: Point, bounds: Rect, zoom: number): Point | undefined {
  const x = at.x - bounds.x, y = at.y - bounds.y;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height || !(zoom > 0)) return;
  return { x: x / zoom, y: y / zoom };
}

// A review can supply text for the preview, never a target bot, action, path to read or attachment.
export function reviewMaterial(value: unknown): ReviewMaterial | undefined {
  if (!value || typeof value !== "object") return;
  const { kind, title, text, hint } = value as Partial<ReviewMaterial>;
  if (kind !== "file" || typeof title !== "string" || !title || title.length > 1200 ||
      typeof text !== "string" || !text || text.length > 18000 || typeof hint !== "string" || hint.length > 1200) return;
  return { kind, title, text, hint };
}
// Work in display-relative fractions: the display can have a negative origin and its
// captured pixels need not match either DIP dimensions or the requested thumbnail size.
export function outsideClip(at: Point, display: Rect, image: {width:number;height:number}) {
  const x = Math.round((at.x-display.x)*image.width/display.width);
  const y = Math.round((at.y-display.y)*image.height/display.height);
  const width = Math.min(image.width, Math.round(860*image.width/display.width));
  const height = Math.min(image.height, Math.round(520*image.height/display.height));
  return { x:Math.min(image.width-width,Math.max(0,Math.round(x-width/2))), y:Math.min(image.height-height,Math.max(0,Math.round(y-height/2))),width,height };
}
export function beside(at: Point, area:Rect, size:{width:number;height:number}) {
  const left = at.x+size.width+18 <= area.x+area.width ? at.x+14 : at.x-size.width-14;
  return {x:Math.round(Math.max(area.x,left)),y:Math.round(Math.max(area.y, Math.min(at.y-28,area.y+area.height-size.height)))};
}
