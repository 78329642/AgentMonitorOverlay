import { BrowserWindow, ipcMain, screen, type Size } from "electron";
import { placeBotDesktop } from "./placement.js";
import { installOutside } from "./outside.js";

interface Options {
  url: string;
  preload: string;
  icon: string;
  testMode: boolean;
  mainWindow: BrowserWindow;
}

// One window per robot. Reopening it preserves any draft, including its in-memory picture previews.
export function installBotDesktop({ url, preload, icon, testMode, mainWindow }: Options) {
  const windows = new Map<string, BrowserWindow>();
  const expanded = new WeakMap<BrowserWindow, Size>();

  function resize(win: BrowserWindow, action: "fold" | "expand" | "left" | "right") {
    const b = win.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    const scale = win.webContents.getZoomFactor() || 1;
    const minWidth = Math.round(324 * scale), minHeight = Math.round(296 * scale);
    let { width, height } = b;
    if (action === "fold") {
      if (expanded.has(win)) return;
      expanded.set(win, { width, height });
      width = Math.round(248 * scale);
      height = Math.round(64 * scale);
      win.setMinimumSize(width, height);
      win.setResizable(false);
    } else if (action === "expand") {
      const original = expanded.get(win);
      if (!original) return;
      expanded.delete(win);
      win.setResizable(true);
      win.setMinimumSize(minWidth, minHeight);
      width = Math.max(minWidth, original.width);
      height = Math.max(minHeight, original.height);
    }
    const bounds = placeBotDesktop(b, { width, height }, area, action);
    win.setBounds(testMode ? { ...bounds, x: -32000, y: -32000 } : bounds);
  }

  ipcMain.handle("amo:open-bot-desktop", async (event, id: unknown) => {
    if (event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame || typeof id !== "string" || !/^[\w-]{1,80}$/u.test(id)) throw new Error("无法打开这个机器人。");
    await openAssistant(id);
  });
  installOutside(mainWindow,preload,testMode,openAssistant,win=>[...windows.values()].includes(win));
  async function openAssistant(id:string) {
    const existing = windows.get(id);
    if (existing && !existing.isDestroyed()) {
      resize(existing, "expand");
      if (!testMode) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
      }
      return existing;
    }
    const scale = mainWindow.webContents.getZoomFactor() || 1;
    const win = new BrowserWindow({
      width: Math.round(396 * scale), height: Math.round(458 * scale), minWidth: Math.round(324 * scale), minHeight: Math.round(296 * scale),
      title: "桌面助手", titleBarStyle: "hidden", alwaysOnTop: true, maximizable: false, fullscreenable: false,
      icon, show: false, paintWhenInitiallyHidden: true,
      ...(testMode ? { x: -32000, y: -32000, skipTaskbar: true, focusable: false } : {}),
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !testMode },
    });
    windows.set(id, win);
    win.on("closed", () => windows.delete(id));
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.once("ready-to-show", () => win.showInactive());
    try {
      await win.loadURL(url + "#bot-desktop?id=" + id);
      return win;
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }

  ipcMain.handle("amo:dock-bot-desktop", (event, action: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || ![...windows.values()].includes(win) || event.senderFrame !== win.webContents.mainFrame) return;
    if (action === "left" || action === "right" || action === "fold" || action === "expand") resize(win, action);
  });
  mainWindow.once("closed", () => {
    for (const win of windows.values()) if (!win.isDestroyed()) win.destroy();
    windows.clear();
  });
}
