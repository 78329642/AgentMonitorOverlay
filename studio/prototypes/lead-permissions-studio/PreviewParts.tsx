import { useState } from "react";
import { BUILTIN_SKINS, compileSkinCss } from "../../packages/ui/src/lib/skin.js";
import { IconChevronDown, IconChevronRight, IconFolder, IconShield } from "../../packages/ui/src/chat/icons.js";
import { SettingSwitch } from "../../packages/ui/src/settings/SettingField.js";
import { BotAvatar } from "../../packages/ui/src/bots/BotAvatar.js";
import { PermissionPage } from "./PermissionPage.tsx";
import snapshot from "./snapshot.json";

const skins = ["carbon-cyan", "default", "default-light"].map(id => BUILTIN_SKINS.find(s => s.id === id)!);
const skinStyle = document.createElement("style");
document.head.appendChild(skinStyle);
export function setSkin(id: string) {
  const selected = skins.find(s => s.id === id)!;
  document.documentElement.dataset.theme = selected.mode;
  document.documentElement.dataset.skin = selected.id;
  skinStyle.textContent = compileSkinCss(selected);
}
export function SkinPicker() {
  return <label className="prototype-skin">
    <select defaultValue={document.documentElement.dataset.skin} aria-label="原型外观" onChange={ev => setSkin(ev.target.value)}>
      {skins.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
    <IconChevronDown />
  </label>;
}

export function LivePreview() {
  return <PermissionPage {...snapshot} />;
}

const { projects, bots, intake } = snapshot;
type Props = { page: string; onReturn(): void };
// 保留设置目录与搜索，相关页只展示能从本机快照核对的数据。
export function SnapshotPage({page, onReturn}: Props) {
  const [query, setQuery] = useState("");
  const projectList = page === "common";
  const botList = page === "bots";
  const connections = page === "gorilla";
  const related = projectList || botList || connections;
  const needle = query.toLocaleLowerCase().trim();
  const filtered = bots.filter(bot => bot.name.toLocaleLowerCase().includes(needle));
  const jump = <button type="button" onClick={onReturn} className="btn-ghost small gc-tune-btn">主控读写权限 <IconChevronRight /></button>;
  if (!related) return <div className="settings-search-empty preview-unavailable">
    <IconShield /><strong>此页未包含在离线原型中</strong>
    <span>你可以查看项目、机器人和接单范围，或回到主控读写权限。</span>{jump}
  </div>;
  return <section className="preview-snapshot">
    <div className="gc-header">
      <div>
        <h3>{projectList ? "本机项目" : botList ? "机器人" : "接单与分配规则"}</h3>
        <p className="settings-hint">{projectList ? "项目名称和目录来自本机快照。" : botList ? "接收工单的开关不决定主控能否改文件。" : "固定接单只指定带队的机器人。自动接单时，主控保持只读。"}</p>
      </div>
      {jump}
    </div>
    {botList && <input aria-label="搜索本机机器人" className="field" type="search" placeholder="搜索机器人…" value={query} onChange={ev=>setQuery(ev.target.value)} />}
    <div className="gc-card">
      {projectList && projects.map(p =>
        <div key={p.id} className="gc-project-row">
          <div className="gc-project-left">
            <div className="gc-project-icon"><IconFolder /></div>
            <div className="gc-project-meta"><strong>{p.name}</strong><span>{p.path}</span></div>
          </div>
        </div>)}
      {botList && filtered.map(b =>
        <div key={b.id} className="gc-project-row">
          <div className="gc-project-left">
            <BotAvatar name={b.name} avatar={b.avatar} size={32} />
            <div className="gc-project-meta"><strong>{b.name}</strong><span>{b.enabled ? "工作范围覆盖 " + b.projects.length + " 个项目" : "已停用"}</span></div>
          </div>
          <div className="gc-project-right"><span className="settings-hint">{b.intake ? "可接收猩球工单" : "已关闭猩球工单"}</span></div>
        </div>)}
      {botList && !filtered.length && <div className="gc-empty">没有匹配的机器人。</div>}
      {connections && intake.map(row => {
        const b = bots.find(bot => bot.id === row.botId);
        const project = projects.find(p => row.projectId === p.id);
        return <div key={row.projectId} className="gc-project-row">
          <div className="gc-project-left">
            <SettingSwitch ariaLabel="已启用接单范围（只读快照）" checked disabled onChange={()=>{}} />
            <div className="gc-project-meta"><strong>{row.board} → {project?.name}</strong><span>分支 {row.branch}</span></div>
          </div>
          {b && <div className="gc-project-right"><span className="intake-pill accent">
            <BotAvatar name={b.name} avatar={b.avatar} size={16} /><span>固定接单 · {b.name}</span>
          </span></div>}
        </div>;
      })}
    </div>
    <p className="settings-hint">这里只展示快照。切换到「主控读写权限」可以试用本页的模拟配置。</p>
  </section>;
}
