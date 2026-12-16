import { useContext, useEffect, useRef, useState } from "react";
import type { MaintenanceCli, MaintenanceInfo } from "@amo-studio/protocol";
import { call, HostApiError, type HostLink } from "../host/client.js";
import { useCliUpdates } from "./CliUpdates.js";
import { Distribution, ToolVersionContext, ToolVersionsSection } from "./ToolVersions.js";
import { finishedCount } from "./ReleaseProgress.js";
import { IconArrowUp, IconCheck, IconEnvironment, IconTerminal } from "../chat/icons.js";
import { SettingsPageActions } from "./PageActions.js";
import { SettingKpiCard, SettingKpiGrid } from "./SettingField.js";

// 设置 → 维护 (2026-10-20): whether this Studio runs from its git checkout, and a terminal in that repo running the
// person's own Claude Code, to work on Studio itself (2026-10-21: as they would open it themselves, no model of Studio's).
// 2026-10-28: or their own Codex: a row and a button for each.

const CLI_NAME: Record<MaintenanceCli, string> = { claude: "Claude Code", codex: "Codex" };
/** Shown in place of the path, and on the disabled button, when the CLI is not there. */
const MISSING: Record<MaintenanceCli, string> = {
  claude: "没有找到 Claude Code：PATH 上没有 claude，Studio 也没有自带的那份。先在终端里装好，能直接运行 claude 后重新打开这一页。",
  codex: "没有找到 Codex：PATH 上没有 codex。先在终端里装好（npm i -g @openai/codex），能直接运行 codex 后重新打开这一页。",
};

export function MaintenancePage({ link }: { link: HostLink }) {
  const versions = useContext(ToolVersionContext);
  const cli = useCliUpdates(link);
  const status = versions?.status;
  const job = status?.job;
  const [tab, setTab] = useState<"tools" | "release" | "environment">("tools");
  const [visited, setVisited] = useState(false);
  const tabs = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<MaintenanceInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const fail = (err: unknown) => setMessage({ text: err instanceof HostApiError ? err.message : String(err), error: true });

  useEffect(() => {
    call(link, "GET /api/maintenance").then(setInfo, fail);
  }, [link]);

  async function open(cli: MaintenanceCli) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await call(link, "POST /api/maintenance/terminal", {}, { cli });
      setMessage({ text: `已在 ${r.cwd} 打开 ${CLI_NAME[r.cli]}` });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const source = info?.source ?? null;
  const canPublish = status?.mode === "source";
  const available = (status?.pending.length ?? 0) + (cli.items?.filter((t) => t.updateAvailable && t.canUpdate).length ?? 0);
  const releaseStatus = !job ? "" : job.state === "failed" ? "失败" : job.state === "done" ? "完成" : job.steps ? `${finishedCount(job)}/${job.steps.length}` : "进行中";
  const pages = [
    { id: "tools", name: "工具检查", Icon: IconEnvironment, badge: available || "" },
    { id: "release", name: "版本发布", Icon: IconArrowUp, badge: releaseStatus },
    { id: "environment", name: "运行环境", Icon: IconTerminal, badge: "" },
  ] as const;
  function select(id: typeof tab) {
    setTab(id);
    if (id === "release") setVisited(true);
    const container = tabs.current?.closest(".settings-page-content");
    if (container) container.scrollTop = 0;
  }
  return (
    <>
      <SettingsPageActions>
        {status && <span className="version-badge" data-testid="maintenance-mode">{canPublish ? "源码版" : status.mode === "standalone" ? "独立版" : "便携版"}</span>}
      </SettingsPageActions>
      <SettingKpiGrid ariaLabel="维护概览" testId="maint-kpi-grid">
        <SettingKpiCard
          icon={<IconEnvironment />}
          tone="cyan-solid"
          selected={tab === "tools"}
          value={status?.version ? `v${status.version}` : "—"}
          unit={canPublish ? "源码版" : status?.mode === "standalone" ? "独立版" : status ? "便携版" : ""}
          label="AMO Studio 当前版本"
          onClick={() => select("tools")}
        />
        <SettingKpiCard
          icon={available > 0 ? <IconArrowUp /> : <IconCheck />}
          tone={available > 0 ? "amber" : "green"}
          value={available > 0 ? available : "最新"}
          unit={available > 0 ? "项可更新" : "全部就绪"}
          label="工具与 CLI 更新状态"
          onClick={() => select("tools")}
        />
      </SettingKpiGrid>
      <div className="maint-tabs" ref={tabs} role="tablist" aria-label="环境与维护" onKeyDown={(event) => {
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0 || !["ArrowLeft", "ArrowRight", "End", "Home"].includes(event.key)) return;
        event.preventDefault();
        const target = buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]!;
        target.focus();
        target.click();
      }}>
        {pages.filter((p) => p.id !== "release" || canPublish).map(({ id, name, Icon, badge }) =>
          <button type="button" role="tab" key={id} id={`maint-${id}`} aria-controls={`maint-panel-${id}`} aria-selected={tab === id} aria-label={name}
            tabIndex={tab === id ? 0 : -1} onClick={() => select(id)}>
            <Icon />{name}{badge !== "" && <span data-state={id === "release" ? job?.state : undefined} className="maint-count">{badge}</span>}
          </button>)}
      </div>
      <div role="tabpanel" id="maint-panel-tools" aria-labelledby="maint-tools" className="maint-pane" hidden={tab !== "tools"}>
        <ToolVersionsSection cli={cli} active={tab === "tools"} />
      </div>
      {canPublish && <div role="tabpanel" id="maint-panel-release" aria-labelledby="maint-release" className="maint-pane" hidden={tab !== "release"}>
        {visited && <Distribution status={status} refresh={versions!.refresh} active={tab === "release"} />}
      </div>}
      <div role="tabpanel" id="maint-panel-environment" aria-labelledby="maint-environment" className="maint-pane" hidden={tab !== "environment"}>
      {status && <section className="settings-section" aria-label="当前程序">
        <div className="version-flex version-current"><strong>AMO Studio</strong><code>{status.version}</code></div>
        <span className="settings-hint">{status.bundled.map((t) => `${t.name} ${t.version}`).join("　·　")}</span>
        {status.updates?.repository && <span className="settings-hint">更新仓库　{status.updates.repository}</span>}
      </section>}
      <section className="settings-section" aria-label="运行方式">
        <span className="settings-heading">运行方式</span>
        {!info ? (
          <span className="settings-hint">读取中…</span>
        ) : source ? (
          <>
            <div className="settings-row" data-testid="maintenance-runtime">
              <span className="settings-label">启动自</span>
              <span className="settings-tag">源码 · git 工程</span>
              <span className="settings-hint">用 start-studio.cmd 从工程源码构建运行，不是便携版。</span>
            </div>
            <div className="settings-row">
              <span className="settings-label">工程</span>
              <code className="settings-hint">{source.repoRoot}</code>
            </div>
            <div className="settings-row">
              <span className="settings-label">版本</span>
              <span className="settings-hint">
                {source.branch ?? "（分离的 HEAD）"}
                {source.commit ? ` · ${source.commit}` : ""}
                {source.changes ? ` · ${source.changes} 个文件有未提交的改动` : " · 没有未提交的改动"}
              </span>
            </div>
          </>
        ) : (
          <div className="settings-row" data-testid="maintenance-runtime">
            <span className="settings-label">启动自</span>
            <span className="settings-tag">{status?.mode === "standalone" ? "独立版" : "便携版"}</span>
            <span className="settings-hint">{info.studioRoot}</span>
          </div>
        )}
      </section>
      <section className="settings-section" aria-label="CLI 安装位置">
        <span className="settings-heading">CLI 安装位置</span>
        {cli.items?.map((item) => <div key={item.cli} className="settings-row">
          <span className="settings-label">{item.name}</span><code className="settings-hint release-path">{item.path ?? "未找到"}</code>
        </div>)}
        {!cli.items && <span className="settings-hint">{cli.error ?? "正在读取…"}</span>}
      </section>
      {source && (
        <section className="settings-section" aria-label="维护终端">
          <span className="settings-heading">维护终端</span>
          <span className="settings-hint">
            在工程目录开一个 PowerShell 窗口，运行你自己的 Claude Code 或 Codex，和你平时在终端里开的一样：用你自己的登录、记忆和设置（~/.claude、~/.codex），不带 Studio 的模型、端点和密钥。
          </span>
          {(["claude", "codex"] as const).map((cli) => {
            const exe = info ? info[cli] : null;
            return (
              <div className="maintenance-cli" key={cli}>
                <div className="settings-row">
                  <span className="settings-label">{CLI_NAME[cli]}</span>
                  <code className="settings-hint maintenance-path" data-testid={`maintenance-${cli}`} title={exe ?? undefined}>
                    {exe ?? "没有找到"}
                  </code>
                  <span className="spacer" />
                  {/* The two CLIs weigh the same (2026-11-23 设置整理): neither is the one to pick. */}
                  <button
                    type="button"
                    className="btn-ghost small"
                    onClick={() => void open(cli)}
                    disabled={busy || !exe}
                    title={exe ? `在工程目录打开 ${CLI_NAME[cli]}` : MISSING[cli]}
                    data-testid={`maintenance-open-${cli}`}
                  >
                    打开 {CLI_NAME[cli]}
                  </button>
                </div>
                {!exe && <span className="settings-hint" data-testid={`maintenance-${cli}-missing`}>{MISSING[cli]}</span>}
              </div>
            );
          })}
        </section>
      )}
      {message && (
        <span className={message.error ? "form-error" : "settings-hint"} role={message.error ? "alert" : "status"}>
          {message.text}
        </span>
      )}
      </div>
    </>
  );
}
