import { useEffect, useState } from "react";
import { isCommon, manualAssignment, type BotAutoIntake, type GorillaRobotStatus, type IntakeCenter, type IntakeCenterView, type IntakeScope, type IntakeAssignment, type Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../../host/client.js";
import { SettingSwitch } from "../../settings/SettingField.js";
import { teamBoardMessage } from "../../teamtasks/SharedTeamBoard.js";
import "./intake.css";

const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
const newScope = (id: string): IntakeScope => ({ id, workspaceId: "", conditions: { enabled: true, projectIds: [], requesters: [], keywords: [] } });

function Words({ label, value, placeholder, onChange }: { label: string; value: string[]; placeholder: string; onChange(words: string[]): void }) {
  return <label className="intake-field">{label}
    <input className="field" aria-label={label} placeholder={placeholder} defaultValue={value.join("，")}
      onChange={(event) => onChange([...new Set(event.target.value.split(/[,，、;；\n]+/u).map((item) => item.trim()).filter(Boolean))])} />
  </label>;
}

function Projects({ board, selected, onChange }: {
  board?: GorillaRobotStatus; selected: string[]; onChange(ids: string[]): void;
}) {
  const projects = board?.projects ?? [];
  const missing = selected.filter((id) => !projects.some((project) => project.id === id));
  return <fieldset className="intake-options">
    <legend>猩球项目 <small>都不选表示全部项目</small></legend>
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

export function IntakeSettings({ link, active, internal, board, teamTasksEnabled, workspaces, onPage }: {
  link: HostLink; active: boolean; internal: boolean; onPage(page: "rules" | "dispatch"): void; board?: GorillaRobotStatus; teamTasksEnabled?: boolean; workspaces: readonly Workspace[];
}) {
  const [view, setView] = useState<IntakeCenterView>();
  const [draft, setDraft] = useState<IntakeCenter>();
  const [selected, select] = useState("");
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
        if (live) setView((old) => dirty && old ? { ...old, lastCheck: next.lastCheck, pending: next.pending } : next);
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
  const { scopes, assignments } = settings;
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
  const scope = scopes.find((s) => s.id === selected) ?? scopes[0] ?? newScope("default");
  const rule = scope.conditions;
  const assignment = assignments.find((a) => a.scopeId === scope.id) ?? manualAssignment(scope.id);
  const updateScope = (changes: Partial<IntakeScope>) => {
    const next = { ...scope, ...changes };
    edit({ scopes: scopes.length ? scopes.map((s) => s.id === scope.id ? next : s) : [next] });
  };
  const update = (changes: Partial<BotAutoIntake>) => updateScope({ conditions: { ...rule, ...changes } });
  const updateAssignment = (changes: Partial<IntakeAssignment>) => edit({
    assignments: [...assignments.filter((a) => a.scopeId !== scope.id), { ...assignment, ...changes }],
  });
  const projects = workspaces.filter((w) => !w.archivedAt && !isCommon(w));
  const summary = (s: IntakeScope) => {
    const c = s.conditions;
    const from = c.projectIds.map((id) => board?.projects.find((p) => p.id === id)?.name ?? id).join("、") || "全部看板";
    const to = projects.find((p) => p.id === s.workspaceId)?.name ?? "请选择本地项目";
    return `${from} → ${to} · ${c.startBranch || "当前分支"}`;
  };
  const status = !teamTasksEnabled ? "请先在「看板与连接」开启团队任务"
    : !board?.robot ? board?.error || "请在「看板与连接」连接猩球机器人"
    : settings.enabled && !view.settings.enabled ? "保存后开始接单"
    : !view.settings.enabled ? "已暂停，手动接单和已接工单不受影响"
    : !view.settings.scopes.some((s) => s.conditions.enabled) ? "没有启用的接单范围"
    : lastCheck ? `最近检查 ${new Date(lastCheck.checkedAt).toLocaleTimeString()}${lastCheck.message ? " · " + lastCheck.message : ""}` : "等待首次检查";
  const addScope = () => {
    const entry = newScope(crypto.randomUUID());
    select(entry.id);
    edit({ scopes: [...scopes, entry] });
  };
  const removeScope = () => {
    select("");
    edit({ scopes: scopes.filter((s) => s.id !== scope.id), assignments: assignments.filter((a) => a.scopeId !== scope.id) });
  };
  const assign = async (id: string, botId: string) => {
    setBusy(true);
    try {
      setView(await call(link, "POST /api/team-board/intake-center/assign", {}, { id, revision, botId }));
      setError("");
    } catch (cause) { setError(teamBoardMessage(cause)); }
    finally { setBusy(false); }
  };
  const picker = scopes.length > 1 && <label className="intake-field">接单范围
    <select className="field" aria-label="接单范围" value={scope.id} onChange={(e) => select(e.target.value)}>
      {scopes.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {summary(s)}{s.conditions.enabled ? "" : "（已停用）"}</option>)}
    </select>
    <small className="settings-hint">从上到下匹配，使用第一个满足条件的范围。</small>
  </label>;
  return <div className="intake-center" role="region" aria-label="自动接单设置">
    {!internal && <>
      <label className="intake-row intake-header">
        <span><strong>Studio 自动接单</strong><small>只接派给「{board?.robot?.name ?? "猩球机器人"}」的待办单。关闭立即暂停，开启需保存。</small></span>
        <SettingSwitch ariaLabel="自动接单" checked={settings.enabled} disabled={busy} onChange={(enabled) => {
          if (!enabled && view.settings.enabled) void save({ ...view.settings, enabled: false }, true);
          else edit({ enabled });
        }} />
      </label>
      <div className="settings-hint intake-status" role="status">{status}</div>
    </>}
    {view.warning && <p className="intake-warning" role="alert">{view.warning}</p>}
    {internal && <div className="intake-inbox">
      <strong>待分配工单 · {view.pending.length}</strong>
      {!view.settings.enabled && <span className="settings-hint">Studio 自动接单已暂停。</span>}
      <small className="settings-hint">只处理符合 Studio 接单范围的工单。选定主控并开工后，看板才会转为进行中。</small>
      {view.pending.map((item) => <div key={item.id} className="intake-pending">
        <span>{item.key} {item.title}<small className="settings-hint">{item.reason} · {scopes.filter((s) => s.id === item.scopeId).map(summary)}</small></span>
        <form className="gorilla-chat-inline" onSubmit={(e) => { e.preventDefault(); void assign(item.id, String(new FormData(e.currentTarget).get("bot"))); }}>
          <select name="bot" required aria-label={`为 ${item.key} 选择主控`} className="field" defaultValue="" disabled={busy || dirty}>
            <option value="">选择主控</option>
            {bots.filter((b) => !b.blocked).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className="btn-primary small" type="submit" disabled={busy || dirty}>分配并开工</button>
        </form>
      </div>)}
    </div>}
    <fieldset className="intake-form" disabled={busy} key={revision + reload + scope.id + internal} aria-label={internal ? "内部分配设置" : "自动接单条件"}>
      {picker}
      {!internal ? <>
        <div className="intake-row"><strong>接哪些工单</strong>
          <div className="gorilla-chat-inline">
            {scopes.indexOf(scope) > 0 && <button type="button" className="btn-ghost small" onClick={() => edit({ scopes: [scope, ...scopes.filter((s) => s !== scope)] })}>优先匹配</button>}
            {scopes.length > 1 && <button type="button" className="btn-ghost small" onClick={removeScope}>删除此范围</button>}
            <button type="button" className="btn-ghost small" disabled={!scope.workspaceId} onClick={addScope}>＋ 添加范围</button>
          </div>
        </div>
        {(scopes.length > 1 || !rule.enabled) && <label className="intake-row">启用此范围<SettingSwitch checked={rule.enabled} onChange={(enabled) => update({ enabled })} /></label>}
        <Projects board={board} selected={rule.projectIds} onChange={(projectIds) => update({ projectIds })} />
        <Words label="标题关键词" value={rule.keywords} placeholder="包含任一关键词，逗号分隔，留空不限" onChange={(keywords) => update({ keywords })} />
        <Words label="提单人" value={rule.requesters} placeholder="验收人的显示名，逗号分隔，留空不限" onChange={(requesters) => update({ requesters })} />
        {!rule.projectIds.length && !rule.keywords.length && !rule.requesters.length && <p className="intake-warning" role="note">三项都没填，会接收所有看板中派给机器人的待办单。</p>}
        <strong className="intake-divider">在哪里开工</strong>
        <label className="intake-field">本地项目
          <select aria-label="本地项目" className="field" value={scope.workspaceId} onChange={(e) => updateScope({ workspaceId: e.target.value, conditions: { ...rule, startBranch: undefined } })}>
            <option value="">选择本地 Git 项目</option>
            {scope.workspaceId && !projects.some((w) => w.id === scope.workspaceId) && <option value={scope.workspaceId} disabled>项目不可用，请重新选择</option>}
            {projects.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        {scope.workspaceId && <Branches key={scope.workspaceId} link={link} workspaceId={scope.workspaceId} rule={rule} update={update} />}
        <div className="intake-row intake-divider"><span>接单后交给谁<small>可在内部分配中指定主控、按关键词分工或等待人工分配。</small></span>
          <button type="button" className="btn-ghost small" onClick={() => onPage("dispatch")}>配置内部分配</button>
        </div>
      </> : !scopes.length ? <button type="button" className="btn-ghost" onClick={() => onPage("rules")}>先设置 Studio 接单范围</button> : <>
        <div className="intake-status"><strong>{summary(scope)}</strong>
          <small className="settings-hint">标题含 {rule.keywords.join(" 或 ") || "任意内容"} · 提单人 {rule.requesters.join("、") || "不限"}{rule.enabled ? "" : " · 本范围已停用"}</small>
        </div>
        <AssignmentEditor bots={bots} assignment={assignment} update={updateAssignment} />
      </>}
    </fieldset>
    <div className="gorilla-chat-inline gorilla-save">
      {error ? <span className="form-error" role="alert">{error}</span> : <span className="settings-hint">{dirty ? "有未保存的更改" : "设置已同步"}</span>}
      {(dirty || error) && <button type="button" className="btn-ghost small" disabled={busy} onClick={reset}>重新加载</button>}
      <button type="button" className="btn-primary small" disabled={!dirty || busy || (settings.enabled && !scopes.length)} onClick={() => void save(settings)}>保存接单设置</button>
    </div>
  </div>;
}

function AssignmentEditor({ bots, assignment: a, update }: {
  bots: IntakeCenterView["bots"]; assignment: IntakeAssignment; update(changes: Partial<IntakeAssignment>): void;
}) {
  const [order, setOrder] = useState(0);
  const choose = (label: string, value: string, change: (id: string) => void, dispatcher = false) => {
    const options = bots.filter((b) => dispatcher ? b.canDispatch : !b.blocked);
    return <select className="field" aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
      <option value="">{label}</option>
      {value && !options.some((b) => b.id === value) && <option value={value} disabled>{bots.find((b) => b.id === value)?.name ?? "原主控"}（不可用）</option>}
      {options.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>;
  };
  const route = (index: number, change: Partial<IntakeAssignment["routes"][number]>) => update({ routes: a.routes.map((r, i) => i === index ? { ...r, ...change } : r) });
  return <>
    <div className="intake-row"><span>按标题分配<small>从上到下匹配第一条。无需区分任务时可直接在下方指定主控。</small></span>
      <button type="button" className="btn-ghost small" onClick={() => update({ routes: [...a.routes, { keywords: [], botId: "" }] })}>＋ 添加规则</button>
    </div>
    {a.routes.map((r, i) => <div className="intake-route" key={order + "-" + a.routes.length + "-" + i}>
      <Words label={`标题包含 · ${i + 1}`} value={r.keywords} placeholder="如 UI，界面" onChange={(keywords) => route(i, { keywords })} />
      {choose(`规则 ${i + 1} 的主控`, r.botId, (botId) => route(i, { botId }))}
      {i > 0 && <button type="button" className="btn-ghost small" onClick={() => {
        const routes = [...a.routes];
        routes.splice(i - 1, 2, r, routes[i - 1]!);
        setOrder(order + 1);
        update({ routes });
      }}>上移</button>}
      <button type="button" className="btn-ghost small" onClick={() => update({ routes: a.routes.filter((_, j) => i !== j) })}>删除</button>
    </div>)}
    <label className="intake-field">{a.routes.length ? "没有规则命中时" : "默认分配方式"}
      <select className="field" aria-label="默认分配方式" value={a.fallback} onChange={(e) => update({ fallback: e.target.value as IntakeAssignment["fallback"] })}>
        <option value="manual">等待人工分配</option>
        <option value="fixed">固定主控</option>
        <option value="smart">智能分配</option>
      </select>
    </label>
    {a.fallback === "fixed" && <label className="intake-field">固定主控{choose("固定主控", a.botId, (botId) => update({ botId }))}</label>}
    {a.fallback === "smart" && <>
      <label className="intake-field">调度机器人{choose("调度机器人", a.dispatcherBotId, (dispatcherBotId) => update({ dispatcherBotId }), true)}</label>
      <fieldset className="intake-options">
        <legend>候选主控 <small>至少选一个</small></legend>
        {bots.map(({ id, name, blocked }) => <label key={id}>
          <input type="checkbox" checked={a.candidateBotIds.includes(id)} disabled={!!blocked && !a.candidateBotIds.includes(id)}
            onChange={() => update({ candidateBotIds: toggle(a.candidateBotIds, id) })} />{name}{blocked && `（${blocked}）`}
        </label>)}
        {a.candidateBotIds.filter((id) => !bots.some((bot) => bot.id === id)).map((id) => <label key={id}>
          <input type="checkbox" checked onChange={() => update({ candidateBotIds: toggle(a.candidateBotIds, id) })} />已删除的主控
        </label>)}
      </fieldset>
      <small className="settings-hint">调度模型只接收工单标题和候选主控的编号、名称、用途。无法确定时等待人工分配。</small>
    </>}
  </>;
}
