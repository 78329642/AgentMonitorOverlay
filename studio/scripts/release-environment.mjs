import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function checkReleaseEnvironment() {
  const options = { windowsHide: true, timeout: 10000, stdio: ["ignore", "pipe", "pipe"] };
  for (const [name, command] of [["Git", "git"], ["tar", process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar"]]) {
    try { execFileSync(command, ["--version"], options); }
    catch (error) { throw new Error(`发布环境检查失败，无法通过子进程管道运行 ${name}（${error.code ?? error.status}）。请检查安装和执行权限。`); }
  }
  try { rmdirSync(mkdtempSync(join(tmpdir(), "amo-release-check-"))); }
  catch (error) { throw new Error(`发布临时目录不可用（${error.code}），请检查 TEMP 和 TMP。`); }
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", "process.send('ready',()=>process.disconnect())"], {
        ...options, stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      });
      let ready = false;
      child.once("message", message => { ready = message === "ready"; });
      child.once("error", reject);
      child.once("close", code => ready && code === 0 ? resolve() : reject(new Error("未收到回执")));
    });
  } catch (error) { throw new Error(`发布环境不支持 Node 子进程 IPC（${error.code ?? error.message}），请检查执行权限。`); }
}
