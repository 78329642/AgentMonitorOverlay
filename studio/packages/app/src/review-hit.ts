import { spawn } from "node:child_process";
import { win32 } from "node:path";
import { createInterface } from "node:readline";
import { screen, type Point } from "electron";

// WindowFromPhysicalPoint returns the child under the point, including in other processes.
// GA_ROOT deliberately stops at owned popups. A popup covering Review is a separate target.
// Use a fixed script and a single hidden process for a burst of drags. Its only input is a
// pair of physical screen coordinates, and its only output is the low 32 bits of the HWND.
const probe = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AmoHit {
    [StructLayout(LayoutKind.Sequential)]
    struct Point { public int X, Y; }
    [DllImport("user32.dll")] static extern IntPtr WindowFromPhysicalPoint(Point pt);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    public static uint Root(int x, int y) {
        var hit = WindowFromPhysicalPoint(new Point { X = x, Y = y });
        return unchecked((uint)GetAncestor(hit, 2).ToInt64());
    }
}
'@
while ($null -ne ($line = [Console]::ReadLine())) {
  $p = $line.Split(',')
  [Console]::WriteLine([AmoHit]::Root([int]$p[0], [int]$p[1]))
}
`;

type Worker = { close(): void; read(x: number, y: number): Promise<number | undefined> };

export function windowHitTest() {
  let worker: Worker | undefined;
  let retryAfter = 0;
  function open(): Worker {
    const exe = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(exe, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(probe, "utf16le").toString("base64")],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    const pending: Array<(hwnd?: number) => void> = [];
    let idle: NodeJS.Timeout | undefined;
    let timeout: NodeJS.Timeout | undefined;
    function stop(failed = false) {
      if (worker !== current) return;
      worker = undefined;
      if (failed) retryAfter = Date.now() + 10000;
      clearTimeout(timeout);
      clearTimeout(idle);
      lines.close();
      child.kill();
      for (const resolve of pending.splice(0)) resolve();
    }
    const fail = () => stop(true);
    child.once("error", fail);
    child.once("exit", fail);
    child.stdin.on("error", fail);
    lines.on("error", fail);
    lines.on("line", line => {
      const done = pending.shift();
      if (!done) return;
      const value = Number(line);
      done(Number.isInteger(value) && value > 0 && value <= 0xffffffff ? value : undefined);
      if (!pending.length) {
        clearTimeout(timeout);
        idle = setTimeout(() => stop(), 10000);
      }
    });
    const current = {
      close: () => stop(),
      read(x: number, y: number) {
        clearTimeout(idle);
        if (!pending.length) timeout = setTimeout(fail, 2200);
        return new Promise<number | undefined>(resolve => {
          pending.push(resolve);
          child.stdin.write(x + "," + y + "\r\n");
        });
      },
    };
    return current;
  }
  return {
    read(at: Point) {
      if (Date.now() < retryAfter) return Promise.resolve(undefined);
      const { x, y } = screen.dipToScreenPoint(at);
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return Promise.resolve(undefined);
      try { return (worker ??= open()).read(x, y); }
      catch { retryAfter = Date.now() + 10000; return Promise.resolve(undefined); }
    },
    close() { worker?.close(); },
  };
}
