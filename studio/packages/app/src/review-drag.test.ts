import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { reviewDrag } from "./review-drag.js";
import { outsideGhost } from "./outside-ghost.js";
import { releaseFrame, reviewMaterial, reviewPoint } from "./outside-view.js";

const { all } = vi.hoisted(() => ({ all: vi.fn() }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: new EventEmitter(), ipcMain: new EventEmitter(),
    BrowserWindow: { getAllWindows: all },
    screen: { getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  };
});
import { ipcMain } from "electron";

const bounds = { x: -1600, y: -200, width: 1200, height: 800 };
const point = { x: -1350, y: -75 };
const face = { icon: "", name: "小麦", style: "prism" };
const item = { kind: "file" as const, title: "文件差异", text: "+新行", hint: "检查文件" };
const url = "http://localhost:47900/";
function mockWindow(address: string, handle = 1) {
  const webContents = Object.assign(new EventEmitter(), {
    getURL: () => address, send: vi.fn(), mainFrame: {}, getZoomFactor: () => 1.25, setZoomFactor: vi.fn(),
  });
  const window = Object.assign(new EventEmitter(), {
    webContents, getContentBounds: () => bounds, isVisible: (): boolean => true, isMinimized: (): boolean => false,
    isDestroyed: () => false, show: vi.fn(), focus: vi.fn(),
    getNativeWindowHandle: () => { const buf = Buffer.alloc(8); buf.writeUInt32LE(handle); return buf; },
    setBounds: vi.fn(), setPosition: vi.fn(), hide: vi.fn(), destroy: vi.fn(), showInactive: vi.fn(),
  });
  return { window, webContents, win: window as unknown as BrowserWindow };
}
afterEach(() => { vi.useRealTimers(); });

it("converts a secondary monitor's DIP coordinates exactly once, excluding the right and bottom edges", () => {
  expect(reviewPoint(point, bounds, 1.25)).toEqual({ x: 200, y: 100 });
  expect(reviewPoint(bounds, bounds, .8)).toEqual({ x: 0, y: 0 });
  expect(reviewPoint({ ...point, x: -400 }, bounds, 1)).toBeUndefined();
  expect(reviewPoint({ ...point, y: 600 }, bounds, 1)).toBeUndefined();
  expect(reviewPoint(point, bounds, 0)).toBeUndefined();
});

it("only accepts bounded file text with no renderer-controlled action or attachment", () => {
  expect(reviewMaterial({ ...item, attachmentId: "hidden", onDrop: true, ids: ["bot"] })).toEqual(item);
  expect(reviewMaterial({ ...item, kind: "task" })).toBeUndefined();
  expect(reviewMaterial({ ...item, text: "x".repeat(18001) })).toBeUndefined();
});

it("preserves 94 release timing on covered windows, and skips capture when a Review is confirmed or 96 is disabled", async () => {
  vi.useFakeTimers();
  const capture = vi.fn(async () => "frame");
  let settle!: (result?: typeof item) => void;
  const held = () => new Promise<typeof item | undefined>(resolve => { settle = resolve; });
  const web = releaseFrame(true, held, capture);
  expect(capture).toHaveBeenCalledTimes(1);
  settle();
  await expect((await web).preview).resolves.toBe("frame");
  const review = releaseFrame(false, identified => { identified(); return held(); }, capture);
  vi.advanceTimersByTime(100);
  settle(item);
  expect(await review).toEqual({ item });
  expect(capture).toHaveBeenCalledTimes(1);
  const unknown = releaseFrame(false, held, capture);
  vi.advanceTimersByTime(16);
  expect(capture).toHaveBeenCalledTimes(2);
  settle(item);
  expect(await unknown).toEqual({ item });
  expect((await releaseFrame(true, () => undefined)).preview).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it("moves the avatar once, rechecks the final position and accepts only the correct window and ticket", async () => {
  const main = mockWindow(url), review = mockWindow(url + "#review?workspace=ws");
  const viewer = mockWindow(url + "#viewer?path=A"), foreign = mockWindow("http://localhost:47901/#review?workspace=ws");
  all.mockReturnValue([main.win, viewer.win, foreign.win, review.win]);
  const route = reviewDrag(main.win, false, null);
  route.start();
  expect(route.move(point, face)).toBe(true);
  route.move({ ...point, x: point.x + 5 }, face);
  expect(review.webContents.send.mock.calls).toEqual([
    ["outside:review", { x: 200, y: 100, face }],
    ["outside:review", { x: 204, y: 100 }],
  ]);
  expect(viewer.webContents.send).not.toHaveBeenCalled();
  expect(foreign.webContents.send).not.toHaveBeenCalled();
  const result = route.drop({ ...point, y: point.y + 25 });
  const release = review.webContents.send.mock.calls.at(-1)![1];
  expect(release).toMatchObject({ x: 200, y: 120, drop: expect.any(String) });
  const reply = (sender: typeof review.webContents, id: string) => ipcMain.emit("outside:review-result", { sender, senderFrame: sender.mainFrame }, id, item);
  reply(viewer.webContents, release.drop);
  reply(review.webContents, "stale");
  expect(main.window.focus).not.toHaveBeenCalled();
  reply(review.webContents, release.drop);
  await expect(result).resolves.toEqual(item);
  expect(main.window.focus).toHaveBeenCalledTimes(1);
  expect(ipcMain.listenerCount("outside:review-result")).toBe(0);
  main.window.emit("closed");
});

it("clears the hovered review on return and never switches a closed review drop to external capture", async () => {
  const main = mockWindow(url), review = mockWindow(url + "#review?workspace=ws");
  all.mockReturnValue([review.win]);
  const route = reviewDrag(main.win, true);
  route.start();
  route.move(point, face);
  expect(route.move({ x: 200, y: 100 }, face)).toBe(false);
  expect(review.webContents.send).toHaveBeenLastCalledWith("outside:review", null);
  route.move(point, face);
  all.mockReturnValue([]);
  await expect(route.drop(point)).rejects.toThrow("窗口已移开或关闭");
  route.clear();
  main.window.emit("closed");
});

it("a web or image window can cover the same Review at hover and release without activating it", async () => {
  vi.useFakeTimers();
  const main = mockWindow(url), review = mockWindow(url + "#review?workspace=one", 123);
  all.mockReturnValue([review.win]);
  const read = vi.fn().mockResolvedValueOnce(123).mockResolvedValue(999);
  const route = reviewDrag(main.win, true, { read, close: vi.fn() });
  route.start();
  expect(route.move(point, face)).toBe(false);
  await Promise.resolve();
  expect(route.move(point, face)).toBe(true);
  for (let i = 0; i < 10; i++) route.move(point, face);
  expect(read).toHaveBeenCalledTimes(1);
  // The external window came forward *after* the last hover. The drop must query again.
  await expect(route.drop(point)).resolves.toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(review.webContents.send).toHaveBeenLastCalledWith("outside:review", null);
  expect(ipcMain.listenerCount("outside:review-result")).toBe(0);
  route.start();
  route.move(point, face);
  await Promise.resolve();
  expect(route.move(point, face)).toBe(false);
  expect(review.webContents.send).toHaveBeenCalledTimes(2);
  route.clear();
  main.window.emit("closed");
});

it("chooses the topmost of overlapping Reviews by its actual unsigned HWND and excludes hidden or minimized windows", async () => {
  const main = mockWindow(url), back = mockWindow(url + "#review?workspace=one", 123);
  const front = mockWindow(url + "#review?workspace=two", 0xfedc1234);
  const read = vi.fn().mockResolvedValue(0xfedc1234);
  all.mockReturnValue([back.win, front.win]);
  const route = reviewDrag(main.win, true, { read, close: vi.fn() });
  route.start();
  route.move(point, face);
  await Promise.resolve();
  expect(route.move(point, face)).toBe(true);
  const pending = route.drop(point);
  await Promise.resolve();
  const drop = front.webContents.send.mock.calls.at(-1)![1].drop;
  expect(drop).toEqual(expect.any(String));
  ipcMain.emit("outside:review-result", { sender: front.webContents, senderFrame: front.webContents.mainFrame }, drop, item);
  await expect(pending).resolves.toEqual(item);
  expect(back.webContents.send).not.toHaveBeenCalled();
  back.window.isMinimized = () => true;
  front.window.isVisible = () => false;
  read.mockClear();
  route.start();
  expect(route.move(point, face)).toBe(false);
  expect(route.drop(point)).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  main.window.emit("closed");
});

it("does not resurrect a cancelled hover, and refuses to guess a Review on probe failure", async () => {
  const main = mockWindow(url), review = mockWindow(url + "#review?workspace=one", 123);
  all.mockReturnValue([review.win]);
  let resolve!: (handle: number) => void;
  const read = vi.fn().mockReturnValueOnce(new Promise<number>(done => { resolve = done; })).mockResolvedValue(undefined);
  const close = vi.fn();
  const route = reviewDrag(main.win, true, { read, close });
  route.start();
  route.move(point, face);
  route.clear();
  resolve(123);
  await Promise.resolve();
  expect(route.tracking()).toBe(false);
  route.start();
  expect(route.move(point, face)).toBe(false);
  await expect(route.drop(point)).rejects.toThrow("无法确认落点窗口");
  expect(review.webContents.send).not.toHaveBeenCalled();
  main.window.emit("closed");
  expect(close).toHaveBeenCalledOnce();
});

it("bounds the wait for a hung review and cleans up the response listener on timeout and close", async () => {
  vi.useFakeTimers();
  const main = mockWindow(url), review = mockWindow(url + "#review?workspace=ws");
  all.mockReturnValue([review.win]);
  const route = reviewDrag(main.win, true);
  const pending = route.drop(point);
  vi.advanceTimersByTime(4100);
  await expect(pending).rejects.toThrow("未能读取 Git Review");
  expect(ipcMain.listenerCount("outside:review-result")).toBe(0);
  const closing = route.drop(point);
  review.window.emit("closed");
  await expect(closing).rejects.toThrow("未能读取 Git Review");
  expect(ipcMain.listenerCount("outside:review-result")).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  main.window.emit("closed");
});

it("hides a late-loading ghost, reuses the native window on re-entry, and moves it without per-frame IPC", () => {
  vi.useFakeTimers();
  const overlay = mockWindow("data:text/html");
  const create = vi.fn(() => overlay.win);
  const ghost = outsideGhost(create, false);
  ghost.move({ x: 450, y: 300 }, face, 1.25);
  ghost.stop();
  overlay.webContents.emit("did-finish-load");
  expect(overlay.window.showInactive).not.toHaveBeenCalled();
  ghost.move({ x: 450, y: 300 }, face, 1.25);
  expect(create).toHaveBeenCalledTimes(1);
  expect(overlay.webContents.setZoomFactor).toHaveBeenCalledWith(1.25);
  const paints = overlay.webContents.send.mock.calls.length;
  for (let x = 451; x <= 500; x++) ghost.move({ x, y: 300 }, face, 1.25);
  expect(overlay.webContents.send).toHaveBeenCalledTimes(paints);
  expect(overlay.window.setPosition).toHaveBeenCalledTimes(50);
  ghost.stop();
  expect(overlay.window.hide).toHaveBeenCalled();
  vi.advanceTimersByTime(1500);
  expect(overlay.window.destroy).toHaveBeenCalledTimes(1);
});
