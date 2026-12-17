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
