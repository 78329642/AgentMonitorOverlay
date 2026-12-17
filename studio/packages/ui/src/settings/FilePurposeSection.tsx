import { useState } from "react";
import type { FilePurposeModel, ModelProfile, StudioSettings } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { modelName, useProfileChoices } from "../lib/choices.js";
import { pickable, profileLabel } from "../lib/profiles.js";
import { CredentialMessage, type SettingsMessage } from "./CredentialsSection.js";
import { RefreshModels } from "../chat/RefreshModels.js";

export function FilePurposeSection({ link, settings, profiles }: { link: HostLink; settings: StudioSettings | null; profiles: readonly ModelProfile[] }) {
  const saved = settings?.filePurposeModel ?? null;
  const [draft, setDraft] = useState<FilePurposeModel | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<SettingsMessage>(null);
  const selected = draft === undefined ? saved : draft;
  const profileId = selected?.profileId ?? "";
  const model = selected?.model ?? "";
  const profile = profiles.find((p) => p.id === profileId);
  const { choices, error } = useProfileChoices(link, profile?.id);
  const models = choices?.models ?? [];
  const changed = profileId !== (saved?.profileId ?? "") || model !== (saved?.model ?? "");

  function choose(next: FilePurposeModel | null) {
    setDraft(next);
    setMessage(null);
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      await call(link, "PUT /api/settings", {}, { filePurposeModel: selected });
      setDraft(undefined);
      setMessage({ text: "已保存文件简介模型" });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-section" aria-label="文件简介模型">
      <span className="settings-heading">文件简介</span>
      <span className="settings-hint">点击改动文件旁的「？」时，Studio 会先查本地缓存。需要生成新简介时，使用这里选择的模型。</span>
      <div className="settings-row">
        <select className="field" aria-label="文件简介的模型渠道" value={profileId} disabled={busy || !settings} onChange={(e) => choose(e.target.value ? { profileId: e.target.value, model: null } : null)}>
          <option value="">跟随当前会话</option>
          {profileId && !profile && <option value={profileId} disabled>已移除的渠道（{profileId}）</option>}
          {pickable(profiles.filter((p) => ["codex", "claude", "dsh", "gemini"].includes(p.runtime)), profileId).map((p) => <option key={p.id} value={p.id}>{profileLabel(p)}</option>)}
        </select>
        {profile && (
          <select className="field" aria-label="文件简介的型号" value={model} disabled={busy || !choices} onChange={(e) => choose({ profileId, model: e.target.value || null })}>
            <option value="">渠道默认</option>
            {model && !models.some((m) => m.id === model) && <option value={model}>{model}</option>}
            {models.map((m) => <option key={m.id} value={m.id}>{modelName(m) ?? m.id}</option>)}
          </select>
        )}
        <button type="button" className="btn-primary small" disabled={!settings || busy || !changed} onClick={() => void save()}>保存</button>
        {profile && <RefreshModels key={profile.id} link={link} profileId={profile.id} />}
      </div>
      {profile && !choices && !error && <span role="status" className="settings-hint">正在读取型号…</span>}
      {error && <span role="alert" className="form-error">读取型号失败：{error}</span>}
      {profileId && !profile && <span className="settings-hint">原渠道已移除，请另选一个渠道或跟随当前会话。</span>}
      <CredentialMessage message={message} />
    </section>
  );
}
