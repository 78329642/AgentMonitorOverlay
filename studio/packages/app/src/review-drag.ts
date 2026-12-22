import { BrowserWindow, ipcMain, type Point } from "electron";
import { randomUUID } from "node:crypto";
import { reviewMaterial, reviewPoint, type DragFace, type ReviewMaterial } from "./outside-view.js";
import { windowHitTest } from "./review-hit.js";

// Pointer capture stays in the workbench. Route only to this Studio's review pages, never to
// the standalone Reviewer, a viewer, an embedded website or the floating avatar itself.
export function reviewDrag(main: BrowserWindow, testing: boolean,
  top: ReturnType<typeof windowHitTest> | null = testing || process.platform !== "win32" ? null : windowHitTest()) {
  if (top) main.once("closed", top.close);
  let hovered: BrowserWindow | undefined;
  let sent: Point | undefined;
  let generation = 0, sampledAt = 0;
  let checking = false, tracking = false, root: number | undefined;

  function targets() {
    const url = main.webContents.getURL().split("#", 1)[0] + "#review?workspace=";
    return BrowserWindow.getAllWindows()
      .filter(win => win !== main && win.isVisible() && !win.isMinimized() && win.webContents.getURL().startsWith(url))
      .map(win => ({ win, bounds: win.getContentBounds(), zoom: win.webContents.getZoomFactor(),
        handle: top ? win.getNativeWindowHandle().readUInt32LE(0) : undefined }));
  }
  let windows: ReturnType<typeof targets> = [];
  function hit(at: Point, candidates: typeof windows, handle?: number) {
    for (const {win, bounds, zoom, handle: id} of candidates) {
      if (handle !== undefined && handle !== id) continue;
      const point = reviewPoint(at, bounds, zoom);
      if (point && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) return { win, point };
    }
  }
  function clearHover() {
    if (hovered && !hovered.isDestroyed()) hovered.webContents.send("outside:review", null);
    hovered = undefined;
    sent = undefined;
  }
  function stopChecking() {
    generation++;
    checking = tracking = false;
    root = undefined;
    sampledAt = 0;
  }
  function leave() {
    stopChecking();
    clearHover();
  }

  // Resolve a fresh hit on release even if the pointer jumped between frames. Never fall through
  // to screenshot capture when a review closes, reloads or declines a drop.
  function drop(at: Point, identified?: () => void): Promise<ReviewMaterial | undefined> | undefined {
    stopChecking();
    const released = generation;
    const candidates = targets();
    const target = hit(at, candidates);
    const previous = windows.find(w => w.win === hovered);
    windows = [];
    if (!target) {
      clearHover();
      if (previous && reviewPoint(at, previous.bounds, previous.zoom)) {
        return Promise.reject(new Error("Git Review 窗口已移开或关闭，请重新拖入。"));
      }
      return;
    }
    if (!top) { identified?.(); return request(target); }
    // Hover is only a hint. Always make a separate query after hiding the ghost / picker.
    return top.read(at).then(handle => {
      identified?.();
      if (generation !== released || main.isDestroyed()) throw new Error("已取消拖动。");
      if (!handle) { clearHover(); throw new Error("无法确认落点窗口，请重新拖入。"); }
      const match = hit(at, candidates, handle);
      if (!match) {
        clearHover();
        if (candidates.some(w => w.handle === handle)) throw new Error("Git Review 窗口已移开或关闭，请重新拖入。");
        return;
      }
      return request(match);
    });
  }
  function request(target: { win: BrowserWindow; point: Point }): Promise<ReviewMaterial> {
    if (target.win !== hovered) clearHover();
    hovered = undefined;
    sent = undefined;
    const { win, point } = target;
    const ticket = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (item?: ReviewMaterial) => {
        clearTimeout(timeout);
        ipcMain.off("outside:review-result", receive);
        win.off("closed", closed);
        if (!item) { reject(new Error("未能读取 Git Review，请等文件加载完成后重试。")); return; }
        if (!testing && !main.isDestroyed()) { main.show(); main.focus(); }
        resolve(item);
      };
      const closed = () => finish();
      const receive = (event: Electron.IpcMainEvent, id: unknown, item: unknown) => {
        if (id === ticket && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame) finish(reviewMaterial(item));
      };
      const timeout = setTimeout(closed, 4000);
      win.once("closed", closed);
      ipcMain.on("outside:review-result", receive);
      try { win.webContents.send("outside:review", { ...point, drop: ticket }); }
      catch { finish(); }
    });
  }
  return {
    leave,
    start() { windows = targets(); },
    tracking: () => tracking,
    covered: (at: Point) => !!root && !hit(at, windows, root),
    move(at: Point, face: DragFace) {
      const candidate = hit(at, windows);
      if (!candidate) { if (hovered || tracking) leave(); return false; }
      if (top) {
        tracking = true;
        // No queue of stale positions. Probe periodically even for a stationary pointer so a
        // newly covered window stops receiving feedback. A later Esc invalidates the response.
        if (!checking && Date.now() - sampledAt >= 64) {
          const current = generation;
          checking = true;
          sampledAt = Date.now();
          void top.read(at).then(handle => {
            if (generation !== current) return;
            checking = false;
            root = handle;
          });
        }
      }
      const target = top ? (root ? hit(at, windows, root) : undefined) : candidate;
      const entering = hovered !== target?.win;
      if (entering) clearHover();
      if (!target) return false;
      if (!entering && sent?.x === at.x && sent.y === at.y) return true;
      hovered = target.win;
      sent = at;
      // The PNG crosses the bridge once per entry. Subsequent frames carry just two numbers.
      hovered.webContents.send("outside:review", entering ? { ...target.point, face } : target.point);
      return true;
    },
    clear() { leave(); windows = []; },
    drop,
  };
}
