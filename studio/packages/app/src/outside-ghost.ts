import { screen, type BrowserWindow, type Point, type Rectangle } from "electron";
import type { DragFace } from "./outside-view.js";

// Keep the click-through window warm across quick trips over the workbench edge. Its renderer
// only paints on entry. Moving the native window does not send a stream of renderer messages.
export function outsideGhost(create: (bounds: Rectangle) => BrowserWindow, testing: boolean) {
  let win: BrowserWindow | undefined;
  let release: NodeJS.Timeout | undefined;
  let active: DragFace | undefined, painted: DragFace | undefined;
  let ready = false, above = false, zoom = 1;
  let bounds: Rectangle | undefined;
  function destroy() {
    clearTimeout(release);
    if (win && !win.isDestroyed()) win.destroy();
    win = undefined;
    active = painted = undefined;
    bounds = undefined;
    ready = false;
  }
  function hide() {
    if (!active) return;
    active = undefined;
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  }
  function paint() {
    if (!active || !ready || !win || win.isDestroyed()) return;
    if (painted !== active) {
      win.webContents.setZoomFactor(zoom);
      win.webContents.send("outside:paint", active.icon, false, null, active.name);
      painted = active;
    }
    if (!testing && !win.isVisible()) win.showInactive();
  }
  return {
    hide, destroy,
    stop() {
      hide();
      clearTimeout(release);
      if (win) release = setTimeout(destroy, 1200);
    },
    move(at: Point, face: DragFace, scale: number) {
      const entering = active !== face;
      if (entering) {
        clearTimeout(release);
        active = face;
        zoom = scale;
      }
      if (!bounds || at.x < bounds.x || at.y < bounds.y || at.x >= bounds.x + bounds.width || at.y >= bounds.y + bounds.height) {
        bounds = screen.getDisplayNearestPoint(at).bounds;
      }
      const flip = at.y > bounds.y + bounds.height - 94 * zoom;
      const x = Math.round(at.x - 150 * zoom), y = Math.round(at.y - (flip ? 92 : 36) * zoom);
      const width = Math.round(300 * zoom), height = Math.round(128 * zoom);
      if (!win || win.isDestroyed()) {
        ready = false;
        painted = undefined;
        win = create({ x, y, width, height });
        const created = win;
        win.webContents.once("did-finish-load", () => {
          if (created !== win || created.isDestroyed()) return;
          ready = true;
          created.webContents.send("outside:flip", above);
          paint();
        });
      } else {
        if (!testing) {
          if (entering) win.setBounds({ x, y, width, height });
          else win.setPosition(x, y);
        }
        if (ready && flip !== above) win.webContents.send("outside:flip", flip);
        if (entering) paint();
      }
      above = flip;
    },
  };
}
