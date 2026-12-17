import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export const DESKTOP_IDLE_MS = 5 * 60_000;

/** Only the user's explicit desktop exit arms this timer. A crash, ×, the tray
 * restart and the updater never ask for an unattended shutdown. */
export function watchDesktopExit(dir: string, canStop: () => boolean, stop: () => void, idleMs = DESKTOP_IDLE_MS) {
  const request = join(dir, "desktop-exit.json");
  const shell = join(dir, "shell.json");
  const restart = join(dir, "restart.lock");
  let since: number | undefined;
  let owner: number | undefined;
  const timer = setInterval(() => {
    try {
      if (!existsSync(request) || existsSync(shell) || existsSync(restart)) {
        since = undefined;
        return;
      }
      const { runtimePid, desktopPid } = JSON.parse(readFileSync(request, "utf8"));
      if (runtimePid !== process.pid || !Number.isSafeInteger(desktopPid) || desktopPid <= 0 || !canStop()) {
        since = undefined;
        return;
      }
      const now = performance.now();
      if (since === undefined || owner !== desktopPid) {
        since = now;
        owner = desktopPid;
      }
      if (now - since < idleMs) return;
      // The next shell removes this request before probing the Host. Only one
      // side can consume it. Do not yield between the final checks and admission.
      if (existsSync(shell) || existsSync(restart) || !canStop()) { since = undefined; return; }
      unlinkSync(request);
      stop();
    } catch {
      // Concurrent launch, partial write or unreadable state: keep the Runtime.
      since = undefined;
    }
  }, Math.min(10_000, Math.max(100, idleMs / 5)));
  timer.unref();
  return () => clearInterval(timer);
}
