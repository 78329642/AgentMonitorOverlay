import { homedir } from "node:os";
import { join } from "node:path";
import { inTurn, type ChannelBalance, type ChannelInput, type ClaudeCodeStatus, type ModelChannel, type ModelProfile, type ProfileEndpoint } from "@amo-studio/protocol";
import { askBalance } from "../../runtime/balance.js";
import { claudeCodeStatus } from "../../runtime/claude/executable.js";
import { ChannelError, balanceConfig, type ChannelRegistry } from "../../runtime/channels.js";
import { dxxCodexModels } from "../../runtime/codex/dxx-catalog.js";
import { listChannelCatalogue, listSiteModels } from "../../runtime/site-models.js";
import { claudeEndpoint, codexEndpoint } from "../../runtime/endpoints.js";
import { localClaudeHome } from "../../runtime/claude/claude-login.js";
import { HostError } from "../../core/shared.js";
import { Feature } from "../../core/feature.js";

/**
 * 设置 → 模型 (2026-10-15): the person's own channels (a third-party Claude or Codex endpoint), hiding any channel from
 * the model pickers, and asking a channel's site for its balance. Changes go out as `profiles.updated`.
 */
export class ChannelsFeature extends Feature {
  private readonly balances = new Map<string, { at: number; value: ChannelBalance }>();
  private readonly dxxSyncs = new Map<string, Promise<void>>();

  private get registry(): ChannelRegistry {
    const r = this.options.channels;
    if (!r) throw new HostError("read_only", "这个 Host 没有渠道设置");
    return r;
  }

  private run<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof ChannelError) throw new HostError(err.code, err.message);
      throw err;
    }
  }

  private changed(): void {
    this.publish({ type: "profiles.updated", profiles: this.host.allProfiles() });
  }

  list(): ModelChannel[] {
    return this.registry.list();
  }

  /** The Claude Code the Claude channels run on (none in the portable build until the person installs it). */
  claudeCode(): Promise<ClaudeCodeStatus> {
    return claudeCodeStatus();
  }

  /** Looks for Claude Code again: the channels on it become available, or unavailable, at once. */
  async checkClaudeCode(): Promise<ClaudeCodeStatus> {
    this.options.channels?.refresh();
    this.changed();
    return claudeCodeStatus();
  }

  create(input: ChannelInput): ModelChannel {
    const channel = this.run(() => this.registry.create(input));
    this.changed();
    return channel;
  }

  async update(id: string, input: ChannelInput): Promise<ModelChannel & { note?: string }> {
    const { channel, routingChanged } = this.run(() => this.registry.update(id, input, () => this.requireIdleCatalogue(id)));
    this.balances.delete(id);
    let note: string | undefined;
    if (routingChanged && channel.kind === "codex" && this.options.restartProfileServer) {
      const done = await this.options.restartProfileServer(id).catch(() => false);
      if (!done) note = "渠道设置已保存，当前 Codex 进程尚未刷新。下次启动 Studio 时生效。";
    }
    this.changed();
    return note ? { ...channel, note } : channel;
  }

  private requireIdleCatalogue(id: string): void {
    // The app-server must have stopped enforcing the old catalogue before showing the new one.
    if (this.store.listSessions().some(s => s.profileId === id && (inTurn(s.status) || s.writer === "terminal-handoff" || s.writer === "terminal-shared" || this.runtime.hasPendingDispatch?.(s.id) || this.runtime.hasBackgroundWork?.(s.id, s.runtime)))) {
      throw new HostError("conflict", "这个渠道还有会话正在运行或已交给终端，请等会话空闲并交回 Studio 后再更新型号。");
    }
  }

  remove(id: string): { ok: true } {
    const used = this.store.listSessions().filter((s) => s.profileId === id).length;
    if (used) throw new HostError("conflict", `有 ${used} 个会话用这个渠道，不能删除；可以勾选「在模型选择里隐藏」`);
    this.run(() => this.registry.remove(id));
    this.balances.delete(id);
    this.changed();
    return { ok: true };
  }

  setHidden(profileId: string, hidden: unknown): ModelProfile[] {
    if (typeof hidden !== "boolean") throw new HostError("bad_request", "hidden must be true or false");
    this.run(() => this.registry.setHidden(profileId, hidden));
    this.changed();
    return [...this.profiles];
  }

  setIcon(profileId: string, icon: unknown): { ok: true } {
    this.run(() => this.registry.setIcon(profileId, icon));
    this.changed();
    return { ok: true };
  }

  /** The profile's balance, asked again at most once a minute unless `refresh`. */
  async balance(profileId: string, refresh: boolean): Promise<ChannelBalance> {
    this.requireProfile(profileId);
    const ask = this.registry.balanceOf(profileId);
    if (!ask) throw new HostError("not_found", "这个渠道没有设置余额查询");
    const cached = this.balances.get(profileId);
    if (cached && Date.now() - cached.at < (refresh ? 5_000 : 60_000)) return cached.value;
    const value = await askBalance({ profileId, ...ask });
    this.balances.set(profileId, { at: Date.now(), value });
    return value;
  }

  /** 远程额度 (2026-11-06): the profile's last balance answer that worked, without asking the site; null when none. */
  cachedBalance(profileId: string): ChannelBalance | null {
    const v = this.balances.get(profileId)?.value;
    return v?.ok ? v : null;
  }

  /**
   * 问题 #14: where Claude 订阅 (the person's Claude Code) and GPT (their Codex) send requests, read from their setup
   * each time it is asked; null for every other profile (Studio sets their address itself and the page shows it).
   */
  endpoint(profileId: string): ProfileEndpoint | null {
    const p = this.requireProfile(profileId);
    if (p.custom) return null;
    if (p.runtime === "claude" && p.provider === "anthropic") return claudeEndpoint(this.options.localClaudeHome ?? localClaudeHome());
    if (p.runtime === "codex" && !p.provider) return codexEndpoint(this.options.codexHome ?? (process.env.CODEX_HOME?.trim() || join(homedir(), ".codex")));
    return null;
  }

  /** The 添加/编辑 dialog's 测试: a query with what is typed, filling in what `id` has stored. */
  async testBalance(input: Record<string, unknown>): Promise<ChannelBalance> {
    const id = typeof input.id === "string" && input.id ? input.id : undefined;
    const stored = id ? this.run(() => this.registry.get(id)) : null;
    const config = this.run(() => balanceConfig(input.balance));
    if (!config) throw new HostError("bad_request", "先选一个余额查询方式");
    const baseUrl = typeof input.baseUrl === "string" && input.baseUrl.trim() ? input.baseUrl.trim() : (stored?.baseUrl ?? "");
    const secrets = this.run(() =>
      this.registry.draftSecrets(id, {
        ...(typeof input.key === "string" ? { key: input.key } : {}),
        ...(typeof input.keyFrom === "string" ? { keyFrom: input.keyFrom } : {}),
        ...(typeof input.accessToken === "string" ? { accessToken: input.accessToken } : {}),
      }),
    );
    return askBalance({ profileId: id ?? "draft", baseUrl, config, ...secrets });
  }

  /** A DSH channel's 从网址读取: the model names its site lists, with what is typed or what `id` has stored. */
  async siteModels(input: Record<string, unknown>): Promise<{ models: string[] }> {
    const id = typeof input.id === "string" && input.id ? input.id : undefined;
    const stored = id ? this.run(() => this.registry.get(id)) : null;
    const baseUrl = typeof input.baseUrl === "string" && input.baseUrl.trim() ? input.baseUrl.trim() : (stored?.baseUrl ?? "");
    if (!baseUrl) throw new HostError("bad_request", "先填网址");
    const { key } = this.run(() =>
      this.registry.draftSecrets(id, {
        ...(typeof input.key === "string" ? { key: input.key } : {}),
        ...(typeof input.keyFrom === "string" ? { keyFrom: input.keyFrom } : {}),
      }),
    );
    if (!key) throw new HostError("bad_request", "先填 API Key");
    try {
      const kind = input.kind ?? stored?.kind;
      if (kind === "gemini" || kind === "codex" || kind === "claude" || kind === "antigravity") {
        const auth = (input.claudeAuth ?? stored?.claudeAuth) === "x-api-key" ? "x-api-key" : "bearer";
        return { models: await listChannelCatalogue(baseUrl, key, kind === "gemini" ? "gemini" : auth) };
      }
      return { models: await listSiteModels(baseUrl, key) };
    } catch (err) {
      throw new HostError("bad_request", err instanceof Error ? err.message : String(err));
    }
  }

  /** Pulls remote models for an existing third-party DSH channel and saves them back to the channel's model list. */
  async syncRemoteModels(profileId: string): Promise<string[]> {
    const saveModels = this.run(() => this.registry.beginModelSync(profileId));
    const { models } = await this.siteModels({ id: profileId });
    if (!models.length) throw new HostError("bad_request", "远端没有返回可用模型");
    this.run(() => saveModels(models));
    this.changed();
    return models;
  }

  async geminiModels(id: string, refresh: boolean): Promise<readonly string[]> {
    if (refresh) {
      const channel = this.run(() => this.registry.get(id));
      const { key } = this.run(() => this.registry.draftSecrets(id, {}));
      if (!key) throw new HostError("bad_request", "请先在渠道设置里保存 API Key");
      const { models } = await this.siteModels({ id });
      this.run(() => this.registry.saveDiscoveredModels(id, channel.baseUrl, key, channel.claudeAuth, models));
      this.changed();
    }
    return this.registry.discoveredModels(id);
  }

  async syncDxxModels(id: string): Promise<void> {
    const pending = this.dxxSyncs.get(id);
    if (pending) return pending;
    const target = this.run(() => this.registry.beginDxxModelSync(id));
    if (!target) return;
    const sync = this.readCatalogue(target.baseUrl, target.key).then(async listed => {
      const models = dxxCodexModels(listed);
      if (JSON.stringify(models) === JSON.stringify(target.models)) return;
      this.requireIdleCatalogue(id);
      const save = () => this.run(() => target.save(models));
      if (this.options.restartProfileServer) {
        if (!(await this.options.restartProfileServer(id, save))) {
          throw new HostError("conflict", "请等这个渠道的会话空闲后再拉取型号");
        }
      } else save();
      this.changed();
    }).finally(() => this.dxxSyncs.delete(id));
    this.dxxSyncs.set(id, sync);
    return sync;
  }

  private async readCatalogue(baseUrl: string, key: string): Promise<string[]> {
    try {
      return await listChannelCatalogue(baseUrl, key);
    } catch (err) {
      throw new HostError("bad_request", err instanceof Error ? err.message : "拉取远端模型失败");
    }
  }
}
