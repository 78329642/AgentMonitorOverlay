// Read the rendered object at drop time. The same card can be mounted in several views.
export const surfaceNumbers = {
  reply: "04", text: "05", error: "06", file: "07", image: "08", commit: "09",
  task: "10", topic: "11", session: "12", canvas: "13", partner: "17", group: "21",
} as const;
export type BotMaterial = {
  kind: keyof typeof surfaceNumbers;
  title: string;
  text: string;
  hint: string;
  /** Read-only details requested once on release, never during hover or Shift collection. */
  loadText?: () => Promise<string>;
  key?: string;
  taskId?: string;
  /** Only task ids already listed by this particular topic surface (possibly filtered). */
  topicCards?: string[];
  attachmentId?: string;
  disabled?: boolean;
  reorder?: (id: string, after: boolean) => void;
  memberIds?: string[];
  onDrop?: (botId: string, event: PointerEvent) => void;
};
export type StationPage = "个人档案" | "概览" | "工作状态" | "团队工单" | "待办与任务" | "请求记录" | "自动化" | "成长" | "资料目录" | "职责与记忆" | "记忆与工具" | "资料收集" | "协作概览" | "协作交接" | "组队" | "设置" | "接收与接单";
export type StationTarget = { page: StationPage; jobKey?: string; access?: boolean };
export function openWorkAccess(id: string) {
  openBotAction({ ids: [id], number: "lab", items: [], station: { page: "设置", access: true } });
}
export function openStation(id: string, page: StationPage = "概览", jobKey?: string) {
  openBotAction({ ids: [id], number: "lab", items: [], station: { page, jobKey } });
}
export type BotAction = { station?: StationTarget; ids: string[]; items: BotMaterial[]; number: string; partnerIds?: string[] };
type Resolve = (hit: Element) => BotMaterial | null;
const surfaces = new WeakMap<Element, Resolve>();
export function botSurface(read: Resolve) {
  return { "data-bot-surface": "", ref: (element: Element | null) => {
    if (!element) return;
    surfaces.set(element, read);
    return () => { surfaces.delete(element); };
  } };
}
export function readSurface(element: Element, hit: Element) {
  return surfaces.get(element)?.(hit);
}
// The newest user gesture owns the preview, even when an earlier lookup finishes later.
let intent = 0;
export function beginBotIntent() {
  const ticket = ++intent;
  return () => ticket === intent;
}
export type ActiveBotAction = BotAction & { serial: number };
// A text selection or a whole reply can include the same signed link as an inline target.
export function withoutLinkSecrets(text: string) {
  return text.replace(/(?:https?|amo|amo-studio):\/\/[^\s<>()（）【】，。；！？、\x60\]"]+/gi, raw => {
    if (!/[?#@]/.test(raw)) return raw;
    try {
      const url = new URL(raw);
      return url.protocol + "//" + url.host + url.pathname;
    } catch { return "（链接已隐藏）"; }
  });
}

export function openBotAction(action: BotAction) {
  const serial = ++intent;
  const show = (items: BotMaterial[]) => {
    if (serial !== intent) return;
    const safe = items.map(item => item.kind === "reply" || item.kind === "text"
      ? { ...item, title: withoutLinkSecrets(item.title), text: withoutLinkSecrets(item.text) } : item);
    window.dispatchEvent(new CustomEvent<ActiveBotAction>("amo:bot-action", { detail: { ...action, items: safe, serial } }));
  };
  if (!action.items.some(item => item.loadText)) { show(action.items); return; }
  void Promise.all(action.items.map(async ({ loadText, ...item }) => {
    if (!loadText) return item;
    try { return { ...item, text: await loadText() }; }
    catch { return { ...item, text: item.text + "\n暂时无法读取清单，仅附上引用范围。" }; }
  })).then(show);
}
export function materialKey(item: BotMaterial) {
  return item.kind + ":" + (item.key || item.taskId || item.attachmentId || JSON.stringify([item.title, item.text]));
}
export const bagFull = "背包已满 · 最多 20 份";
export function collect(items: BotMaterial[], item: BotMaterial) {
  if (items.some(entry => materialKey(entry) === materialKey(item))) return "已有这份资料";
  if (items.length >= 20) return bagFull;
  items.push(item);
  return "已收集";
}
export type Point = { x: number; y: number };
export function insideLoop(points: Point[], point: Point) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!, b = points[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// Require deliberate reversals, ignoring pointer jitter and slow changes of direction.
export function shakeDetector() {
  let last = 0, x = 0, y = 0, direction = 0, changes = 0;
  return (point: Point, time: number) => {
    if (!last || time - last > 350 || Math.abs(point.y - y) > 62) {
      x = point.x; y = point.y; last = time; direction = changes = 0;
    }
    const delta = point.x - x;
    if (direction * delta > 0) x = point.x;
    else if (Math.abs(delta) >= 48) {
      if (direction) changes++;
      direction = Math.sign(delta);
      x = point.x; last = time;
    }
    return changes >= 3;
  };
}
