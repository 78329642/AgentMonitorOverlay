import { useEffect, useState } from "react";
import type { MaintenanceCliStatus } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { IconTerminal } from "../chat/icons.js";

const running = (item: MaintenanceCliStatus) => item.state === "checking" || item.state === "updating";

function statusText(item: MaintenanceCliStatus): string {
  if (item.state === "updating") return "更新中…";
  if (item.state === "checking") return "检查中…";
  if (item.state === "error") return "操作失败";
  if (!item.path) return "未安装";
  if (item.state === "updated") return "已更新";
  if (item.updateAvailable) return "有新版本";
  if (item.currentVersion && item.latestVersion) return "已是最新";
  if (item.currentVersion) return "无法检查更新";
  return "版本未知";
}

/** Only this page checks CLI releases; the Host keeps an in-progress update when the page is closed. */
export function useCliUpdates(link: HostLink) {
  const [items, setItems] = useState<MaintenanceCliStatus[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = items?.some(running) ?? false;

  useEffect(() => {
    let alive = true;
    setItems(null);
    setError(null);
    call(link, "GET /api/maintenance/clis").then((result) => { if (alive) setItems(result.items); }, (err: unknown) => { if (alive) setError(String(err instanceof Error ? err.message : err)); });
    return () => { alive = false; };
  }, [link]);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await call(link, "GET /api/maintenance/clis");
        if (alive) { setItems(result.items); setError(null); }
      } catch (err) {
        if (alive) setError(`读取更新进度失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (alive) timer = setTimeout(() => void poll(), 1500);
      }
    };
    timer = setTimeout(() => void poll(), 1000);
    return () => { alive = false; clearTimeout(timer); };
  }, [link, active]);

  async function check() {
    setPending(true);
    setError(null);
    try { setItems((await call(link, "POST /api/maintenance/clis/check", {}, undefined)).items); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setPending(false); }
  }

  async function update(cli: MaintenanceCliStatus["cli"]) {
    setPending(true);
    setError(null);
    try {
      const result = await call(link, "POST /api/maintenance/clis/update", {}, { cli });
      setItems((previous) => previous?.map((item) => item.cli === cli ? result : item) ?? [result]);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setPending(false); }
  }

  return { items, error, pending, active, check, update };
}

export function CliUpdates({ cli }: { cli: ReturnType<typeof useCliUpdates> }) {
  const { items, error, pending, active, check, update } = cli;
  return (
    <section className="settings-section" aria-label="CLI 更新">
      <div className="settings-row">
        <strong>命令行工具</strong>
        <span className="spacer" />
        <button type="button" className="btn-ghost small" onClick={() => void check()} disabled={pending || active || !items && !error}>检查更新</button>
      </div>
      {!items && !error && <span className="settings-hint" role="status">正在检查 CLI 版本…</span>}
      {items && <div>
        <div className="maint-grid maint-legend" aria-hidden="true"><span>工具</span><span>本机版本</span><span>可用版本</span><span>状态与操作</span></div>
        {items.map((item) => <div className="maint-item" key={item.cli} data-testid={`cli-update-${item.cli}`}>
          <div className="maint-grid">
            <span className="maint-name" title={item.path ?? undefined}><IconTerminal />{item.name}</span>
            <code className="maint-current">{item.currentVersion ?? "—"}</code>
            <code className={`maint-available${item.updateAvailable ? " has-new" : ""}`}>{item.latestVersion ?? "—"}</code>
            <div className="maint-actions">
              <span className={`cli-update-state${item.updateAvailable ? " available" : ""}${item.state === "error" ? " failed" : ""}`} role="status">{statusText(item)}</span>
              <button type="button" className={item.updateAvailable && item.canUpdate ? "btn-primary small" : "btn-ghost small"} disabled={pending || active || !item.canUpdate || !item.updateAvailable} title={item.updateCommand ?? item.message ?? undefined} onClick={() => void update(item.cli)} data-testid={`cli-update-button-${item.cli}`}>
                {item.state === "updating" ? "更新中…" : "更新"}
              </button>
            </div>
          </div>
          {item.message && <span className={item.state === "error" ? "form-error cli-update-message" : "settings-hint cli-update-message"} role={item.state === "error" ? "alert" : undefined}>{item.message}</span>}
        </div>)}
      </div>}
      {error && <span className="form-error" role="alert">{error}</span>}
    </section>
  );
}
