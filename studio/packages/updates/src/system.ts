import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";


export function powershell(): string {
  const root = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const full = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return existsSync(full) ? full : "powershell.exe";
}

/** The exe paths of this user's running processes (UTF-8, so folders with Chinese names come through). */
export function runningExePaths(): Promise<string[]> {
  if (process.platform !== "win32") return Promise.resolve([]);
  // One line on stdin, not an encoded command (10-28: an antivirus took encoded PowerShell in AMO for a trojan).
  const script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Property ExecutablePath -ErrorAction SilentlyContinue | ForEach-Object { $_.ExecutablePath } | Where-Object { $_ } | Sort-Object -Unique\n";
  return new Promise((done) => {
    const child = spawn(powershell(), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.on("error", () => done([]));
    child.on("close", () => done(out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)));
    child.stdin.on("error", () => undefined);
    child.stdin.end(script);
  });
}

/** Which of these folders a running process was started from (case-insensitive prefix, as Windows paths are). */
export function foldersInUse(paths: readonly string[], folders: readonly string[]): boolean[] {
  const lower = paths.map((p) => p.toLowerCase());
  return folders.map((f) => {
    const prefix = (resolve(f) + sep).toLowerCase();
    return lower.some((p) => p.startsWith(prefix));
  });
}
