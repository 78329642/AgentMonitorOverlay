import { useEffect, useState } from "react";
import type { ProfileChoices, Session, SessionForkOptions, SessionForkRequest, SessionOptions } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { effortLabel, sessionModel } from "../lib/choices.js";
import { Modal } from "../lib/Modal.js";
import "./fork-dialog.css";

export function ForkDialog({ link, session, point, choices, continuous, onClose, onCreated }: {
  link: HostLink; session: Session; point: { turnItemId: string; answer: string }; choices: ProfileChoices | null;
  continuous: boolean; onClose(): void; onCreated(created: Session): void;
}) {
  const [limits, setLimits] = useState<SessionForkOptions>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [sibling, setSibling] = useState(false);
  const [worktree, setWorktree] = useState(false);
  const [branch, setBranch] = useState("");
  const [patch, setPatch] = useState<SessionOptions>({});
  useEffect(() => {
    let active = true;
    void call(link, "GET /api/sessions/:id/fork-options", { id: session.id }).then(result => {
      if (active) setLimits(result);
    }, err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [link, session.id]);

  const original = choices && sessionModel(choices, session.options);
  const model = choices && sessionModel(choices, { ...session.options, ...patch });
  const permission = patch.permission ?? session.options.permission ?? choices?.defaultPermission;
  const effort = patch.effort ?? session.options.effort ?? model?.defaultEffort;
  const fast = patch.fast ?? session.options.fast ?? false;
  const git = limits?.git;
  const risky = permission === "full-auto" && (patch.permission || (effort === "ultra" && session.options.effort !== "ultra"));

  async function submit() {
    if (!limits || busy) return;
    if (risky && !window.confirm("使用完整访问权限后，Codex 可以不经询问执行命令、联网和修改电脑上的文件。确定创建分支吗？")) return;
    const options: SessionOptions = { ...patch };
    if (limits.permissionLocked) delete options.permission;
    const request: SessionForkRequest = {
      turnItemId: point.turnItemId, placement: sibling && !limits.siblingLocked ? "sibling" : "child",
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(Object.keys(options).length ? { options } : {}),
      ...(worktree && git?.head ? { newWorktree: true, ...(branch ? { branch } : {}) } : {}),
    };
    setBusy(true);
    setError("");
    try { onCreated(await call(link, "POST /api/sessions/:id/fork", { id: session.id }, request)); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }
  return <Modal portal label="从回复创建分支" className="fork-dialog" busy={busy} onClose={onClose} onSubmit={e => { e.preventDefault(); void submit(); }}>
    <div className="modal-title">从回复创建分支</div>
    <div className="fork-point">保留到这条回复为止的上下文，不影响原会话。<div>{point.answer.slice(0, 140)}</div></div>
    <fieldset disabled={busy || !limits}>
      <label>会话标题<input className="field" autoFocus maxLength={100} value={title} placeholder="留空自动命名" onChange={e => setTitle(e.target.value)} /></label>
      <label>会话位置<select className="field" disabled={limits?.siblingLocked} value={sibling ? "sibling" : "child"} onChange={e => setSibling(e.target.value === "sibling")}>
        <option value="child">子会话</option><option value="sibling">平级会话</option>
      </select></label>
      {choices ? <>
        <label>型号<select className="field" value={model?.id ?? ""} onChange={e => {
          const next = choices.models.find(m => m.id === e.target.value);
          const options = { ...patch };
          delete options.model;
          delete options.effort;
          delete options.fast;
          if (next && next.id !== original?.id) {
            options.model = next.id;
            if (next.defaultEffort && next.efforts.includes(next.defaultEffort)) options.effort = next.defaultEffort;
            if (!next.fast && session.options.fast) options.fast = false;
          }
          setPatch(options);
        }}>
          {!model && <option value="">沿用原型号</option>}
          {original && !choices.models.some(m => m.id === original.id) && <option value={original.id}>{original.label}</option>}
          {choices.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select></label>
        {!!model?.efforts.length && <label>思考强度<select className="field" value={effort ?? ""} onChange={e => setPatch({ ...patch, effort: e.target.value })}>
          {(!effort || !model.efforts.includes(effort)) && <option disabled value={effort ?? ""}>沿用原设置</option>}
          {model.efforts.filter(level => level !== "persistent" || continuous || effort === level).map(level => <option key={level} value={level}>{effortLabel(level)}</option>)}
        </select></label>}
        <label>权限<select className="field" disabled={limits?.permissionLocked} value={permission} onChange={e => setPatch({ ...patch, permission: e.target.value })}>
          {choices.permissions.map(p => <option key={p.id} value={p.id} disabled={!!p.unavailable}>{p.label}</option>)}
        </select></label>
        {model?.fast && <label>Fast<input type="checkbox" checked={fast} onChange={e => setPatch({ ...patch, fast: e.target.checked })} /></label>}
      </> : <div className="settings-hint">尚未读取型号，默认沿用原会话设置。</div>}
      {git?.head && <>
        <label>新建工作树<input type="checkbox" checked={worktree} onChange={e => setWorktree(e.target.checked)} /></label>
        {worktree && <label>起始分支<select className="field" value={branch} onChange={e => setBranch(e.target.value)}>
          <option value="">当前提交（{git.head.slice(0, 7)}）</option>
          {git.branches.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>}
      </>}
    </fieldset>
    <div className="settings-hint">{!limits && !error ? "正在读取会话设置…" : worktree ? "新工作树只包含已提交的内容。" : "在原会话目录中继续，文件不会回退到回复时的版本。"}</div>
    {error && <div role="alert" className="error">{error}</div>}
    <div className="fork-actions">
      <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>取消</button>
      <button type="submit" className="btn-primary" disabled={busy || !limits}>{busy ? "正在创建…" : "创建分支"}</button>
    </div>
  </Modal>;
}
