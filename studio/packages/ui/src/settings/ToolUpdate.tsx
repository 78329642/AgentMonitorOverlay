import { useCallback, useEffect, useRef, useState } from "react";
import type { ToolId, UpdateAction, UpdateProgress, UpdateView } from "../../../updates/src/updates.js";
import { formatBytes } from "../lib/bytes.js";
import { IconEnvironment, IconRotateCcw } from "../chat/icons.js";
import "./tool-versions.css";

const phases = { manifest: "读取版本清单", backup: "保留当前版本", package: "下载更新包", unpacking: "解压更新包", verifying: "校验安装文件", switching: "切换版本" };
const labels = { studio: "AMO Studio", notes: "AMO 便签", reviewer: "AMO Reviewer" };
const modeText = { source: "源码版", portable: "便携版", standalone: "独立版" };
type Status = { mode: keyof typeof modeText; version: string; updates: UpdateView | null };
type Invoke = (action: UpdateAction) => Promise<void>;

export function DownloadProgress({ progress: { phase, done, total } }: { progress: UpdateProgress }) {
  const files = phase === "verifying" || phase === "backup";
  const known = total > 0 && (files || phase === "package");
  const percent = known ? Math.min(100, Math.floor(done / total * 100)) : undefined;
  const amount = !known ? null : files ? `${done} / ${total} 个文件` : `${formatBytes(done)} / ${formatBytes(total)}`;
  return <div className="tool-progress" data-phase={phase}>
    <div className="version-flex"><span role="status">{phases[phase]}</span><span className="spacer" />
      {amount && <span className="tool-amount">{amount}</span>}{known && <strong>{percent}%</strong>}
    </div>
    <progress aria-label={phases[phase]} aria-valuetext={amount ?? undefined} max={known ? total : 1} value={known ? Math.min(done, total) : undefined} />
  </div>;
}

function compare(a: string, b: string) {
  const left = a.split(".").map(Number), right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return (left[i] ?? 0) - (right[i] ?? 0);
  return 0;
}

export function ToolUpdateCard({ status, invoke, bundled = [], onCheck }: {
  status: Status; invoke: Invoke; bundled?: { name: string; version: string }[]; onCheck?: () => void;
}) {
  const { version, mode, updates: u } = status;
  const [confirm, setConfirm] = useState<"install" | "rollback" | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setConfirm(null), [u?.available, u?.channel, u?.rollback]);
  const busy = waiting || !!u?.progress || u?.state === "checking";
  const check = async (action: UpdateAction) => {
    setWaiting(true);
    setConfirm(null);
    setError("");
    try { await invoke(action); }
    catch (err) { setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
    finally { setWaiting(false); }
  };
  const installed = u?.installed;
  const id: ToolId = u?.id ?? "studio";
  const name = labels[id];
  const update = u?.state === "online" && u.available && (!installed || compare(u.available, installed) > 0);
  const actionVersion = confirm === "rollback" ? u?.rollback : u?.available;
  return <section className="settings-section version-list" aria-label="当前版本">
    <div className="version-flex">
      <strong>{name}</strong><code>{version}</code><span className="version-badge">{modeText[mode]}</span>
      <span className="spacer" />
      {u && <label className="maint-channel">更新通道<select className="field" value={u.channel} disabled={busy}
        onChange={e => void check({ action: "channel", channel: e.currentTarget.value === "test" ? "test" : "stable" })}>
        <option value="stable">稳定版</option><option value="test">测试版</option>
      </select></label>}
      <button type="button" className="btn-ghost small" disabled={busy || !u} onClick={() => { onCheck?.(); void check({ action: "check" }); }}>
        <IconRotateCcw />{u?.state === "checking" ? "检查中…" : onCheck ? "检查全部工具" : "检查更新"}
      </button>
    </div>
    {!u ? <span className="form-error">当前程序没有可用的 GitHub 更新来源。</span> : <>
      <div className="version-flex settings-hint"><span>GitHub · {u.repository}</span><span className="spacer" />
        {!!u.checkedAt && <span>上次检查 {new Date(u.checkedAt).toLocaleTimeString("zh-CN", { hour12: false })}</span>}
      </div>
      {(error || u.error) && <div role="alert" className="form-error">{error || u.error}</div>}
      <div className="maint-grid maint-legend" aria-hidden="true"><span>工具</span><span>已安装</span><span>可用版本</span><span>状态与操作</span></div>
      <div className="maint-item" data-testid={`version-${id}`}>
        <div className="maint-grid">
          <span className="maint-name"><IconEnvironment />{mode === "standalone" ? name : "独立版"}</span>
          <code className="maint-current">{installed ?? "未安装"}</code><code className="maint-available">{u.available ?? "—"}</code>
          <div className="maint-actions">
            {u.progress ? <span className="settings-hint">正在更新</span> :
              u.restart && installed ? <button type="button" className="btn-primary small" disabled={busy} onClick={() => void check({ action: "restart", version: installed })}>重启并使用 {installed}</button> :
              update ? <button type="button" className="btn-primary small" disabled={busy} onClick={() => setConfirm("install")}>{installed ? "更新" : "安装独立版"}</button> :
              <span className="settings-hint">{u.state === "offline" ? "未连接" : u.state !== "online" ? "检查中" : !u.available ? "暂无发布" : installed && compare(installed, u.available) > 0 ? "高于通道版本" : "已是最新"}</span>}
            {mode !== "standalone" && installed && !u.progress && <button className="btn-ghost small" type="button" disabled={busy} onClick={() => void check({ action: "open", version: installed })}>打开独立版</button>}
          </div>
        </div>
        {u.progress && <DownloadProgress progress={u.progress} />}
        {!u.progress && u.restart && <span role="status" className="settings-hint">已安装 {installed}，当前仍在运行 {version}。{id === "studio" ? "会话空闲后可重启生效。" : "下次启动生效。"}</span>}
        {!u.progress && confirm && actionVersion && <div className="version-info version-flex">
          <span>{confirm === "rollback" ? "保留数据，切换到上一个版本。" : installed ? `${installed} → ${actionVersion}，安装后由你决定何时重启。` : "另行安装，不会覆盖当前程序。"}</span>
          <span className="spacer" />
          <button type="button" className="btn-ghost small" onClick={() => setConfirm(null)}>取消</button>
          <button type="button" className="btn-primary small" disabled={busy} onClick={() => void check({ action: confirm, version: actionVersion })}>{confirm === "rollback" ? "回退至" : installed ? "更新至" : "安装"} {actionVersion}</button>
        </div>}
        {!u.progress && <div className="version-flex tool-update-links">
          {u.notes && <details><summary>{u.available} 改动说明</summary><div className="version-notes">{u.notes}</div></details>}
          {u.rollback && <button type="button" className="version-link" disabled={busy} onClick={() => setConfirm("rollback")}>回退到 {u.rollback}</button>}
        </div>}
      </div>
    </>}
    {bundled.map(t => <div key={t.name} className="maint-grid maint-item">
      <span className="maint-name"><IconEnvironment />{t.name}</span>
      <code>{t.version}</code><code>—</code><span className="maint-actions settings-hint">随 Studio 更新</span>
    </div>)}
  </section>;
}

declare global {
  interface Window {
    amoTool?: { status(): Promise<Status | null>; update: Invoke; onChange(cb: () => void): () => void };
  }
}

export function IndependentToolUpdate() {
  const [status, setStatus] = useState<Status | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++sequence.current;
    const view = await window.amoTool?.status().catch(() => null);
    if (view && n === sequence.current) setStatus(view);
  }, []);
  useEffect(() => { void refresh(); return window.amoTool?.onChange(refresh); }, [refresh]);
  if (!status || !window.amoTool) return null;
  return <div className="maint-pane independent-tool"><ToolUpdateCard status={status} invoke={window.amoTool.update} /></div>;
}
