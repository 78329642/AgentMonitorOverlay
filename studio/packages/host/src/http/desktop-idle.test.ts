import { existsSync, mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { DESKTOP_IDLE_MS, watchDesktopExit } from "./desktop-idle.js";

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) removeTempDir(root);
});

function fixture() {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), "amo-idle-"));
  roots.push(dir);
  const marker = join(dir, "desktop-exit.json");
  const arm = (desktopPid = 1234, runtimePid = process.pid) => writeFileSync(marker, JSON.stringify({ desktopPid, runtimePid }));
  const canStop = vi.fn(() => true);
  const stop = vi.fn();
  const dispose = watchDesktopExit(dir, canStop, stop);
  return { dir, marker, arm, canStop, stop, dispose };
}

it("×、意外退出或其他进程的退出记录不会启动空闲退出", () => {
  const { marker, arm, canStop, stop, dispose } = fixture();
  vi.advanceTimersByTime(2 * DESKTOP_IDLE_MS);
  writeFileSync(marker, "{");
  vi.advanceTimersByTime(2 * DESKTOP_IDLE_MS);
  arm(13, process.pid + 1);
  vi.advanceTimersByTime(2 * DESKTOP_IDLE_MS);
  expect(canStop).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  dispose();
});

it("有新工作或桌面重新打开时重新计时，只有连续空闲五分钟才退出一次", () => {
  const { dir, marker, arm, canStop, stop, dispose } = fixture();
  arm();
  vi.advanceTimersByTime(240000);
  canStop.mockReturnValue(false);
  vi.advanceTimersByTime(120000);
  canStop.mockReturnValue(true);
  vi.advanceTimersByTime(240000);
  const shell = join(dir, "shell.json");
  writeFileSync(shell, "{}");
  vi.advanceTimersByTime(120000);
  unlinkSync(shell);
  arm(2345);
  vi.advanceTimersByTime(300000);
  expect(stop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20000);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(existsSync(marker)).toBe(false);
  vi.advanceTimersByTime(600000);
  expect(stop).toHaveBeenCalledTimes(1);
  dispose();
});

it("最后检查时另一个窗口撤回退出请求，不会关闭已接回的后台", () => {
  const { marker, arm, canStop, stop, dispose } = fixture();
  arm();
  vi.advanceTimersByTime(300000);
  canStop.mockReturnValueOnce(true).mockImplementationOnce(() => { unlinkSync(marker); return true; });
  vi.advanceTimersByTime(600000);
  expect(stop).not.toHaveBeenCalled();
  dispose();
});
