import { useEffect, useState } from "react";
import type { BotAutoIntake, GorillaRobotStatus, IntakeCenter, IntakeCenterView, Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../../host/client.js";
import { SettingSwitch } from "../../settings/SettingField.js";
import { teamBoardMessage } from "../../teamtasks/SharedTeamBoard.js";
import "./intake.css";

const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
const emptyRule: BotAutoIntake = { enabled: false, projectIds: [], requesters: [], keywords: [] };

function Words({ label, value, placeholder, onChange }: { label: string; value: string[]; placeholder: string; onChange(words: string[]): void }) {
  return <label className="intake-field">{label}
    <input className="field" aria-label={label} placeholder={placeholder} defaultValue={value.join("，")}
      onChange={(event) => onChange([...new Set(event.target.value.split(/[,，、;；\n]+/u).map((item) => item.trim()).filter(Boolean))])} />
  </label>;
}

function Projects({ board, selected, required, onChange }: {
  board?: GorillaRobotStatus; selected: string[]; required?: boolean; onChange(ids: string[]): void;
}) {
  const projects = board?.projects ?? [];
  const missing = selected.filter((id) => !projects.some((project) => project.id === id));
  return <fieldset className="intake-options">
    <legend>猩球项目 <small>{required ? "至少选一个，仅限以下项目" : "都不选表示全部项目"}</small></legend>
    {projects.map(({ id, name }) => <label key={id}>
      <input type="checkbox" checked={selected.includes(id)} onChange={() => onChange(toggle(selected, id))} />{name}
    </label>)}
    {missing.map((id) => <label key={id}>
      <input type="checkbox" checked disabled={!board?.robot || !!board.error} onChange={() => onChange(toggle(selected, id))} />{id}（不可见）
    </label>)}
    {!projects.length && !missing.length && <small>{!board ? "正在读取项目…" : board.robot ? "没有可用项目" : "连接团队看板后可选项目"}</small>}
  </fieldset>;
}

function Branches({ link, workspaceId, rule, update }: {
  link: HostLink; workspaceId: string; rule: BotAutoIntake; update(fields: Partial<BotAutoIntake>): void;
}) {
  const [branches, setBranches] = useState<string[] | null>();
  useEffect(() => {
    let live = true;
    void call(link, "GET /api/workspaces/:id/git-options", { id: workspaceId }).then(({ git }) => {
      if (live) setBranches(git?.branches.filter((name) => !name.startsWith("amo/review/")) ?? null);
    }, () => { if (live) setBranches(null); });
    return () => { live = false; };
  }, [link, workspaceId]);
  return <>
    <label className="intake-field">起始分支
      <select className="field" aria-label="起始分支" value={rule.startBranch ?? ""} disabled={!branches}
        onChange={(event) => update({ startBranch: event.currentTarget.value || undefined })}>
        <option value="">跟随项目当前分支（HEAD）</option>
        {rule.startBranch && !branches?.includes(rule.startBranch) && <option disabled value={rule.startBranch}>{rule.startBranch}{branches ? "（已不存在）" : ""}</option>}
        {branches?.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
      </select>
      {branches === null && <small className="form-error">无法读取本地分支，请检查默认项目。</small>}
    </label>
    <label className="intake-row">
      <span>允许工单说明指定分支<small>说明中单独一行「起始分支：release/1.0」优先。分支无效、重复或不存在时不接单。</small></span>
      <SettingSwitch ariaLabel="允许工单说明指定分支" checked={!!rule.allowCardBranch} onChange={(allowCardBranch) => update({ allowCardBranch })} />
    </label>
  </>;
}

export function IntakeSettings({ link, active, smart, board, teamTasksEnabled, initialBotId, workspaces }: {
  link: HostLink; active: boolean; smart: boolean; board?: GorillaRobotStatus; teamTasksEnabled?: boolean; initialBotId?: string; workspaces: readonly Workspace[];
}) {
  const [view, setView] = useState<IntakeCenterView>();
  const [draft, setDraft] = useState<IntakeCenter>();
  const [selected, select] = useState(initialBotId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const dirty = !!draft;
  useEffect(() => {
    if (!active || busy) return;
    let live = true;
    async function refresh() {
      try {
        const next = await call(link, "GET /api/team-board/intake-center");
        if (live) setView((old) => dirty && old ? { ...old, lastCheck: next.lastCheck } : next);
      } catch (cause) { if (live) setError(teamBoardMessage(cause)); }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { live = false; window.clearInterval(timer); };
  }, [link, active, busy, dirty, reload]);
  const reset = () => { setError(""); setDraft(undefined); setReload((n) => n + 1); };
  if (!active && !dirty) return null;
  if (!view) return error ? <div role="alert">{error} <button type="button" className="btn-ghost small" onClick={reset}>重试</button></div> : <small>正在读取接单设置…</small>;
  const { bots, revision, lastCheck } = view;
  const settings = draft ?? view.settings;
  const { rules, dispatch } = settings;
  const edit = (changes: Partial<IntakeCenter>) => { setDraft({ ...settings, ...changes }); setError(""); };
  const save = async (changes: IntakeCenter, pause = false) => {
    setBusy(true);
    try {
      const next = await call(link, "PUT /api/team-board/intake-center", {}, { revision, settings: changes });
      setView(next);
      setDraft(pause && draft ? { ...draft, enabled: false } : undefined);
      setError("");
    } catch (cause) { setError(teamBoardMessage(cause)); }
    finally { setBusy(false); }
  };
  const updateDispatch = (changes: Partial<IntakeCenter["dispatch"]>) => edit({ dispatch: { ...dispatch, ...changes } });
  const ruleOf = (id: string) => rules.find((entry) => entry.botId === id)?.conditions ?? emptyRule;
  const current = bots.find(({ id }) => id === selected) ?? bots.find(({ id }) => ruleOf(id).enabled) ?? bots.find((bot) => !bot.blocked) ?? bots[0];
  const workspace = (id: string | null) => workspaces.find((entry) => entry.id === id)?.name ?? "未设默认项目";
  const rule = current ? ruleOf(current.id) : emptyRule;
  const update = (fields: Partial<BotAutoIntake>) => {
    if (current) edit({ rules: [...rules.filter(({ botId }) => botId !== current.id), { botId: current.id, conditions: { ...rule, ...fields } }] });
  };
  const dispatchers = bots.filter(({ canDispatch }) => canDispatch);
  const count = bots.filter(({ id, blocked }) => !blocked && ruleOf(id).enabled).length;
  const noDispatcher = dispatch.enabled && (!dispatchers.some((bot) => bot.id === dispatch.dispatcherBotId) ||
    !bots.some((bot) => !bot.blocked && dispatch.candidateBotIds.includes(bot.id)));
  const event = lastCheck?.eventAt ? ` · ${new Date(lastCheck.eventAt).toLocaleTimeString()} ${lastCheck.message}` : "";
  const status = !teamTasksEnabled ? "请先在「看板与连接」开启团队任务"
    : !board?.robot ? board?.error || "请在「看板与连接」连接猩球机器人"
    : settings.enabled && !view.settings.enabled ? "保存后开始检查待办单"
    : !view.settings.enabled ? "已暂停，手动接单和已接工单不受影响"
    : !count && !dispatch.enabled ? "没有可用的分配规则"
    : noDispatcher && !count ? "智能分配不可用"
    : lastCheck ? `最近检查 ${new Date(lastCheck.checkedAt).toLocaleTimeString()}${event}` : "等待首次检查";
  return <div className="intake-center" aria-label="自动接单设置" role="region">
    <label className="intake-row intake-header">
      <span><strong>自动接单</strong><small>只接派给「{board?.robot?.name ?? "猩球机器人"}」的待办单。关闭立即暂停，开启需保存。</small></span>
      <SettingSwitch ariaLabel="自动接单" checked={settings.enabled} disabled={busy} onChange={(enabled) => {
        if (!enabled && view.settings.enabled) void save({ ...view.settings, enabled: false }, true);
        else edit({ enabled });
      }} />
    </label>
    <div className="settings-hint intake-status" role="status">{status}</div>
    {view.warning && <p className="intake-warning" role="alert">{view.warning}</p>}
    {noDispatcher && <p className="intake-warning" role="alert">请在智能分配中选择可用的调度机器人和候选主控。</p>}
    <div className="settings-hint">优先匹配 {count} 条可用规则，未命中时{dispatch.enabled ? "尝试智能分配" : "保留待办"}。</div>
    <fieldset className="intake-form" disabled={busy} key={revision + reload + (smart ? "dispatch" : current?.id)} aria-label={smart ? "智能分配条件" : "自动接单条件"}>
      {!smart ? current ? <>
        <label className="intake-field">接单主控
          <select className="field" aria-label="接单主控" value={current.id} onChange={(event) => select(event.target.value)}>
            {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name} · {workspace(bot.workspaceId)}{ruleOf(bot.id).enabled ? " · 已设规则" : ""}</option>)}
          </select>
        </label>
        <label className="intake-row">
          <span>启用此主控的规则<small>{current.blocked ?? "按主控创建顺序，交给第一个满足全部条件的主控。超过并发上限会排队。"}</small></span>
          <SettingSwitch ariaLabel="启用此主控的规则" checked={rule.enabled} disabled={!!current.blocked && !rule.enabled} onChange={(enabled) => update({ enabled })} />
        </label>
        {rule.enabled && <>
          <Projects board={board} selected={rule.projectIds} onChange={(projectIds) => update({ projectIds })} />
          <Words label="标题关键词" value={rule.keywords} placeholder="包含任一关键词，逗号分隔，留空不限" onChange={(keywords) => update({ keywords })} />
          <Words label="提单人" value={rule.requesters} placeholder="验收人的显示名，逗号分隔，留空不限" onChange={(requesters) => update({ requesters })} />
          {!rule.projectIds.length && !rule.keywords.length && !rule.requesters.length && <p className="intake-warning" role="note">三项都没填，所有项目中派给机器人的待办单都会匹配此规则。</p>}
          {current.workspaceId && <Branches link={link} workspaceId={current.workspaceId} rule={rule} update={update} />}
        </>}
      </> : <p className="settings-hint">请先在 Bots 中创建机器人并设置默认项目。</p> : <>
        <label className="intake-row">
          <span>智能分配<small>仅在规则未命中时，向调度模型发送标题及候选主控的编号、名称和用途。无法确定主控时保留待办。</small></span>
          <SettingSwitch ariaLabel="智能分配" checked={dispatch.enabled} onChange={(enabled) => updateDispatch({ enabled })} />
        </label>
        {dispatch.enabled && <>
          <p className="intake-warning" role="note">智能分配单独授权，可接下规则以外的工单。使用候选主控默认项目的当前分支，忽略工单指定的分支。</p>
          <label className="intake-field">调度机器人
            <select className="field" aria-label="调度机器人" value={dispatch.dispatcherBotId} onChange={(event) => updateDispatch({ dispatcherBotId: event.target.value })}>
              <option value="">选择使用本机 Codex 或 Claude 的机器人</option>
              {dispatch.dispatcherBotId && !dispatchers.some(({ id }) => id === dispatch.dispatcherBotId) && <option value={dispatch.dispatcherBotId} disabled>原调度机器人不可用</option>}
              {dispatchers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <Projects board={board} required selected={dispatch.projectIds} onChange={(projectIds) => updateDispatch({ projectIds })} />
          <Words label="提单人" value={dispatch.requesters} placeholder="验收人的显示名，逗号分隔，留空不限" onChange={(requesters) => updateDispatch({ requesters })} />
          <fieldset className="intake-options">
            <legend>候选主控 <small>至少选一个</small></legend>
            {bots.map(({ id, name, workspaceId, blocked }) => <label key={id}>
              <input type="checkbox" checked={dispatch.candidateBotIds.includes(id)} disabled={!!blocked && !dispatch.candidateBotIds.includes(id)}
                onChange={() => updateDispatch({ candidateBotIds: toggle(dispatch.candidateBotIds, id) })} />{name} · {blocked ?? workspace(workspaceId)}
            </label>)}
            {dispatch.candidateBotIds.filter((id) => !bots.some((bot) => bot.id === id)).map((id) => <label key={id}>
              <input type="checkbox" checked onChange={() => updateDispatch({ candidateBotIds: toggle(dispatch.candidateBotIds, id) })} />已删除的主控
            </label>)}
          </fieldset>
        </>}
      </>}
    </fieldset>
    <div className="gorilla-chat-inline gorilla-save">
      {error ? <span className="form-error" role="alert">{error}</span> : <span className="settings-hint">{dirty ? "有未保存的更改" : "设置已同步"}</span>}
      {(dirty || error) && <button type="button" className="btn-ghost small" disabled={busy} onClick={reset}>重新加载</button>}
      <button type="button" className="btn-primary small" disabled={!dirty || busy} onClick={() => void save(settings)}>保存接单设置</button>
    </div>
  </div>;
}
