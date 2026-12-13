import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReleaseCatalog, ReleasePreview, ReleaseRequest, VersionStatus } from "../../../app/src/version-view.js";
import { IconArrowUp, IconX } from "../chat/icons.js";
import { readStored, writeStored } from "../lib/stored.js";
import { showToast } from "../lib/toast.js";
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
  const interval = status?.job?.state === "running" ? 1500 : settingsOpen ? 5000 : 30000;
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

type Versions = ReturnType<typeof useToolVersions>;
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

export function ToolVersionsSection() {
  const versions = useContext(ToolVersionContext);
  const [release, setRelease] = useState(false);
  const status = versions?.status;
  useEffect(() => {
    if (versions?.unseen.length) versions.acknowledge();
  }, [versions]);
  if (!window.amo?.versions) return <p className="settings-hint">请在新版 Studio 桌面窗口查看工具版本。</p>;
  if (versions?.error) return <div className="form-error" role="alert">{versions.error}</div>;
  if (!status) return <p className="settings-hint">正在读取工具版本…</p>;
  return <>
    <VersionList status={status} release={release} toggle={() => setRelease((v) => !v)} />
    {status.mode === "source" && release && <Distribution status={status} refresh={versions.refresh} />}
  </>;
}

function VersionList({ status, release, toggle }: { status: VersionStatus; release: boolean; toggle(): void }) {
  const { updates, mode, pending, version, platformFound, bundled, job } = status;
  const [key, setKey] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const result = updates?.request?.key === key ? updates.request : undefined;
  const waiting = !!key && !result;
  const busy = starting || waiting || updates?.request?.state === "running";
  const online = platformFound && !status.differentRepo && updates?.state === "online";
  const rows = platformFound && !status.differentRepo ? updates?.tools ?? [] : [];
  const channel = updates?.channel === "test" ? "测试通道" : "稳定通道";
  const lastCheck = updates?.checkedAt ? new Date(updates.checkedAt).toLocaleString("zh-CN", { hour12: false }) : null;
  const hint = !platformFound ? "未找到 AMO 平台。请从 GitHub Releases 下载平台的 win.zip，解压后启动。"
    : status.differentRepo ? `当前平台使用 ${updates?.repository}，与 Studio 的仓库不同。请使用相同仓库发布的平台。`
    : !updates ? "还没有版本信息。点击「检查工具更新」即可在后台查询。"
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
  async function update(install?: { id: string; version: string }) {
    setError("");
    setStarting(true);
    try { setKey(await window.amo!.versions!.update(install)); }
    catch (err) { setError(message(err)); }
    finally { setStarting(false); }
  }
  return <section className="settings-section version-list" aria-label="当前版本">
    <div className="version-flex version-current">
      <div className="version-flex"><strong>AMO Studio</strong><code>{version}</code><span className="version-badge">{modeLabel[mode]}</span></div>
      <div className="version-flex version-controls">
        {platformFound && <button type="button" className="btn-ghost small" disabled={busy} onClick={() => void update()}>检查工具更新</button>}
        {mode === "source" && <button type="button" className={release ? "btn-ghost small" : "btn-primary small"} aria-expanded={release} aria-controls="version-build" onClick={toggle}>
          {release ? "收起发布" : job?.state === "running" ? "查看发布进度" : "一键发布"}
        </button>}
      </div>
    </div>
    {!!bundled.length && <div className="settings-hint">随附工具　{bundled.map((t) => `${t.name} ${t.version}`).join("　·　")}</div>}
    {platformFound && updates && <div className="version-flex">
      <span className="version-badge">{updates.source === "github" && "GitHub · "}{channel}</span>
      {lastCheck && <span className="settings-hint">上次检查　{lastCheck}</span>}
      {!!pending.length && <span className="version-highlight">{pending.length} 项可更新</span>}
    </div>}
    {hint && !busy && <span className="settings-hint">{hint}</span>}
    {(!platformFound || status.differentRepo) && <div><button type="button" className="version-link" onClick={() => void window.amo!.copyText!(status.platformPage).then(() => showToast("已复制平台下载地址"), (err) => setError(message(err)))}>复制平台下载地址</button></div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {(busy || result) && <span className={result?.state === "failed" ? "form-error" : "settings-hint"} role="status">{result?.message ?? (waiting ? "正在联系 AMO 平台…" : updates?.request?.message ?? "正在检查更新…")}</span>}
    {!release && rows.map((t) => {
      const pendingHere = pending.some((p) => p.id === t.id);
      const restart = t.id === "studio" && mode === "platform" && t.installed && t.installed !== version;
      return <div key={t.id} className="version-item" data-testid={`version-${t.id}`}>
        <div className="version-flex">
          <div className="version-tool">
            <strong>{t.name}</strong>
            <div className="settings-hint">{t.installed ? `已安装 ${t.installed}` : "平台未安装"}{t.available && t.available !== t.installed && `　·　通道版本 ${t.available}`}</div>
          </div>
          {online && <span className={pendingHere ? "version-highlight" : "settings-hint"}>{pendingHere ? "有新版本" : restart ? "待重启" : standingLabel[t.standing]}</span>}
          {online && t.available && (t.standing === "update" || t.standing === "not-installed") && <button type="button" className={pendingHere ? "btn-primary small" : "btn-ghost small"} disabled={busy} onClick={() => void update({ id: t.id, version: t.available! })}>{t.installed ? "更新至" : "安装"} {t.available}</button>}
        </div>
        {restart && <span className="settings-hint">请在会话空闲后手动重启 Studio。</span>}
        {t.notes && <details><summary>{t.available} 改动说明</summary><div className="version-notes">{t.notes}</div></details>}
      </div>;
    })}
    {!release && online && rows.length > 0 && <div className="settings-hint">AMO 平台在后台安装，不会自动重启。{mode !== "platform" && `平台安装的 Studio 与当前${modeLabel[mode]}分开存放。`}</div>}
  </section>;
}

const actions = { zip: "确认生成 ZIP", test: "确认公开发布", promote: "确认转为正式版" };
function Distribution({ status, refresh }: { status: VersionStatus; refresh(): Promise<void> }) {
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
  const { job } = status;
  const tool = catalog?.tools.find((t) => t.id === id);
  useEffect(() => {
    let live = true;
    void api.catalog().then((list) => { if (live) setCatalog(list); }, (err) => { if (live) setError(message(err)); });
    return () => { live = false; };
  }, [api, job?.state, revision]);
  const running = busy || job?.state === "running";
  const blocked = action !== "zip" && (!catalog?.repository || (action === "test" && !catalog.branch));
  const published = job?.prerelease?.tool === id ? job.prerelease.version : "";
  const base = published || tool?.version || "";
  const version = stamp ?? (action === "promote" ? published : action === "zip" ? tool?.version ?? "" : base.replace(/\d+$/, (v) => String(Number(v) + 1)));
  function preparePromotion(release: { tool: string; version: string }) {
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
    try {
      const info = await api.prepare({ tool: id, action, version, ...(action === "test" ? { notes } : {}) });
      setPreview(info);
    } catch (err) { setError(message(err)); }
    finally { setRevision((n) => n + 1); setBusy(false); }
  }
  async function publish() {
    if (!preview || (!agreed && preview.action !== "zip") || running) return;
    setError("");
    setBusy(true);
    try {
      await api.start(preview.token);
      await refresh();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); setPreview(null); }
  }
  return <>
    <section className="settings-section version-build" id="version-build" aria-label="打包与分发">
      <div className="version-flex"><strong>{preview ? (preview.action === "zip" ? "确认打包内容" : "确认发布内容") : "打包与分发"}</strong>
        {catalog && <span className="version-badge">{catalog.branch ?? "未检出分支"}</span>}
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
        <label>选择工具<select className="field" disabled={running} value={id} onChange={(e) => {
          const next = catalog.tools.find((t) => t.id === e.target.value)!;
          setId(next.id); setStamp(null); setNotes(""); setError("");
          if (!next.portable && action === "zip") setAction("test");
        }}>
          {catalog.tools.map((t) => <option key={t.id} value={t.id}>{t.name}　{t.version}</option>)}
        </select></label>
        <label>分发方式<select className="field" disabled={running} value={action} onChange={(e) => { setAction(e.target.value as ReleaseRequest["action"]); setStamp(null); setError(""); }}>
          <option value="test">GitHub Releases · 测试版</option>
          <option value="promote">GitHub Releases · 转为正式版</option>
          {tool.portable && <option value="zip">本地 ZIP</option>}
        </select></label>
        <label>{action === "promote" ? "已发布版本" : "版本号"}<input className="field" placeholder={action === "promote" ? "填写已验收的测试版本号" : "填写版本号，如 1.2.3"} disabled={running} value={version} onChange={(e) => { setStamp(e.target.value.trim()); setError(""); }} /></label>
        {action === "test" && <label>公开说明<textarea className="field" rows={3} maxLength={4000} value={notes} disabled={running} placeholder="可选，写给下载者看的改动说明" onChange={(e) => setNotes(e.target.value)} /></label>}
        <div className="version-info">
          {action === "zip" ? "打包当前工作区，包含未提交的源码改动。版本号只写入便携包，生成后可直接分享 ZIP。" :
            <><strong>GitHub origin · {catalog.repository ?? "未识别"}</strong><br />{action === "test" ?
              `将核对分支提交 ${catalog.commit?.slice(0, 10) ?? ""}，测试通过后上传 ZIP 和校验清单。未提交的改动不会打包。任何人都能下载。请先登录 GitHub CLI。` :
              "将已验收的预发布版改为正式版。稳定通道使用同一份包，无需重新上传。"}</>}
        </div>
        {blocked && <span className="form-error">{!catalog.repository ? "发布需要唯一的 GitHub origin，拉取和推送地址须指向同一仓库。" : "请先检出要发布的分支。"}</span>}
        {action === "test" && (catalog.ahead > 0 && !error || catalog.changes > 0) && <div className="version-warning" role="status">
          {catalog.changes > 0 && <div>{catalog.changes} 个文件有未提交的改动，这些改动不会进入发布包。</div>}
          {catalog.ahead > 0 && !error && <div>本地比 origin 的跟踪记录领先 {catalog.ahead} 个提交。请先推送，再核对 GitHub 上的实际提交。</div>}
        </div>}
        {error && <div role="alert" className="form-error">{error}</div>}
        <div className="version-flex">
          <button type="button" className="btn-primary" disabled={running || blocked || !version} onClick={() => void prepare()}>{action === "zip" ? "核对便携包" : busy ? "正在核对 GitHub…" : "确认仓库与版本"}</button>
          {action === "test" && <button type="button" className="btn-ghost small" disabled={running} onClick={() => { setError(""); setRevision((n) => n + 1); }}>刷新分支状态</button>}
        </div>
      </> : !error && <span className="settings-hint">正在读取工具清单…</span>}
      {error && (!catalog || !tool || preview) && <div role="alert" className="form-error">{error}</div>}
    </section>
    {job && <section className="settings-section version-result" aria-label="打包结果">
      <strong className={job.state === "failed" ? "form-error" : ""} role="status">{job.text}</strong>
      {job.releaseUrl && <div className="version-flex">
        <button type="button" className="btn-ghost small" onClick={() => void window.amo!.copyText!(job.releaseUrl!).then(() => showToast("已复制发布链接"), (err) => setError(message(err)))}>复制发布链接</button>
        {job.prerelease && !preview && action !== "promote" && <button type="button" className="btn-ghost small" onClick={() => preparePromotion(job.prerelease!)}>准备转为正式版</button>}
      </div>}
      {job.archive && <>
        <code>{job.archive}</code>
        <div className="version-flex">
          <button type="button" className="btn-ghost small" onClick={() => void window.amo!.copyText!(job.archive!).then(() => showToast("已复制 ZIP 路径"), (err) => setError(message(err)))}>复制路径</button>
        </div>
      </>}
      {job.output && <details open={job.state === "failed"}><summary>最近输出</summary><pre className="version-notes">{job.output}</pre></details>}
    </section>}
  </>;
}
