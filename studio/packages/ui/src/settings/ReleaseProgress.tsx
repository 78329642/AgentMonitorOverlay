import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReleaseJob, ReleaseStep } from "../../../app/src/version-view.js";
import { IconCheck, IconChevronDown, IconClock, IconCopy, IconTerminal, IconX } from "../chat/icons.js";
import { showToast } from "../lib/toast.js";

const duration = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
};
const descriptions: Record<string, string> = {
  verify: "正在核对当前仓库、分支和 GitHub 权限", install: "正在准备隔离目录并安装依赖和 Electron",
  types: "正在运行 TypeScript 类型检查", tests: "正在运行 Vitest，最多 6 个并行进程",
  package: "正在构建程序、生成 ZIP 和校验清单", upload: "正在复核权限并上传到 GitHub Releases",
  assets: "正在检查测试版和发布附件", promote: "正在将已验收的测试版转为正式版",
  build: "正在构建当前工作区", archive: "正在生成便携 ZIP", files: "正在校验输出文件",
};
const kinds = { test: "测试版", promote: "正式版", zip: "便携包" };
const states = { running: "进行中", failed: "失败", done: "已完成" };
const padTime = (at: number) => new Date(at).toLocaleString("zh-CN", { hour12: false });
export const finishedCount = (job: ReleaseJob) => job.steps.filter((s) => s.state === "done").length;
export const copyVersionText = async (text: string, what: string) => {
  try {
    if (!window.amo?.copyText) throw new Error("当前窗口不支持复制");
    await window.amo.copyText(text);
    showToast("已复制" + what);
  } catch (err) { showToast({ error: true, text: String(err) }); }
};

// Vitest prints its failures before the command's exit stack. Older logs have these same markers.
function logLocations(text: string) {
  const locations: { start: number; end: number; label: string }[] = [];
  const add = (start: number, label: string) => {
    if (start < 0 || locations.some((item) => item.start === start)) return;
    const end = text.indexOf("\n", start);
    locations.push({ start, end: end < 0 ? text.length : end, label });
  };
  add(text.search(/\bFAIL[ \t]+\S|\berror TS\d+:/), "定位错误");
  const report = /全部失败用例（(\d+)）/.exec(text);
  if (report) add(report.index, `失败用例（${report[1]}）`);
  const worker = text.indexOf("Worker exited unexpectedly");
  add(worker < 0 ? text.search(/Unhandled Errors? ⎯/) : worker, "进程异常");
  if (!locations.length) add(text.search(/npm error code |\bfatal: |\bgh: /), "定位错误");
  if (!locations.length) add(text.indexOf("发布停下了："), "定位错误");
  return locations;
}

/** Only request new bytes. TextDecoder keeps a partial UTF-8 character across IPC boundaries. */
function Transcript({ job }: { job: ReleaseJob }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const progress = useRef({ offset: 0, decoder: new TextDecoder() });
  const box = useRef<HTMLPreElement>(null);
  const line = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState(0);
  const complete = job.state === "failed" && progress.current.offset >= job.logBytes;
  const locations = useMemo(() => complete ? logLocations(text) : [], [complete, text]);
  const failure = locations[selected];
  const follow = useRef(true);
  const pendingLocation = useRef(false);
  const locate = () => {
    const el = box.current;
    if (!el?.clientHeight || !line.current) return;
    pendingLocation.current = false;
    follow.current = false;
    el.scrollTop += line.current.getBoundingClientRect().top - el.getBoundingClientRect().top - 5;
  };
  useEffect(() => {
    let disposed = false;
    const load = async () => {
      const cursor = progress.current;
      while (!disposed && cursor.offset < job.logBytes) {
        const { bytes, total } = await window.amo!.versions!.log(job.id, cursor.offset);
        if (disposed) return;
        if (!bytes.length) throw new Error("日志文件不完整，请检查本机文件。");
        cursor.offset += bytes.length;
        const chunk = cursor.decoder.decode(bytes, { stream: cursor.offset < total });
        setText((old) => old + chunk);
      }
    };
    void load().catch((err) => { if (!disposed) setError(String(err)); });
    return () => { disposed = true; };
  }, [job.id, job.logBytes, retry]);
  useLayoutEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // A hidden tab has no scroll range. Defer the initial jump until it is visible, then respect manual scrolling.
    const observer = new ResizeObserver(() => {
      if (pendingLocation.current) locate();
      else if (follow.current && el.clientHeight) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const jump = (end: boolean) => {
    follow.current = end;
    if (box.current) box.current.scrollTop = end ? box.current.scrollHeight : 0;
  };
  useLayoutEffect(() => {
    pendingLocation.current = !!failure;
    if (pendingLocation.current) locate();
  }, [failure?.start]);
  return <div className="release-log">
    <div className="version-flex">
      <button type="button" className="btn-ghost small" onClick={() => jump(false)}>到开头</button>
      <button type="button" className="btn-ghost small" onClick={() => jump(true)}>到末尾</button>
      {locations.map(({ label }, index) => <button type="button" key={label} className="btn-ghost small"
        onClick={() => index === selected ? locate() : setSelected(index)}>{label}</button>)}
      <span className="spacer" />
      <button type="button" className="btn-ghost small" disabled={!!error || !text || progress.current.offset < job.logBytes}
        onClick={() => void copyVersionText(text, "完整日志")}><IconCopy />复制完整日志</button>
      {job.logPath && <button type="button" className="btn-ghost small" title={job.logPath} onClick={() => void copyVersionText(job.logPath!, "日志路径")}>复制日志路径</button>}
    </div>
    {job.logError && <span className="form-error">{job.logError}</span>}
    {error && <div role="alert" className="form-error">{error} <button type="button" className="btn-ghost small" onClick={() => { setError(""); setRetry((n) => n + 1); }}>重新读取</button></div>}
    <pre ref={box} tabIndex={0} aria-label="完整发布日志" onScroll={(e) => {
      const el = e.currentTarget;
      if (el.clientHeight > 0) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
    }}>{failure ? <>{text.slice(0, failure.start)}<mark ref={line}>{text.slice(failure.start, failure.end)}</mark>{text.slice(failure.end)}</> : text || (error ? "" : "正在读取日志…")}</pre>
    {job.logPath && <code className="release-path">{job.logPath}</code>}
  </div>;
}

export function ReleaseLog({ job }: { job: ReleaseJob }) {
  const [open, setOpen] = useState(job.state !== "done");
  useEffect(() => { if (job.state === "failed") setOpen(true); }, [job.state]);
  return <div className="release-log-wrap">
    <div className="version-flex">
      <button type="button" className="btn-ghost small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <IconTerminal />{job.state === "failed" ? "失败日志" : "发布日志"}<IconChevronDown />
      </button>
      <span className="settings-hint">{job.state === "running" ? "离开设置后仍会继续" : padTime(job.startedAt)}</span>
    </div>
    {open && <Transcript key={job.id} job={job} />}
  </div>;
}

function StepMark({ step, index, now, stopped }: { step: ReleaseStep; index: number; now: number; stopped: boolean }) {
  const pending = stopped ? "未执行" : "等待中";
  const status = step.state === "pending" ? pending : states[step.state];
  return <li data-state={step.state} aria-label={`${step.label}，${status}`} aria-current={step.state === "running" ? "step" : undefined}>
    <span className="release-node" aria-hidden="true">{step.state === "done" ? <IconCheck /> : step.state === "failed" ? <IconX /> : step.state === "pending" ? index + 1 : null}</span>
    <span className="release-step-name">{step.label}</span>
    <span className="release-step-time">{step.startedAt ? duration((step.finishedAt ?? now) - step.startedAt) : pending}</span>
  </li>;
}

export function ReleaseProgress({ job }: { job: ReleaseJob }) {
  const [now, setNow] = useState(Date.now);
  const [collapsed, setCollapsed] = useState(false);
  const [vertical, setVertical] = useState(false);
  const running = job.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(() => { if (job.state === "failed") setCollapsed(false); }, [job.state]);
  const step = job.steps.find((s) => s.state === "running" || s.state === "failed");
  const elapsed = (job.finishedAt ?? now) - job.startedAt;
  const since = Math.max(0, Math.floor((now - job.lastOutputAt) / 1000));
  const count = finishedCount(job);
  return <div className="release-progress" data-state={job.state}>
    <div className="version-flex">
      <strong>{job.name} <code>{job.version}</code></strong><span className="version-badge">{kinds[job.action]}</span>
      <span className="spacer" />
      <span className="release-state" role="status" aria-atomic="true">{step ? step.label + " · " : ""}{states[job.state]}</span>
      <button className="btn-ghost small" type="button" aria-label={collapsed ? "展开发布进度" : "收起发布进度"} aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}><IconChevronDown /></button>
    </div>
    <div className="version-flex release-timing">
      <span>已完成 {count} / {job.steps.length}</span>
      {!collapsed && <button type="button" className="version-link release-direction" onClick={() => setVertical(!vertical)}>{vertical ? "横向流程" : "逐项清单"}</button>}
      <span className="spacer" /><IconClock />总用时 <time>{duration(elapsed)}</time>
    </div>
    {!collapsed && <>
      <ol className="release-steps" data-vertical={vertical} aria-label="发布步骤">
        {job.steps.map((s, i) => <StepMark key={s.id} step={s} index={i} now={now} stopped={job.state === "failed"} />)}
      </ol>
      <div className="release-description" role={job.state === "failed" ? "alert" : undefined}>
        {running && step ? <>{job.tool === "android" && step.id === "package" ? "正在构建并签名 APK、生成校验清单" : descriptions[step.id]}<span>{since ? `${since} 秒前有输出` : "刚刚有输出"}</span></> : job.text}
      </div>
      <ReleaseLog job={job} />
    </>}
  </div>;
}

type Promote = (release: NonNullable<ReleaseJob["prerelease"]>) => void;
function InstallCode({ url }: { url: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    void import("qrcode").then(q => q.default.toDataURL(url, { width: 240, margin: 4 }))
      .then(data => { if (live) setSrc(data); }, () => { if (live) setSrc(""); });
    return () => { live = false; };
  }, [url]);
  return <div className="version-info version-flex">
    {src && <img width="240" height="240" src={src} alt="Android 安装二维码" onLoad={e => e.currentTarget.scrollIntoView({ block: "nearest" })} />}
    <span>{src === undefined ? "正在生成二维码…" : src ? "用手机相机扫码下载 APK" : "二维码生成失败，请复制 APK 下载链接。"}</span>
  </div>;
}

export function ReleaseActions({ job, promote }: { job: ReleaseJob; promote?: Promote }) {
  const [open, setOpen] = useState(false);
  const { releaseUrl, apkUrl, prerelease } = job;
  if (!releaseUrl || job.state !== "done") return null;
  return <>
    <div className="version-flex">
      <button type="button" className="btn-ghost small" onClick={() => void copyVersionText(releaseUrl, "发布链接")}>复制发布链接</button>
      {apkUrl && <>
        <button type="button" className="btn-ghost small" onClick={() => void copyVersionText(apkUrl, "APK 下载链接")}>复制 APK 下载链接</button>
        <button type="button" className="btn-ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>安装二维码</button>
      </>}
      {prerelease && promote && <button type="button" className="btn-primary small" onClick={() => promote(prerelease)}>准备转为正式版</button>}
    </div>
    {open && apkUrl && <InstallCode url={apkUrl} />}
  </>;
}

export function ReleaseHistory({ jobs, promote }: { jobs: ReleaseJob[]; promote?: Promote }) {
  const [selected, setSelected] = useState("");
  if (!jobs.length) return null;
  return <details className="settings-section release-history">
    <summary>发布记录 · {jobs.length}</summary>
    {jobs.map((job) => <div key={job.id} className="maint-item">
      <button type="button" className="version-flex release-record" aria-expanded={selected === job.id} onClick={() => setSelected((id) => id === job.id ? "" : job.id)}>
        <span>{job.name} {job.version} · {job.preflight ? "预检" : kinds[job.action]}</span><span className="spacer" />
        <span className="settings-hint">{padTime(job.startedAt)}</span><span className={job.state === "failed" ? "form-error" : "settings-hint"}>{states[job.state]}</span>
        <IconChevronDown />
      </button>
      {selected === job.id && <>
        <div className="settings-hint release-path">{job.repository} · {job.branch} · {job.commit?.slice(0, 10)}</div>
        {job.state === "failed" && <span className="form-error">{job.text.includes("失败 · npx vitest run ") ? "自动化测试未通过，完整命令和退出码已保留在日志中。" : job.text}</span>}
        <ReleaseActions job={job} promote={promote} />
        <Transcript key={job.id} job={job} />
      </>}
    </div>)}
  </details>;
}
