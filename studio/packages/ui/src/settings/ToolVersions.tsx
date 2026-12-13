import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { PlatformAction, ReleaseCatalog, ReleaseJob, ReleasePreview, ReleaseRequest, VersionStatus } from "../../../app/src/version-view.js";
import { IconArrowUp, IconBranch, IconCheck, IconEnvironment, IconRotateCcw, IconX } from "../chat/icons.js";
import { readStored, writeStored } from "../lib/stored.js";
import { CliUpdates, type useCliUpdates } from "./CliUpdates.js";
import { copyVersionText, ReleaseHistory, ReleaseLog, ReleaseProgress } from "./ReleaseProgress.js";
import "./tool-versions.css";

const seenKey = (channel: string, id: string) => `amo.updates.seen.${channel}.${id}`;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const modeLabel = { source: "源码版", portable: "便携版", platform: "平台安装版" };
const standingLabel = { update: "有更新", latest: "已是最新", ahead: "高于通道版本", "not-installed": "未安装", "not-in-channel": "通道暂无版本", restart: "待重启", dev: "源码版" };

export function useToolVersions(settingsOpen: boolean) {
  const [status, setStatus] = useState<VersionStatus | null>(null);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState<Record<string, string>>({});
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const api = window.amo?.versions;
    if (!api) return;
    const request = ++sequence.current;
    try {
      const result = await api.status();
      if (request !== sequence.current) return;
      setStatus((prev) => JSON.stringify(prev) === JSON.stringify(result) ? prev : result);
      setError("");
    } catch (err) {
      if (request === sequence.current) setError(message(err));
    }
  }, []);
  const interval = status?.job?.state === "running" ? 1000 : settingsOpen ? 2500 : 30000;
  useEffect(() => {
    if (!window.amo?.versions) return;
    void refresh();
    const timer = window.setInterval(refresh, interval);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [interval, refresh]);

  const channel = `${status?.updates?.repository ?? status?.updates?.source ?? "team"}.${status?.updates?.channel ?? "stable"}`;
  const unseen = status?.pending.filter((tool) => {
    const key = seenKey(channel, tool.id);
    return (seen[key] ?? readStored(key)) !== tool.available;
  }) ?? [];
  function acknowledge() {
    const next = { ...seen };
    for (const tool of unseen) {
      const key = seenKey(channel, tool.id);
      writeStored(key, tool.available);
      next[key] = tool.available!;
    }
    setSeen(next);
  }
  return { status, error, refresh, unseen, acknowledge };
}

export type Versions = ReturnType<typeof useToolVersions>;
export const ToolVersionContext = createContext<Versions | null>(null);

export function VersionDot() {
  return <span className={useContext(ToolVersionContext)?.status?.pending.length ? "version-dot" : "settings-foot-dot"} aria-hidden="true" />;
}

export function UpdateNotice({ versions, open }: { versions: Versions; open(): void }) {
  const { unseen, acknowledge } = versions;
  const first = unseen[0];
  if (!first) return null;
  return <aside className="version-notice" role="status" data-testid="version-notice">
    <span className="version-symbol"><IconArrowUp /></span>
    <div>
      <strong>{unseen.length > 1 ? `${unseen.length} 个工具有更新` : `${first.name} 有新版本`}</strong>
      <div className="version-notice-detail">{unseen.length > 1 ? unseen.map((t) => t.name.replace(/^AMO /, "")).join("、") : `${first.installed ?? versions.status?.version} → ${first.available}`}</div>
      <button type="button" className="version-link" onClick={() => { acknowledge(); open(); }}>查看更新</button>
    </div>
    <button type="button" className="version-close" aria-label="关闭更新提示" onClick={acknowledge}><IconX /></button>
  </aside>;
}

export function ToolVersionsSection({ cli, active }: { cli: ReturnType<typeof useCliUpdates>; active: boolean }) {
  const versions = useContext(ToolVersionContext);
  const status = versions?.status;
  useEffect(() => { if (active && versions?.unseen.length) versions.acknowledge(); }, [active, versions]);
  return <>
    {versions?.error && <div className="form-error" role="alert">{versions.error}</div>}
    {status ? <VersionList status={status} cli={cli} />
      : <span className="settings-hint">{window.amo?.versions ? "正在读取工具版本…" : "请在新版 Studio 桌面窗口查看工具版本。"}</span>}
    <CliUpdates cli={cli} />
  </>;
}

function VersionList({ status, cli }: { status: VersionStatus; cli: ReturnType<typeof useCliUpdates> }) {
  const { updates, mode, pending, version, platformFound, bundled } = status;
  const [key, setKey] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const result = updates?.request?.key === key ? updates.request : undefined;
  const waiting = !!key && !result;
  const busy = starting || waiting || updates?.request?.state === "running";
  const online = platformFound && !status.differentRepo && updates?.state === "online";
  const rows = platformFound && !status.differentRepo ? updates?.tools ?? [] : [];
  const channel = updates?.channel === "test" ? "测试通道" : "稳定通道";
  const [confirm, setConfirm] = useState("");
  const count = pending.length + (cli.items?.filter((i) => i.updateAvailable && i.canUpdate).length ?? 0);
  const checking = busy || cli.active || cli.pending || !cli.items && !cli.error;
  const lastCheck = updates?.checkedAt ? new Date(updates.checkedAt).toLocaleString("zh-CN", { hour12: false }) : null;
  const hint = !platformFound ? "未找到 AMO 平台。请从 GitHub Releases 下载平台的 win.zip，解压后启动。"
    : status.differentRepo ? `当前平台使用 ${updates?.repository}，与 Studio 的仓库不同。请使用相同仓库发布的平台。`
    : !updates ? "还没有版本信息。点击「检查全部工具」即可在后台查询。"
    : updates.state === "signed-out" ? "请在 AMO 平台登录团队账号，登录后可查看可用版本。"
    : updates.state === "offline" ? `平台暂时连不上${updates.source === "github" ? " GitHub" : "团队服务器"}，以下为上次保存的版本信息。`
    : updates.source === "github" && online && !updates.tools.some((t) => t.available) ? "当前通道暂无 GitHub 发布版。"
    : !online ? "平台正在检查更新…" : null;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      setKey("");
      setError("平台暂未响应，请检查 AMO 平台是否为新版。");
    }, 45000);
    return () => clearTimeout(timer);
  }, [key, waiting]);
  async function update(install?: PlatformAction) {
    setConfirm("");
    setError("");
    setStarting(true);
    try { setKey(await window.amo!.versions!.update(install)); }
    catch (err) { setError(message(err)); }
    finally { setStarting(false); }
  }
  const studio = rows.find((row) => row.id === "studio");
  const unavailable = !online || !updates;
  const platformVersion = mode === "platform" ? studio?.installed ?? version : studio?.installed;
  const ownStudio = mode !== "platform" && !!platformVersion;
  const extraTools = rows.filter((row) => row.id !== "studio");
  return <>
    <div className="version-flex maint-check-summary">
      <div>
        <strong>{checking ? "正在检查或更新工具…" : count ? `${count} 项可更新` : unavailable || cli.error || cli.items?.some((i) => i.state === "error") ? "部分工具未能检查" : "暂无可用更新"}</strong>
        <div className="settings-hint">{modeLabel[mode]} · Studio {version}{lastCheck && `　平台上次检查 ${lastCheck}`}</div>
      </div>
      <span className="spacer" />
      <button type="button" className="btn-primary small" disabled={checking} onClick={() => {
        void cli.check();
        if (platformFound) void update();
      }}><IconRotateCcw />检查全部工具</button>
    </div>
    <section className="settings-section version-list" aria-label="当前版本">
      <div className="version-flex">
        <strong>AMO 工具</strong><span className="spacer" />
        {updates?.source === "github" && <span className="settings-hint">GitHub</span>}
        {updates?.source === "github" && updates.repository && !updates.channelLocked && !status.differentRepo && platformFound ?
          <label className="maint-channel">更新通道<select className="field" value={updates.channel} disabled={busy}
            onChange={(e) => void update({ channel: e.target.value === "test" ? "test" : "stable" })}>
            <option value="stable">稳定版</option><option value="test">测试版</option>
          </select></label> : updates && <span className="version-badge">{channel}</span>}
      </div>
      {hint && !busy && <span className="settings-hint">{hint}</span>}
      {(!platformFound || status.differentRepo) && <div><button type="button" className="version-link" onClick={() => void copyVersionText(status.platformPage, "平台下载地址")}>复制平台下载地址</button></div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      {(busy || result) && <span className={result?.state === "failed" ? "form-error" : "settings-hint"} role="status">{result?.message ?? (waiting ? "正在联系 AMO 平台…" : updates?.request?.message ?? "正在检查更新…")}</span>}
      <div>
        <div className="maint-grid maint-legend" aria-hidden="true"><span>工具</span><span>本机版本</span><span>可用版本</span><span>状态与操作</span></div>
        {(!studio || ownStudio) && <div className="maint-item maint-grid">
          <span className="maint-name"><IconEnvironment />AMO Studio</span>
          <code className="maint-current">{version}</code><code className="maint-available">—</code>
          <span className="maint-actions settings-hint">{modeLabel[mode]}</span>
        </div>}
        {[...(studio ? [studio] : []), ...extraTools].map((t) => {
          const restart = t.id === "studio" && mode === "platform" && t.installed && t.installed !== version;
          const canInstall = online && t.available && (t.standing === "update" || t.standing === "not-installed");
          const selection = [updates?.channel, t.id, t.available].join("/");
          const open = confirm === selection;
          const name = t.id === "studio" && ownStudio ? "AMO Studio（平台）" : t.name;
          return <div key={t.id} className="maint-item" data-testid={`version-${t.id}`}>
            <div className="maint-grid">
              <span className="maint-name"><IconEnvironment />{name}</span>
              <code className="maint-current">{t.installed ?? (t.id === "studio" ? version : "未安装")}</code>
              <code className={`maint-available${canInstall ? " has-new" : ""}`}>{t.available ?? "—"}</code>
              <div className="maint-actions">
                {canInstall ? <button type="button" className="btn-ghost small" disabled={busy} aria-expanded={open} onClick={() => setConfirm(open ? "" : selection)}>{open ? "取消" : t.installed ? "更新" : "安装"}</button> :
                  <span className="settings-hint">{!online ? "暂不可用" : restart ? "待重启" : standingLabel[t.standing]}</span>}
              </div>
            </div>
            {restart && <span className="settings-hint">请在会话空闲后手动重启 Studio。</span>}
            {t.notes && <details><summary>{t.available} 改动说明</summary><div className="version-notes">{t.notes}</div></details>}
            {canInstall && open && <div className="version-info version-flex">
              <span>{name} {t.installed ? `${t.installed} → ` : ""}{t.available}{t.id === "studio" && mode !== "platform" ? " · 平台独立安装，当前工作区保持不变。" : " · 下次启动生效。"}</span>
              <button type="button" className="btn-primary small" disabled={busy} onClick={() => void update({ id: t.id, version: t.available! })}>{t.installed ? "更新至" : "安装"} {t.available}</button>
            </div>}
          </div>;
        })}
        {bundled.map((t) => <div key={t.name} className="maint-grid maint-item">
          <span className="maint-name"><IconEnvironment />{t.name}</span>
          <code className="maint-current">{t.version}</code><code className="maint-available">—</code>
          <span className="maint-actions settings-hint">随 Studio 更新</span>
        </div>)}
      </div>
      {online && <span className="settings-hint">AMO 平台在后台安装，不会自动重启。</span>}
    </section>
  </>;
}

const actions = { zip: "确认生成 ZIP", test: "确认公开发布", promote: "确认转为正式版" };
export function Distribution({ status, refresh, active }: { status: VersionStatus; refresh(): Promise<void>; active: boolean }) {
  const api = window.amo!.versions!;
  const [catalog, setCatalog] = useState<ReleaseCatalog | null>(null);
  const [revision, setRevision] = useState(0);
  const [id, setId] = useState("studio");
  const [action, setAction] = useState<ReleaseRequest["action"]>("test");
  const [stamp, setStamp] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReleasePreview | null>(null);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => () => { if (preview) void api.cancel(preview.token).catch(() => undefined); }, [api, preview]);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<ReleaseJob[]>([]);
  const [editing, setEditing] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [failedCheck, setFailedCheck] = useState<ReleaseJob | null>(null);
  const { job } = status;
  const tool = catalog?.tools.find((t) => t.id === id);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void api.catalog().then((list) => { if (live) setCatalog(list); }, (err) => { if (live) setError(message(err)); });
    return () => { live = false; };
  }, [api, active, job?.state, revision]);
  useEffect(() => {
    if (!active || !api.history) return;
    let live = true;
    void api.history().then((items) => { if (live) { setHistory(items); setHistoryError(""); } }, (e) => { if (live) setHistoryError(message(e)); });
    return () => { live = false; };
  }, [api, active, job?.id, job?.state, revision]);
  const showingJob = !!job && (job.state === "running" || !editing);
  const running = busy || job?.state === "running";
  const blocked = action !== "zip" && (!catalog?.repository || (action === "test" && !catalog.branch));
  const published = job?.prerelease?.tool === id ? job.prerelease.version : "";
  const base = published || tool?.version || "";
  const version = stamp ?? (action === "promote" ? published : action === "zip" ? tool?.version ?? "" : base.replace(/\d+$/, (v) => String(Number(v) + 1)));
  function editJob() {
    setEditing(true);
    setError("");
    setFailedCheck(null);
    setRevision((n) => n + 1);
    if (job) {
      setId(job.tool);
      setAction(job.action);
      setStamp(job.state === "failed" ? job.version : null);
      if (job.state === "done") setNotes("");
    }
  }
  function preparePromotion(release: { tool: string; version: string }) {
    editJob();
    setId(release.tool);
    setAction("promote");
    setStamp(release.version);
    setError("");
    setNotes("");
  }
  async function prepare() {
    setError("");
    setBusy(true);
    setAgreed(false);
    setFailedCheck(null);
    const at = Date.now();
    try {
      const info = await api.prepare({ tool: id, action, version, ...(action === "test" ? { notes } : {}) });
      setPreview(info);
    } catch (err) {
      setError(message(err));
      const items = await api.history?.().catch(() => []);
      setFailedCheck(items?.find((item) => item.preflight && item.startedAt >= at && item.tool === id && item.version === version) ?? null);
    }
    finally { setRevision((n) => n + 1); setBusy(false); }
  }
  async function publish() {
    if (!preview || (!agreed && preview.action !== "zip") || running) return;
    setError("");
    setBusy(true);
    try {
      await api.start(preview.token);
      setEditing(false);
      await refresh();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); setPreview(null); }
  }
  return <>
    {catalog && <section className="settings-section maint-repo" aria-label="发布来源">
      <div className="version-flex">
        <IconBranch /><strong>GitHub origin · {(showingJob ? job?.repository : catalog.repository) ?? "未识别"}</strong>
        <span className="spacer" />
        {showingJob && !running && <button type="button" className="btn-ghost small" onClick={editJob}>{job?.state === "failed" ? "返回修改" : "新建发布"}</button>}
        {!showingJob && !preview && <button type="button" className="btn-ghost small" disabled={busy} onClick={() => { setError(""); setFailedCheck(null); setRevision((n) => n + 1); }}><IconRotateCcw />刷新分支状态</button>}
      </div>
      <div className="version-flex settings-hint">
        <code>{(showingJob ? job?.branch : catalog.branch) ?? "未检出分支"}</code>
        <code>{(showingJob ? job?.commit : catalog.commit)?.slice(0, 10)}</code>
        {preview && preview.action !== "zip" && <span className="maint-verified"><IconCheck />预检通过</span>}
      </div>
    </section>}
    {!showingJob && <section className="settings-section version-build" id="version-build" aria-label="打包与分发">
      <div className="version-flex"><strong>{preview ? (preview.action === "zip" ? "确认打包内容" : "确认发布内容") : "创建发布"}</strong>
        <span className="settings-hint version-step">{preview ? "2 / 2" : "1 / 2"}</span>
      </div>
      {preview ? <>
        <div className="version-info version-preview"><strong>{preview.title}</strong><div>{preview.detail}</div></div>
        {preview.action !== "zip" && <label className="version-agree">
          <input type="checkbox" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.target.checked)} />
          {preview.action === "test" ? "我已核对仓库、版本和说明，确认允许所有人下载。" : "我已验收此版本，确认分发给稳定通道用户。"}
        </label>}
        <div className="version-flex">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setPreview(null); setAgreed(false); }}>返回修改</button>
          <button type="button" className="btn-primary" disabled={running || (!agreed && preview.action !== "zip")} onClick={() => void publish()}>{actions[preview.action]}</button>
        </div>
      </> : catalog && tool ? <>
        <div role="group" aria-label="分发方式" className="release-methods">
          {(["test", "promote", "zip"] as const).map((key) => <button type="button" key={key} disabled={running || (key === "zip" && !tool.portable)}
            aria-pressed={action === key} onClick={() => { setAction(key); setStamp(null); setError(""); setFailedCheck(null); }}>
            {{ test: "发布测试版", promote: "转为正式版", zip: "本地 ZIP" }[key]}
          </button>)}
        </div>
        <div className="release-fields">
        <label>选择工具<select className="field" disabled={running} value={id} onChange={(e) => {
          const next = catalog.tools.find((t) => t.id === e.target.value)!;
          setId(next.id); setStamp(null); setNotes(""); setError("");
          if (!next.portable && action === "zip") setAction("test");
        }}>
          {catalog.tools.map((t) => <option key={t.id} value={t.id}>{t.name}　{t.version}</option>)}
        </select></label>
        <label>{action === "promote" ? "已发布版本" : "版本号"}<input className="field" placeholder={action === "promote" ? "填写已验收的测试版本号" : "填写版本号，如 1.2.3"} disabled={running} value={version} onChange={(e) => { setStamp(e.target.value.trim()); setError(""); }} /></label>
        </div>
        <span className="settings-hint">当前源码版本 {tool.version}</span>
        {action === "test" && <label>公开说明<textarea className="field" rows={3} maxLength={4000} value={notes} disabled={running} placeholder="可选，写给下载者看的改动说明" onChange={(e) => setNotes(e.target.value)} /></label>}
        <div className="version-info">
          {action === "zip" ? "打包当前工作区，包含未提交的源码改动。版本号只写入便携包，生成后可直接分享 ZIP。" :
            action === "test" ?
              `将核对分支提交 ${catalog.commit?.slice(0, 10) ?? ""}，测试通过后上传 ZIP 和校验清单。未提交的改动不会打包。任何人都能下载。请先登录 GitHub CLI。` :
              "将已验收的预发布版改为正式版。稳定通道使用同一份包，无需重新上传。"}
        </div>
        {blocked && <span className="form-error">{!catalog.repository ? "发布需要唯一的 GitHub origin，拉取和推送地址须指向同一仓库。" : "请先检出要发布的分支。"}</span>}
        {action === "test" && (catalog.ahead > 0 && !error || catalog.changes > 0) && <div className="version-warning" role="status">
          {catalog.changes > 0 && <div>{catalog.changes} 个文件有未提交的改动，这些改动不会进入发布包。</div>}
          {catalog.ahead > 0 && !error && <div>本地比 origin 的跟踪记录领先 {catalog.ahead} 个提交。请先推送，再核对 GitHub 上的实际提交。</div>}
        </div>}
        {error && <div role="alert" className="form-error">{error}</div>}
        {error && failedCheck && <ReleaseLog key={failedCheck.id} job={failedCheck} />}
        <div className="version-flex">
          <button type="button" className="btn-primary" disabled={running || blocked || !version} onClick={() => void prepare()}>{action === "zip" ? "核对便携包" : busy ? "正在核对 GitHub…" : "确认仓库与版本"}</button>
          {job && <button type="button" className="btn-ghost small" disabled={busy} onClick={() => setEditing(false)}>查看上次结果</button>}
        </div>
      </> : !error && <span className="settings-hint">正在读取工具清单…</span>}
      {error && (!catalog || !tool || preview) && <div role="alert" className="form-error">{error}</div>}
    </section>}
    {showingJob && job && <section className="settings-section version-result" aria-label="打包结果">
      {job.steps ? <ReleaseProgress key={job.id} job={job} /> : <><strong>{job.text}</strong>
        <span className="settings-hint">当前桌面外壳仅提供最近输出，完整日志需重新打开新版 Studio 后再发布。</span>
        <pre className="version-notes">{(job as { output?: string }).output}</pre></>}
      {job.releaseUrl && <div className="version-flex">
        <button type="button" className="btn-ghost small" onClick={() => void copyVersionText(job.releaseUrl!, "发布链接")}>复制发布链接</button>
        {job.prerelease && <button type="button" className="btn-primary small" onClick={() => preparePromotion(job.prerelease!)}>准备转为正式版</button>}
      </div>}
      {job.archive && <div className="version-flex">
        <code>{job.archive}</code>
        <button type="button" className="btn-ghost small" onClick={() => void copyVersionText(job.archive!, "ZIP 路径")}>复制路径</button>
      </div>}
    </section>}
    {historyError && <span className="form-error">{historyError}</span>}
    <ReleaseHistory jobs={history} />
  </>;
}
