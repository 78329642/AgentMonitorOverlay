import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { screen } from "electron";

export type OutsideTarget = {
  kind: "web" | "file" | "video" | "image" | "window";
  title: string;
  url?: string;
  path?: string;
  detail?: string;
};

// No mouse or focus changes. In particular, do not use the selected item, clipboard or
// focused browser as a proxy for a drop. Explorer's shell display names may hide extensions.
const probe = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
$hit = [System.Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($x,$y))
$walk = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$item = $null
$view = $false
$window = $null
for ($i=0; $null -ne $hit -and $i -lt 48; $i++) {
  $info = $hit.Current
  $type = $info.ControlType.ProgrammaticName
  if ($info.ProcessId -eq 0 -or $info.ClassName -eq '#32769') { break }
  if ($type -eq 'ControlType.ListItem' -and !$item) { $item = $hit }
  if ($info.ClassName -in 'UIItemsView','SysListView32') { $view = $true }
  if ($info.NativeWindowHandle -and $type -in 'ControlType.Window','ControlType.Pane') { $window = $hit }
  $hit = $walk.GetParent($hit)
}
if (!$window) { return }
$root = $window.Current
$app = (Get-Process -Id $root.ProcessId).ProcessName
$out = @{ title = $root.Name; app = $app }

function Get-ShellFile {
  $name = $item.Current.Name
  if (!$name) { return }
  $shell = New-Object -ComObject Shell.Application
  if ($root.ClassName -in 'Progman','WorkerW') { $folder = $shell.Namespace(0) }
  elseif ($root.ClassName -eq 'CabinetWClass') {
    $wins = @($shell.Windows() | Where-Object { $_.HWND -eq $root.NativeWindowHandle })
    if ($wins.Count -ne 1) { return }
    $folder = $wins[0].Document.Folder
  } else { return }
  $files = $folder.Items()
  $matched = $null
  foreach ($f in $files) {
    if ($f.Name -ne $name) { continue }
    if ($matched -or !$f.IsFileSystem -or $f.IsFolder) { return }
    $matched = $f.Path
  }
  if ($matched -match '^[a-z]:\\' -and [IO.DriveInfo]::new($matched.Substring(0,3)).DriveType -in 'Fixed','Removable' -and [IO.File]::Exists($matched)) { return $matched }
}

function Get-BrowserAddress {
  # Only inspect the browser's own address control. Never enumerate page controls,
  # read an arbitrary text field, or return a search/URL currently being typed.
  $queue = [Collections.Queue]::new()
  $queue.Enqueue($window)
  for ($seen=0; $queue.Count -gt 0 -and $seen -lt 150; ) {
    $node = $queue.Dequeue()
    $child = $walk.GetFirstChild($node)
    while ($child -and $seen++ -lt 150) {
      $c = $child.Current
      $type = $c.ControlType.ProgrammaticName
      if ($type -eq 'ControlType.Edit' -and !$c.IsPassword -and !$c.HasKeyboardFocus -and !$c.IsOffscreen -and
          ($c.AutomationId -in 'addressEditBox','urlbar-input','omnibox' -or $c.ClassName -eq 'OmniboxViewViews' -or
           $c.Name -match '^(Address and search bar|Search or enter web address|地址栏和搜索栏|地址和搜索栏|搜索或输入 Web 地址)$')) {
        $pattern = $child.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        return $pattern.Current.Value
      }
      if ($type -in 'ControlType.ToolBar','ControlType.Pane','ControlType.Group','ControlType.Custom','ControlType.Window') { $queue.Enqueue($child) }
      $child = $walk.GetNextSibling($child)
    }
  }
}
try {
  if ($app -eq 'explorer' -and $item -and $view) { $out.path = Get-ShellFile }
  elseif ($app -in 'chrome','msedge','brave','vivaldi','firefox','opera') { $out.url = Get-BrowserAddress }
} catch { }
$out | ConvertTo-Json -Compress
`;

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 8192 || /[\s\\]/.test(value)) return;
  // Some address bars strip the scheme. Keep it unspecified rather than invent HTTPS.
  const hasScheme = /^https?:\/\//i.test(value);
  if (!hasScheme && !/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?::\d+)?(?:[/?#]|$)/u.test(value)) return;
  try {
    const url = new URL(hasScheme ? value : "https://" + value);
    if (url.username || url.password) return;
    return (hasScheme ? url.origin : url.host) + url.pathname;
  } catch { return; }
}

export function outsideResult(raw: unknown): OutsideTarget {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const app = typeof data.app === "string" ? data.app.toLowerCase() : "";
  const title = typeof data.title === "string" ? data.title.replace(/[?#].*$/s, "").replace(/https?:\/\/\S*@/gi, "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 220) : "";
  const fallback = title || "外部窗口";
  const path = data.path;
  if (app === "explorer" && typeof path === "string" && /^[a-z]:\\[^:*?"<>|\u0000-\u001f]+$/i.test(path) && win32.normalize(path) === path) {
    const ext = win32.extname(path).toLowerCase();
    const kind = /^\.(mp4|mov|webm|avi|mkv|flv|wmv|m4v|ts|mpeg|mpg)$/.test(ext) ? "video"
      : /^\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?|svg)$/.test(ext) ? "image" : "file";
    return { kind, title: win32.basename(path), path };
  }
  if (["chrome", "msedge", "brave", "vivaldi", "firefox", "opera"].includes(app)) {
    const url = cleanUrl(data.url);
    return url ? { kind: "web", title: fallback, url } : { kind: "web", title: fallback, detail: "未确认网页地址，可粘贴链接或使用截图。" };
  }
  if (/^(vlc|mpv|potplayermini(64)?|wmplayer|video\.ui|microsoft\.mediaplayer|mpc-hc(64)?)$/.test(app)) return { kind: "video", title: fallback };
  if (/^(snipaste|pixpin|photos|microsoft\.photos|mspaint|imageglass|irfanview|i_view(32|64))$/.test(app)) return { kind: "image", title: fallback };
  return { kind: "window", title: fallback };
}

export async function inspectOutside(point?: { x: number; y: number }): Promise<OutsideTarget> {
  if (process.platform === "win32") {
    try {
      const { x, y } = point ?? screen.dipToScreenPoint(screen.getCursorScreenPoint());
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return outsideResult(null);
      const encoded = Buffer.from("$x=" + x + ";$y=" + y + ";" + probe, "utf16le").toString("base64");
      const exe = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const { stdout } = await promisify(execFile)(exe, ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded],
        { windowsHide: true, timeout: 2200, maxBuffer: 65536 });
      return outsideResult(JSON.parse(stdout));
    } catch { /* UIA can refuse elevated windows or a closed target. Never guess a file. */ }
  }
  return outsideResult(null);
}
