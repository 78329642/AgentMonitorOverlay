import { CHANNEL_MODELS_MAX, CODEX_OVERRIDE_EFFORTS, type CodexModelOverride } from "@amo-studio/protocol";
import { effortLabel } from "../lib/choices.js";

export function CodexOverrides({ model, rows, onChange }: { model: string; rows: CodexModelOverride[]; onChange(rows: CodexModelOverride[]): void }) {
  const add = () => onChange([...rows, {
    model: rows.some(row => row.model.trim() === model.trim()) ? "" : model.trim(),
    efforts: ["low", "medium", "high"], defaultEffort: "medium", fast: false,
  }]);
  return <>
    <div className="channel-field">
      <span>思考与 Fast</span>
      <div className="settings-row">
        {!rows.length && <span className="settings-hint">自动识别</span>}
        <button type="button" className="btn-ghost small" disabled={rows.length >= CHANNEL_MODELS_MAX} onClick={add}>添加型号设置</button>
        {!!rows.length && <button type="button" className="btn-ghost small" onClick={() => onChange([])}>恢复自动识别</button>}
      </div>
    </div>
    {!!rows.length && <span className="settings-hint">手动设置后，渠道改用本机 Codex CLI 的模型目录。请逐个添加渠道专有型号，按服务商支持的范围选择档位。允许 Fast 不保证服务商实际加速。</span>}
    {rows.map((row, index) => {
      const change = (patch: Partial<CodexModelOverride>) => onChange(rows.map((value, i) => i === index ? { ...value, ...patch } : value));
      const toggle = (effort: string) => {
        const efforts = CODEX_OVERRIDE_EFFORTS.filter(e => e === effort ? !row.efforts.includes(e) : row.efforts.includes(e));
        if (efforts.length) change({ efforts, defaultEffort: efforts.some(e => e === row.defaultEffort) ? row.defaultEffort : efforts[0]! });
      };
      return <div key={index} role="group" aria-label={`型号设置 ${index + 1}`} className="channel-balance">
        <div className="channel-field">
          <span>型号 {index + 1}</span>
          <div className="channel-key">
            <input className="field mono" aria-label="型号名称" placeholder="填写服务商的完整型号" value={row.model} spellCheck={false} onChange={e => change({ model: e.target.value })} />
            <button type="button" className="btn-ghost small" onClick={() => onChange(rows.filter((_, i) => i !== index))}>移除设置</button>
          </div>
        </div>
        <div className="channel-field">
          <span>支持档位</span>
          <div className="settings-row">
            {CODEX_OVERRIDE_EFFORTS.map(e => <button key={e} className="chip small" type="button" title={e} aria-pressed={row.efforts.includes(e)}
              disabled={row.efforts.length === 1 && row.efforts[0] === e} onClick={() => toggle(e)}>{effortLabel(e)}</button>)}
          </div>
        </div>
        <div className="channel-field">
          <span>默认档位</span>
          <div className="settings-row">
            <select className="field" aria-label="默认档位" style={{ width: "auto" }} value={row.defaultEffort} onChange={e => change({ defaultEffort: e.target.value })}>
              {row.efforts.map(e => <option key={e} value={e}>{effortLabel(e)} · {e}</option>)}
            </select>
            <label className="settings-row"><input type="checkbox" checked={row.fast} onChange={e => change({ fast: e.target.checked })} />允许 Fast</label>
          </div>
        </div>
      </div>;
    })}
  </>;
}
