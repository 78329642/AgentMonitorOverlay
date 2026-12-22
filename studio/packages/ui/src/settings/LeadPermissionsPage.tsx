import { botCanSeeProject, defaultLeadFilePolicy, isCommon, leadFileRule, type LeadFilePolicy as PermissionConfig, type LeadFileMode as PermissionMode, type StateSnapshot, type StudioSettings } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";
import { useBots } from "../bots/roster.js";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SettingCard, SettingField, SettingSwitch } from "./SettingField.js";
import { SettingsPageActions } from "./PageActions.js";
import { BotAvatar } from "../bots/BotAvatar.js";
import {
  IconAgent,
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconEdit,
  IconFolder,
  IconPeople,
  IconPlan,
  IconPlus,
  IconRead,
  IconRotateCcw,
  IconSearch,
  IconShield,
  IconTrash,
  IconWorktree,
  IconX,
} from "../chat/icons.js";
import "./lead-permissions.css";

interface PermissionProject {
  id: string;
  name: string;
  path: string;
}

interface PermissionBot {
  id: string;
  name: string;
  avatar: string | null;
  enabled: boolean;
  projects: string[];
  supported: boolean;
  fixedIntake: string[];
  intake: boolean;
}

interface PermissionIntakeRule {
  projectId: string;
  botId: string;
  board: string;
  branch: string;
}

interface PermissionPageProps {
  projects: PermissionProject[];
  bots: PermissionBot[];
  intake: PermissionIntakeRule[];
  initialConfig: PermissionConfig;
  save(expected: PermissionConfig, value: PermissionConfig): Promise<void>;
}

type SourceKind = "me" | "direct" | "ticket" | "child";
type ScenarioGroup = "flow" | "other";
type LeftTab = "rules" | "projects" | "bots";
type ProjectFilter = "all" | "override" | "default";
type OutcomeTone = "write" | "read" | "hold";

type ProjectOverride = PermissionConfig["overrides"][number];

interface ResolvedProject {
  effectiveMode: PermissionMode;
  isPinned: boolean;
  sameAsDefault: boolean;
  override: ProjectOverride | null;
  statusLabel: string;
}

interface ScenarioStep {
  id: string;
  label: string;
  work?: boolean;
  why?: string;
}

interface TurnOutcome {
  tone: OutcomeTone;
  label: string;
  shortLabel: string;
  reason: string;
}

const MODE_LABEL: Record<PermissionMode, string> = {
  readonly: "只读",
  autowrite: "自动读写",
};

const SOURCE_META: Record<
  SourceKind,
  {
    title: string;
    short: string;
    desc: string;
    inherits: boolean;
    yesReason: string;
    noReason: string;
  }
> = {
  me: {
    title: "我创建的总主控",
    short: "我创建的",
    desc: "在这个项目里新建的总主控",
    inherits: true,
    yesReason: "你创建的总主控可以直接改文件。当前工作树空闲，没有待验收的交付。",
    noReason: "",
  },
  direct: {
    title: "我亲自委托的机器人",
    short: "亲自委托",
    desc: "单独配置优先，其余跟随机器人默认",
    inherits: true,
    yesReason: "你亲自委托它带队，工作树空闲，本轮可以直接改文件。",
    noReason: "",
  },
  ticket: {
    title: "机器人自动接单",
    short: "自动接单",
    desc: "可以派工，修改文件交给执行卡",
    inherits: false,
    noReason: "自动接单的主控只读。需要改文件时，由它派执行卡。",
    yesReason: "",
  },
  child: {
    title: "下级主控",
    short: "下级主控",
    desc: "由上级指派，可拆卡、派工和验收",
    inherits: false,
    noReason: "上级指派的主控可以派工和验收，修改文件交给执行卡。",
    yesReason: "",
  },
};

const SCENARIOS: Record<ScenarioGroup, readonly ScenarioStep[]> = {
  flow: [
    { id: "begin", label: "你发出工作指令", work: true },
    {
      id: "running",
      label: "执行卡正在修改",
      why: "同一工作树已有执行卡在修改。主控可以查进度，不能同时改文件。",
    },
    {
      id: "review",
      label: "主控验收执行结果",
      why: "验收阶段仅核对交付内容。需要返工或补充修改时，退回原执行卡处理。",
    },
    {
      id: "wait",
      label: "验收通过，等待指令",
      why: "验收后主控保持只读。收到你下一条工作指令时再检查权限。",
    },
    { id: "again", label: "你再次要求修改", work: true },
  ],
  other: [
    {
      id: "ask",
      label: "只问本条",
      why: "这条消息仅做问答与讨论，不会开启文件写入。下一条工作指令会重新检查权限。",
    },
    {
      id: "wake",
      label: "系统通知与自动唤醒",
      why: "通知和自动唤醒不会给主控写入权限。排队消息会重新检查。",
    },
    {
      id: "busy",
      label: "后台命令仍在运行",
      why: "后台命令还在运行。本轮只读，收到下一条工作指令时再检查。",
    },
    {
      id: "blocked",
      label: "无法确认已切回只读",
      why: "写入权限尚未确认收回。系统会暂停启动同一工作树的可写执行卡，待核实完成后恢复。",
    },
    {
      id: "submitted",
      label: "最终交付等待你验收",
      why: "交付已提交给你验收。讨论时不改文件，需要返工时由你退回。",
    },
  ],
};

/** 精简内置线稿图标（与 chat/icons.tsx 同 1.4px 描边风格），用于锁定与只读眼标。 */
function IconLock() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.2" y="7.2" width="9.6" height="6.6" rx="1.6" />
      <path d="M5.4 7.2V5.3a2.6 2.6 0 0 1 5.2 0v1.9" />
      <circle cx="8" cy="10.5" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconEye() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8Z" />
      <circle cx="8" cy="8" r="1.9" />
    </svg>
  );
}

function IconUser() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="5.2" r="2.6" />
      <path d="M2.8 13.6a5.2 5.2 0 0 1 10.4 0" />
    </svg>
  );
}

function IconAlertTriangle() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7.1 2.7 1.8 12.1a1 1 0 0 0 .9 1.5h10.6a1 1 0 0 0 .9-1.5L8.9 2.7a1 1 0 0 0-1.8 0Z" />
      <path d="M8 6.1v3.2" />
      <circle cx="8" cy="11.3" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function LeadPermissionsPage({ link, state, settings }: { link: HostLink; state: StateSnapshot; settings: StudioSettings | null }) {
  const roster = useBots(link);
  const projects = state.workspaces.filter(w => !w.archivedAt && !isCommon(w));
  const [rules, setRules] = useLiveResource<PermissionIntakeRule[] | null>({
    initial: [],
    reloadOn: e => e.type === "gorilla.intake.changed",
    load: async () => {
      if (!settings?.teamTasksEnabled) return [];
      const { settings: center } = await call(link, "GET /api/team-board/intake-center");
      if (!center.enabled) return [];
      const fixed = center.scopes.filter(s => s.conditions.enabled && center.assignments.some(a => a.scopeId === s.id && a.fallback === "fixed" && a.botId));
      if (!fixed.length) return [];
      const board = await call(link, "GET /api/team-board/gorilla/status").catch(() => null);
      return fixed.map(s => ({
        projectId: s.workspaceId, botId: center.assignments.find(a => a.scopeId === s.id)!.botId,
        board: s.conditions.projectIds.map(id => board?.projects.find(p => p.id === id)?.name ?? id).join("、") || "全部看板",
        branch: s.conditions.startBranch || "项目当前分支",
      }));
    },
    onError: () => setRules(null),
  }, [link, settings?.teamTasksEnabled]);
  const bots = roster.map(b => ({
    id: b.id, name: b.name, avatar: b.avatar ?? null, enabled: b.enabled && settings?.botsEnabled !== false,
    projects: projects.filter(p => botCanSeeProject(b, p)).map(p => p.id),
    fixedIntake: (rules ?? []).filter(r => r.botId === b.id).map(r => r.projectId),
    intake: !!settings?.teamTasksEnabled && b.preferences?.allowPlaneIntake !== false,
    supported: state.profiles.some(p => p.id === b.profileId && p.runtime === "codex" && !p.unavailable),
  }));
  if (!settings?.leadFilePolicy) return <p className="settings-hint">{settings ? "当前 Host 尚不支持主控权限设置。" : "正在读取主控权限…"}</p>;
  return <>
    {rules === null && <p role="alert">暂时无法读取固定接单规则，自动接单仍只读。</p>}
    <PermissionPage projects={projects} bots={bots} intake={rules ?? []} initialConfig={settings.leadFilePolicy}
      save={async (expected, value) => { await call(link, "PUT /api/settings", {}, { leadFilePolicy: { expected, value } }); }} />
  </>;
}

function cloneConfig(config: PermissionConfig): PermissionConfig {
  return {
    ...config,
    botOverrides: { ...config.botOverrides },
    overrides: config.overrides.map((o) => ({ ...o })),
  };
}

function serializeConfig(config: PermissionConfig): string {
  const sorted = [...config.overrides].sort((a, b) => a.projectId.localeCompare(b.projectId));
  const botOverrides = Object.entries(config.botOverrides).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify({ ...config, overrides: sorted, botOverrides });
}

function botPolicy(config: PermissionConfig, bot: PermissionBot | null, projectId: string) {
  const { mode, source } = leadFileRule(config, projectId, bot?.id);
  return { mode, label: source === "bot" ? "机器人单独配置" : source === "bots" ? "机器人默认" : "跟随项目" };
}

function resolveProjectPolicy(config: PermissionConfig, projectId: string): ResolvedProject {
  const ov = config.overrides.find((o) => o.projectId === projectId) ?? null;
  if (!ov) {
    return {
      effectiveMode: config.defaultMode,
      isPinned: false,
      sameAsDefault: true,
      override: null,
      statusLabel: "跟随项目默认",
    };
  }
  if (!ov.enabled) {
    return {
      effectiveMode: config.defaultMode,
      isPinned: false,
      sameAsDefault: true,
      override: ov,
      statusLabel: `跟随默认 · 已保留「${MODE_LABEL[ov.mode]}」`,
    };
  }
  const sameAsDefault = ov.mode === config.defaultMode;
  return {
    effectiveMode: ov.mode,
    isPinned: true,
    sameAsDefault,
    override: ov,
    statusLabel: sameAsDefault ? "单独配置 · 与默认同值" : "项目单独配置",
  };
}


function pickInitialProject(projects: readonly PermissionProject[]): string {
  return projects[0]?.id ?? "";
}

function pickInitialBot(
  bots: readonly PermissionBot[],
  projectId: string,
  intake: readonly PermissionIntakeRule[],
): string | null {
  if (!bots.length) return null;
  const fixedBot = bots.find(
    (b) =>
      b.enabled &&
      b.projects.includes(projectId) &&
      (b.fixedIntake.includes(projectId) || intake.some((r) => r.projectId === projectId && r.botId === b.id)),
  );
  if (fixedBot) return fixedBot.id;
  const activeInProject = bots.find((b) => b.enabled && b.projects.includes(projectId));
  if (activeInProject) return activeInProject.id;
  return bots[0]?.id ?? null;
}

function PermissionPage({ projects, bots, intake, initialConfig, save }: PermissionPageProps) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [config, setConfig] = useState<PermissionConfig>(() => cloneConfig(initialConfig));
  const [savedConfig, setSavedConfig] = useState<PermissionConfig>(() => cloneConfig(initialConfig));
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<LeftTab>("rules");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => pickInitialProject(projects));
  const [selectedBotId, setSelectedBotId] = useState<string | null>(() =>
    pickInitialBot(bots, pickInitialProject(projects), intake),
  );
  const [source, setSource] = useState<SourceKind>("me");
  const [scenarioGroup, setScenarioGroup] = useState<ScenarioGroup>("flow");
  const [stageIndex, setStageIndex] = useState<number>(0);

  // 按项目配置子页状态
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>("all");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [addingProject, setAddingProject] = useState(false);
  const [addDraftProjectId, setAddDraftProjectId] = useState("");
  const [addDraftMode, setAddDraftMode] = useState<PermissionMode>("autowrite");

  // 机器人名单子页与快速切换状态
  const [botSearch, setBotSearch] = useState("");
  const [fixedOnly, setFixedOnly] = useState(false);
  const [quickPickerOpen, setQuickPickerOpen] = useState(false);
  const [quickPickerSearch, setQuickPickerSearch] = useState("");
  const quickPickerInputRef = useRef<HTMLInputElement>(null);

  const pickerButton = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLElement>(null);
  const previewSource = useRef<HTMLElement | null>(null);
  function revealResult() {
    if (!preview.current || getComputedStyle(preview.current).position === "sticky") return;
    previewSource.current = document.activeElement as HTMLElement;
    requestAnimationFrame(() => {
      preview.current?.focus({preventScroll:true});
      preview.current?.scrollIntoView({block:"start"});
    });
  }
  function returnToControls() {
    const target = previewSource.current?.isConnected ? previewSource.current : document.getElementById("lp-tab-" + activeTab);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"center"});
  }
  function closePicker() {
    setQuickPickerOpen(false);
    pickerButton.current?.focus({preventScroll:true});
  }
  function pageKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    if (quickPickerOpen) closePicker();
    else if (confirmRemoveId) setConfirmRemoveId(null);
    else if (addingProject) setAddingProject(false);
    else if (editingProjectId) setEditingProjectId(null);
    else if (activeTab === "bots" && botSearch) setBotSearch("");
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  function changeRadio(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const options = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    const idx = event.key === "Home" ? 0 : event.key === "End" ? 1 : event.target === options[0] ? 1 : 0;
    options[idx]?.focus();
    options[idx]?.click();
  }

  const projectSelectId = useId();
  const overrideSwitchId = useId();
  const botSearchId = useId();

  // 当外部传入的项目/机器人列表变化时安全兜底
  useEffect(() => {
    if (projects.length && !projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(pickInitialProject(projects));
    }
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (!bots.length) {
      if (selectedBotId !== null) setSelectedBotId(null);
      return;
    }
    if (!selectedBotId || !bots.some((b) => b.id === selectedBotId)) {
      setSelectedBotId(pickInitialBot(bots, selectedProjectId, intake));
    }
  }, [bots, selectedBotId, selectedProjectId, intake]);

  useEffect(() => {
    if (quickPickerOpen) {
      quickPickerInputRef.current?.focus();
    }
  }, [quickPickerOpen]);

  const isDirty = useMemo(
    () => serializeConfig(config) !== serializeConfig(savedConfig),
    [config, savedConfig],
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null,
    [projects, selectedProjectId],
  );
  const effectiveProjectId = activeProject?.id ?? "";

  const activeBot = useMemo(
    () => (selectedBotId ? bots.find((b) => b.id === selectedBotId) ?? null : null),
    [bots, selectedBotId],
  );

  const resolvedCurrent = useMemo(
    () => resolveProjectPolicy(config, effectiveProjectId),
    [config, effectiveProjectId],
  );

  const pinnedCount = useMemo(
    () => config.overrides.filter((o) => o.enabled).length,
    [config.overrides],
  );

  const unconfiguredProjects = useMemo(() => {
    const used = new Set(config.overrides.map((o) => o.projectId));
    return projects.filter((p) => !used.has(p.id));
  }, [projects, config.overrides]);

  const projectIntakeRules = useMemo(
    () => intake.filter((r) => r.projectId === effectiveProjectId),
    [intake, effectiveProjectId],
  );

  function getBotIntakeRules(bot: PermissionBot | null, projectId: string): PermissionIntakeRule[] {
    if (!bot || !projectId) return [];
    return intake.filter((r) => r.projectId === projectId && r.botId === bot.id);
  }

  function isBotFixedForProject(bot: PermissionBot | null, projectId: string): boolean {
    if (!bot || !projectId) return false;
    return bot.fixedIntake.includes(projectId) || intake.some((r) => r.projectId === projectId && r.botId === bot.id);
  }

  function evaluateOutcome(
    bot: PermissionBot | null,
    origin: SourceKind,
    step: ScenarioStep,
    projectId: string,
    projectMode: PermissionMode,
  ): TurnOutcome {
    if (!projectId || (origin !== "me" && !bot)) return { tone: "hold", label: "无法预览", shortLabel: "未选", reason: "请先选择可用的项目和主控。" };
    if (origin !== "me" && bot) {
      if (!bot.enabled) {
        return {
          tone: "hold",
          label: "已停用",
          shortLabel: "已停用",
          reason: "这个机器人已停用，重新启用后才会检查权限。",
        };
      }
      if (projectId && !bot.projects.includes(projectId)) {
        return {
          tone: "hold",
          label: "范围外",
          shortLabel: "范围外",
          reason: "项目超出机器人的工作范围。开启自动读写不会扩大范围。",
        };
      }
    }

    if (step.id === "blocked") {
      return {
        tone: "hold",
        label: "等待核实",
        shortLabel: "等待核实",
        reason: step.why ?? "写入权限尚未确认收回，已暂停启动同一工作树的可写执行卡。",
      };
    }

    if (!step.work) {
      return {
        tone: "read",
        label: "本轮只读",
        shortLabel: "只读",
        reason: step.why ?? "当前阶段不授予文件写入权限。",
      };
    }

    const meta = SOURCE_META[origin];
    if (!meta.inherits) {
      if (origin === "ticket" && bot) {
        const matchedRules = getBotIntakeRules(bot, projectId);
        if (matchedRules.length > 0) {
          const ruleDesc = matchedRules.map((r) => `「${r.board}」`).join("、");
          return {
            tone: "read",
            label: "本轮只读",
            shortLabel: "只读",
            reason: `它负责接收${ruleDesc}工单。自动接单时主控只读，修改文件交给执行卡。`,
          };
        }
        if (bot.fixedIntake.includes(projectId)) {
          return {
            tone: "read",
            label: "本轮只读",
            shortLabel: "只读",
            reason: "固定接单只决定谁带队。自动接单时主控只读，修改由执行卡完成。",
          };
        }
        if (!bot.intake) {
          return {
            tone: "read",
            label: "本轮只读",
            shortLabel: "只读",
            reason: "该机器人未开启猩球工单。这里仅预览自动接单时的只读规则。",
          };
        }
        return {
          tone: "read",
          label: "本轮只读",
          shortLabel: "只读",
          reason: "它不是这个项目的固定接单人。模拟自动接单时，主控保持只读。",
        };
      }
      return {
        tone: "read",
        label: "本轮只读",
        shortLabel: "只读",
        reason: meta.noReason,
      };
    }

    const policy = origin === "direct" ? botPolicy(config, bot, projectId) : null;
    const rule = policy && policy.label !== "跟随项目" ? policy.label : "当前项目";
    if (origin === "direct" && !bot?.supported) return { tone: "read", label: "本轮只读", shortLabel: "只读", reason: "该机器人没有可用的 Codex 渠道，保持只读。" };
    if ((policy?.mode ?? projectMode) !== "autowrite") {
      return {
        tone: "read",
        label: "本轮只读",
        shortLabel: "只读",
        reason: `${rule}为只读。主控可以拆卡、派工和验收，修改文件交给执行卡。`,
      };
    }

    return {
      tone: "write",
      label: "本轮可写",
      shortLabel: "可写",
      reason:
        step.id === "again"
          ? "上一张执行卡已结束，工作树空闲。你再次要求修改后，本轮可写。"
          : projectMode === "readonly"
            ? `${rule}优先于项目只读设置。你亲自委托它带队，本轮可以改文件。`
            : meta.yesReason,
    };
  }

  // 配置变更函数（纯内存）
  function setBotPermission(bot: PermissionBot, value: string) {
    setConfig(prev => {
      const botOverrides = { ...prev.botOverrides };
      if (value === "readonly" || value === "autowrite") botOverrides[bot.id] = value;
      else delete botOverrides[bot.id];
      return { ...prev, botOverrides };
    });
    setSelectedBotId(bot.id);
    setStatusMessage(null);
  }

  function updateDefaultMode(nextMode: PermissionMode) {
    setConfig((prev) => ({ ...prev, defaultMode: nextMode }));
    setStatusMessage(null);
  }

  function upsertProjectOverride(projectId: string, enabled: boolean, mode?: PermissionMode) {
    if (!projectId) return;
    setConfig((prev) => {
      const existing = prev.overrides.find((o) => o.projectId === projectId);
      if (!existing && !enabled && !mode) return prev;
      const nextEntry: ProjectOverride = {
        projectId,
        enabled,
        mode: mode ?? existing?.mode ?? prev.defaultMode,
      };
      const nextOverrides = existing
        ? prev.overrides.map((o) => (o.projectId === projectId ? nextEntry : o))
        : [...prev.overrides, nextEntry];
      return { ...prev, overrides: nextOverrides };
    });
    setStatusMessage(null);
  }

  function removeProjectOverride(projectId: string) {
    setConfig((prev) => ({
      ...prev,
      overrides: prev.overrides.filter((o) => o.projectId !== projectId),
    }));
    setConfirmRemoveId(null);
    setStatusMessage(null);
  }

  useEffect(() => {
    if (saving || isDirty || serializeConfig(initialConfig) === serializeConfig(savedConfig)) return;
    setSavedConfig(initialConfig);
    setConfig(initialConfig);
    setStatusMessage(null);
  }, [initialConfig, savedConfig, saving, isDirty]);

  async function handleSave() {
    setSaving(true);
    setSaveError("");
    try {
      await save(savedConfig, config);
      setSavedConfig(config);
      setStatusMessage("已保存。下一次工作回合开始前重新检查权限。");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  function handleUndo() {
    setSaveError("");
    setConfig(cloneConfig(savedConfig));
    setConfirmRemoveId(null);
    setAddingProject(false);
    setStatusMessage("已撤销未保存的更改");
  }

  function handleReset() {
    setSaveError("");
    setConfig(defaultLeadFilePolicy());
    const initProj = pickInitialProject(projects);
    setSelectedProjectId(initProj);
    setSelectedBotId(pickInitialBot(bots, initProj, intake));
    setSource("me");
    setScenarioGroup("flow");
    setStageIndex(0);
    setProjectFilter("all");
    setEditingProjectId(null);
    setConfirmRemoveId(null);
    setAddingProject(false);
    setBotSearch("");
    setFixedOnly(false);
    setQuickPickerOpen(false);
    setQuickPickerSearch("");
    document.querySelector<HTMLDetailsElement>(".lp-protect")?.removeAttribute("open");
    setStatusMessage("已恢复项目默认只读、机器人跟随项目。保存后生效。");
  }

  function selectProject(projectId: string) {
    setSelectedProjectId(projectId);
    setFixedOnly(false);
    setConfirmRemoveId(null);
  }

  function selectSourceAndResetStep(nextSource: SourceKind) {
    setQuickPickerOpen(false);
    setSource(nextSource);
    setScenarioGroup("flow");
    setStageIndex(0);
  }

  function switchLeftTab(next: LeftTab) {
    setQuickPickerOpen(false);
    setConfirmRemoveId(null);
    setActiveTab(next);
    if (next === "bots" && source === "me") {
      selectSourceAndResetStep("direct");
    }
  }

  function handleTabsKeyDown(e: KeyboardEvent<HTMLElement>) {
    const order: LeftTab[] = ["rules", "projects", "bots"];
    const idx = order.indexOf(activeTab);
    if (idx < 0) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % order.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx + order.length - 1) % order.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = order.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const nextTab = order[nextIdx]!;
    switchLeftTab(nextTab);
    document.getElementById(`lp-tab-${nextTab}`)?.focus();
  }

  function openAddProjectForm() {
    const first = unconfiguredProjects[0];
    if (!first) return;
    setAddDraftProjectId(first.id);
    setAddDraftMode(config.defaultMode);
    setAddingProject(true);
    setEditingProjectId(null);
    setConfirmRemoveId(null);
  }

  function confirmAddProject() {
    if (!addDraftProjectId) return;
    upsertProjectOverride(addDraftProjectId, true, addDraftMode);
    setSelectedProjectId(addDraftProjectId);
    setEditingProjectId(addDraftProjectId);
    setAddingProject(false);
    setProjectFilter("all");
  }

  const activeSteps = SCENARIOS[scenarioGroup];
  const currentStep: ScenarioStep = activeSteps[stageIndex] ?? activeSteps[0]!;
  const directPolicy = botPolicy(config, activeBot, effectiveProjectId);
  const currentOutcome = evaluateOutcome(
    activeBot,
    source,
    currentStep,
    effectiveProjectId,
    resolvedCurrent.effectiveMode,
  );

  const currentBotIntakeRules = getBotIntakeRules(activeBot, effectiveProjectId);
  const currentBotIsFixed = isBotFixedForProject(activeBot, effectiveProjectId);

  const visibleProjects = useMemo(() => {
    return projects.filter((p) => {
      const resolved = resolveProjectPolicy(config, p.id);
      if (projectFilter === "override") return resolved.isPinned;
      if (projectFilter === "default") return !resolved.isPinned;
      return true;
    });
  }, [projects, config, projectFilter]);

  const fixedBotCountForProject = useMemo(
    () => bots.filter((b) => isBotFixedForProject(b, effectiveProjectId)).length,
    [bots, effectiveProjectId, intake],
  );

  const filteredBots = useMemo(() => {
    const q = botSearch.trim().toLowerCase();
    return bots.filter((b) => {
      if (q && !b.name.toLowerCase().includes(q)) return false;
      if (fixedOnly && !isBotFixedForProject(b, effectiveProjectId)) return false;
      return true;
    });
  }, [bots, botSearch, fixedOnly, effectiveProjectId, intake]);

  const quickPickerBots = useMemo(() => {
    const q = quickPickerSearch.trim().toLowerCase();
    if (!q) return bots;
    return bots.filter((b) => b.name.toLowerCase().includes(q));
  }, [bots, quickPickerSearch]);

  const stepDisplayLabel = (step: ScenarioStep): string => {
    if (step.id === "begin") {
      if (source === "ticket") return "机器人接到工单";
      if (source === "child") return "上级主控派发任务";
    }
    return step.label;
  };

  return (
    <div className="lp-root" onKeyDown={pageKeys} data-testid="lead-permissions-page">
      <SettingsPageActions>
        {isDirty && (
          <span className="settings-pill warn" data-testid="lp-dirty-pill" role="status">
            未保存
          </span>
        )}
        {isDirty && (
          <button
            type="button"
            className="btn-ghost small"
            onClick={handleUndo} disabled={saving}
            data-testid="lp-undo-btn"
          >
            撤销
          </button>
        )}
        <button
          type="button"
          className="btn-ghost small lp-action-icon-btn"
          onClick={handleReset}
          disabled={saving} title="清除所有单独配置，项目默认只读，机器人跟随项目。保存后生效。"
          data-testid="lp-reset-btn"
        >
          <IconRotateCcw />
          <span>恢复默认</span>
        </button>
        <button
          type="button"
          className="btn-primary small"
          onClick={handleSave}
          disabled={!isDirty || saving}
          data-testid="lp-save-btn"
        >
          {saving ? "保存中…" : "保存设置"}
        </button>
      </SettingsPageActions>

      <div className="lp-intro-bar">
        <p className="lp-intro-copy">仅对 Codex 主控的工作回合生效。手动授权优先。</p>
        <span className="lp-intro-summary" aria-live="polite" data-testid="lp-summary-counts">
          单独配置 · {pinnedCount} 个项目 · {Object.keys(config.botOverrides).length} 位机器人
        </span>
      </div>

      {saveError && <p role="alert">{saveError}</p>}
      {!saveError && statusMessage && (
        <div className="lp-status-banner" role="status" aria-live="polite" data-testid="lp-status-banner">
          <IconCheck />
          <span>{statusMessage}</span>
          <button
            type="button"
            className="lp-status-dismiss"
            aria-label="关闭提示"
            onClick={() => setStatusMessage(null)}
          >
            <IconX />
          </button>
        </div>
      )}

      {/* 全局默认 + 当前项目核心控制条 */}
      <section className="lp-control-strip" aria-label="项目默认与当前项目">
        <div className="lp-control-item">
          <div className="lp-control-label">
            <span id="lp-global-default-label">项目默认</span>
          </div>
          <div
            className="settings-seg"
            role="group"
            aria-labelledby="lp-global-default-label"
            data-testid="lp-global-default-seg"
          >
            <button
              type="button"
              className="chip"
              aria-pressed={config.defaultMode === "readonly"}
              onClick={() => updateDefaultMode("readonly")}
              data-testid="lp-global-readonly"
            >
              只读
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={config.defaultMode === "autowrite"}
              onClick={() => updateDefaultMode("autowrite")}
              data-testid="lp-global-autowrite"
            >
              自动读写
            </button>
          </div>
        </div>

        <div className="lp-control-divider" aria-hidden="true" />

        <div className="lp-control-item lp-control-project">
          <div className="lp-control-label">
            <label htmlFor={projectSelectId}>当前项目</label>
          </div>
          <select
            id={projectSelectId}
            className="field lp-project-select"
            title={activeProject?.path}
            value={effectiveProjectId}
            disabled={!projects.length}
            onChange={(e) => selectProject(e.target.value)}
            aria-label="选择当前预览与配置的项目"
            data-testid="lp-project-select"
          >
            {!projects.length && <option value="">暂无项目</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </section>

      {/* 主体双栏：左栏设置 / 右栏即时权限预览与工作流程 */}
      <div className="lp-workspace">
        {/* 左栏 */}
        <div className="lp-left">
          <nav className="lp-tabs" role="tablist" aria-label="权限配置视图" onKeyDown={handleTabsKeyDown}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "rules"}
              aria-controls="lp-panel-rules"
              tabIndex={activeTab === "rules" ? 0 : -1}
              id="lp-tab-rules"
              data-testid="lp-tab-rules"
              onClick={() => switchLeftTab("rules")}
            >
              <IconShield />
              <span>权限设置</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "projects"}
              aria-controls="lp-panel-projects"
              tabIndex={activeTab === "projects" ? 0 : -1}
              id="lp-tab-projects"
              data-testid="lp-tab-projects"
              onClick={() => switchLeftTab("projects")}
            >
              <IconFolder />
              <span>项目</span>
              <span className="lp-tab-count" data-testid="lp-projects-count">
                {projects.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "bots"}
              aria-controls="lp-panel-bots"
              tabIndex={activeTab === "bots" ? 0 : -1}
              id="lp-tab-bots"
              data-testid="lp-tab-bots"
              onClick={() => switchLeftTab("bots")}
            >
              <IconAgent />
              <span>机器人</span>
              <span className="lp-tab-count" data-testid="lp-bots-count">
                {bots.length}
              </span>
            </button>
          </nav>
          <button type="button" className="lp-jump-result" onClick={revealResult} data-testid="lp-jump-result">
            <span>{SOURCE_META[source].short} · {currentOutcome.label}</span><span>查看预览 <IconChevronRight /></span>
          </button>

          {/* 页签 1：当前项目与适用范围 */}
          {activeTab === "rules" && (
            <div
              id="lp-panel-rules"
              role="tabpanel"
              aria-labelledby="lp-tab-rules"
              className="lp-panel"
              data-testid="lp-panel-rules"
            >
              {activeProject ? (
                <SettingCard
                  ariaLabel="当前项目读写策略"
                  testId="lp-current-project-card"
                >
                  <SettingField
                    label="单独配置"
                    htmlFor={overrideSwitchId}
                    hint={<span data-testid="lp-current-source-pill">
                      {resolvedCurrent.isPinned
                        ? resolvedCurrent.sameAsDefault
                          ? <span data-testid="lp-same-default-note">与项目默认相同，修改默认值时仍保持此值。</span>
                          : `本项目${MODE_LABEL[resolvedCurrent.effectiveMode]}，优先于项目默认`
                        : resolvedCurrent.override
                          ? `跟随项目默认（${MODE_LABEL[config.defaultMode]}），已保留旧值`
                          : `跟随项目默认（${MODE_LABEL[config.defaultMode]}）`}
                    </span>}
                    testId="lp-override-field"
                  >
                    <div className="lp-inline-controls">
                      {resolvedCurrent.override && (
                        confirmRemoveId === activeProject.id ? (
                          <span className="lp-confirm-inline">
                            <button
                              type="button"
                              className="btn-ghost small soft-danger"
                              onClick={() => removeProjectOverride(activeProject.id)}
                              data-testid="lp-current-remove-confirm"
                            >
                              确认移除
                            </button>
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => setConfirmRemoveId(null)}
                            >
                              取消
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="link-btn lp-remove-link"
                            onClick={() => setConfirmRemoveId(activeProject.id)}
                            data-testid="lp-current-remove-btn"
                          >
                            移除配置
                          </button>
                        )
                      )}
                      <SettingSwitch
                        id={overrideSwitchId}
                        checked={resolvedCurrent.isPinned}
                        ariaLabel={`启用 ${activeProject.name} 的单独配置`}
                        testId="lp-current-override-switch"
                        onChange={(checked) => upsertProjectOverride(activeProject.id, checked)}
                      />
                    </div>
                  </SettingField>

                  <div className="settings-card-row lp-mode-row">
                    <div
                      className="lp-mode-grid" onKeyDown={changeRadio}
                      role="radiogroup"
                      aria-label={`${activeProject.name} 读写模式`}
                    >
                      <button
                        type="button"
                        role="radio"
                        tabIndex={resolvedCurrent.effectiveMode === "readonly" ? 0 : -1}
                        aria-checked={resolvedCurrent.effectiveMode === "readonly"}
                        className={`lp-mode-card${resolvedCurrent.effectiveMode === "readonly" ? " is-selected" : ""}`}
                        onClick={() => upsertProjectOverride(activeProject.id, true, "readonly")}
                        data-testid="lp-mode-readonly"
                      >
                        <span className="lp-mode-head">
                          <span className="lp-mode-ico">
                            <IconEye />
                          </span>
                          <strong>只读</strong>
                          <span className="lp-radio-dot" aria-hidden="true" />
                        </span>
                        <span className="lp-mode-desc">改文件交给执行卡</span>
                      </button>

                      <button
                        type="button"
                        role="radio"
                        tabIndex={resolvedCurrent.effectiveMode === "autowrite" ? 0 : -1}
                        aria-checked={resolvedCurrent.effectiveMode === "autowrite"}
                        className={`lp-mode-card${resolvedCurrent.effectiveMode === "autowrite" ? " is-selected is-write" : ""}`}
                        onClick={() => upsertProjectOverride(activeProject.id, true, "autowrite")}
                        data-testid="lp-mode-autowrite"
                      >
                        <span className="lp-mode-head">
                          <span className="lp-mode-ico">
                            <IconEdit />
                          </span>
                          <strong>自动读写</strong>
                          <span className="lp-radio-dot" aria-hidden="true" />
                        </span>
                        <span className="lp-mode-desc">改文件无需逐次确认</span>
                      </button>
                    </div>
                  </div>
                </SettingCard>
              ) : (
                <SettingCard title="当前项目读写策略" ariaLabel="当前项目读写策略">
                  <div className="lp-empty-box">暂无本地项目。</div>
                </SettingCard>
              )}

              {/* 适用范围 */}
              <SettingCard
                title="适用范围"
                ariaLabel="适用范围与继承规则"
                extra={<button type="button" className="link-btn primary lp-open-bots" onClick={() => switchLeftTab("bots")} data-testid="lp-jump-bots-btn">查看机器人 <IconChevronRight /></button>}
                testId="lp-sources-card"
              >
                {(["me", "direct", "ticket", "child"] as const).map((kind) => {
                  const meta = SOURCE_META[kind];
                  const canWrite = (kind === "direct" ? directPolicy.mode : resolvedCurrent.effectiveMode) === "autowrite" && meta.inherits;
                  const active = source === kind;
                  return (
                    <div key={kind} className={`lp-source-wrap${active ? " is-active" : ""}`}>
                      <button
                        type="button"
                        className="lp-source-row"
                        aria-pressed={active}
                        onClick={() => { selectSourceAndResetStep(kind); revealResult(); }}
                        data-testid={`lp-source-${kind}`}
                      >
                        <span className={`lp-source-ico${active ? " is-active" : ""}`} aria-hidden="true">
                          {kind === "me" ? (
                            <IconUser />
                          ) : kind === "direct" ? (
                            <IconAgent />
                          ) : kind === "ticket" ? (
                            <IconPlan />
                          ) : (
                            <IconWorktree />
                          )}
                        </span>
                        <span className="lp-source-text">
                          <strong>{meta.title}</strong>
                          <small>{kind === "direct" ? `当前预览 · ${directPolicy.label}` : meta.desc}</small>
                        </span>
                        <span className={`lp-perm-badge${canWrite ? " is-write" : ""}`}>
                          {canWrite ? "自动读写" : "只读"}
                        </span>
                        <span className="lp-row-arrow" aria-hidden="true">
                          <IconChevronRight />
                        </span>
                      </button>
                    </div>
                  );
                })}
              </SettingCard>

              {/* 低打扰折叠保护规则 */}
              <details className="lp-protect" data-testid="lp-protect-details">
                <summary>
                  <span className="lp-protect-lead">
                    <IconShield />
                    <span>为什么有时会切回只读？</span>
                  </span>
                  <span className="lp-protect-chevron" aria-hidden="true">
                    <IconChevronDown />
                  </span>
                </summary>
                <ul className="lp-protect-list">
                  <li>每轮开始前先检查工作树和交付状态。只问本条、系统通知、验收和等待期间只读。</li>
                  <li>主控派出可写执行卡后，需等主控本轮结束、后台写入停止并确认切回只读，执行卡才会启动。</li>
                  <li>你再次交代工作且没有冲突时，主控才能写入。切换设置不会改变正在运行的回合。</li>
                  <li>这些设置仅管理工作区文件。机器人仍需有带队资格，不支持切换权限的渠道保持只读。</li>
                </ul>
              </details>
            </div>
          )}

          {/* 页签 2：按项目配置（参照现有「接单范围」紧凑行结构） */}
          {activeTab === "projects" && (
            <div
              id="lp-panel-projects"
              role="tabpanel"
              aria-labelledby="lp-tab-projects"
              className="lp-panel"
              data-testid="lp-panel-projects"
            >
              <div className="lp-sub-toolbar">
                <div className="settings-seg" role="group" aria-label="筛选项目配置" data-testid="lp-project-filter-seg">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={projectFilter === "all"}
                    onClick={() => setProjectFilter("all")}
                    data-testid="lp-filter-all"
                  >
                    全部 ({projects.length})
                  </button>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={projectFilter === "override"}
                    onClick={() => setProjectFilter("override")}
                    data-testid="lp-filter-override"
                  >
                    单独配置 ({pinnedCount})
                  </button>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={projectFilter === "default"}
                    onClick={() => setProjectFilter("default")}
                    data-testid="lp-filter-default"
                  >
                    跟随默认 ({Math.max(0, projects.length - pinnedCount)})
                  </button>
                </div>

                <button
                  type="button"
                  className="btn-ghost small lp-action-icon-btn"
                  disabled={!unconfiguredProjects.length || addingProject}
                  onClick={openAddProjectForm}
                  data-testid="lp-add-project-override-btn"
                >
                  <IconPlus />
                  <span>添加配置</span>
                </button>
              </div>

              {addingProject && unconfiguredProjects.length > 0 && (
                <div className="lp-inline-add-card" data-testid="lp-add-project-form">
                  <div className="lp-inline-add-head">
                    <strong>新增项目单独配置</strong>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setAddingProject(false)}
                    >
                      取消
                    </button>
                  </div>
                  <div className="lp-inline-add-fields">
                    <select
                      className="field"
                      value={addDraftProjectId}
                      aria-label="选择要单独配置的项目"
                      onChange={(e) => setAddDraftProjectId(e.target.value)}
                      data-testid="lp-add-project-select"
                    >
                      {unconfiguredProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <div className="settings-seg" role="group" aria-label="选择新项目的固定权限">
                      <button
                        type="button"
                        className="chip"
                        aria-pressed={addDraftMode === "readonly"}
                        onClick={() => setAddDraftMode("readonly")}
                        data-testid="lp-add-mode-readonly"
                      >
                        只读
                      </button>
                      <button
                        type="button"
                        className="chip"
                        aria-pressed={addDraftMode === "autowrite"}
                        onClick={() => setAddDraftMode("autowrite")}
                        data-testid="lp-add-mode-autowrite"
                      >
                        自动读写
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn-primary small"
                      onClick={confirmAddProject}
                      data-testid="lp-add-project-confirm"
                    >
                      添加并启用
                    </button>
                  </div>
                  <p className="settings-hint">
                    即使与项目默认相同，单独设置的值也会保留。
                  </p>
                </div>
              )}

              <SettingCard
                ariaLabel="按项目读写配置"
                testId="lp-projects-list-card"
              >
                {!visibleProjects.length ? (
                  <div className="lp-empty-box">
                    <p>当前筛选下没有匹配的项目。</p>
                    {projectFilter !== "all" && (
                      <button
                        type="button"
                        className="btn-ghost small"
                        onClick={() => setProjectFilter("all")}
                      >
                        显示全部项目
                      </button>
                    )}
                  </div>
                ) : (
                  visibleProjects.map((proj) => {
                    const res = resolveProjectPolicy(config, proj.id);
                    const isSelected = effectiveProjectId === proj.id;
                    const isEditing = editingProjectId === proj.id;
                    const isWrite = res.effectiveMode === "autowrite";
                    const fixedCount = intake.filter((r) => r.projectId === proj.id).length;

                    return (
                      <div
                        key={proj.id}
                        className={`lp-proj-item${isSelected ? " is-current" : ""}${isEditing ? " is-editing" : ""}`}
                        data-testid={`lp-proj-row-${proj.id}`}
                      >
                        {/* 参照现有「接单范围」：紧凑开关 + 项目名/状态 + 生效胶囊 + 配置按钮 */}
                        <div className="lp-proj-row">
                          <div className="lp-proj-left">
                            <SettingSwitch
                              checked={res.isPinned}
                              ariaLabel={`启用 ${proj.name} 的单独配置`}
                              testId={`lp-proj-switch-${proj.id}`}
                              onChange={(checked) => {
                                upsertProjectOverride(proj.id, checked);
                                selectProject(proj.id);
                              }}
                            />
                            <button
                              type="button"
                              className="lp-proj-meta"
                              aria-pressed={isSelected}
                              title={proj.path}
                              onClick={() => { selectProject(proj.id); revealResult(); }}
                              data-testid={`lp-proj-select-${proj.id}`}
                            >
                              <span className="lp-proj-name-line">
                                <strong>{proj.name}</strong>
                                {isSelected && <span className="lp-current-dot" aria-label="当前预览" />}
                                {!res.isPinned && res.override && (
                                  <span className="lp-muted-tag">已停用单独配置</span>
                                )}
                              </span>
                              <span className="lp-proj-sub" title={proj.path}>
                                {res.statusLabel}
                                {fixedCount > 0 ? ` · ${fixedCount} 条固定接单` : ""}
                              </span>
                            </button>
                          </div>

                          <div className="lp-proj-right">
                            <span
                              className={`lp-perm-badge${isWrite ? " is-write" : ""}`}
                              data-testid={`lp-proj-mode-${proj.id}`}
                            >
                              {isWrite ? <IconEdit /> : <IconLock />}
                              <span>{MODE_LABEL[res.effectiveMode]}</span>
                            </span>
                            <button
                              type="button"
                              className={`btn-ghost small lp-tune-btn${isEditing ? " is-open" : ""}`}
                              aria-expanded={isEditing}
                              aria-label={`配置 ${proj.name}`}
                              onClick={() => {
                                selectProject(proj.id);
                                setAddingProject(false);
                                setConfirmRemoveId(null);
                                setEditingProjectId(isEditing ? null : proj.id);
                              }}
                              data-testid={`lp-proj-config-${proj.id}`}
                            >
                              <span>{isEditing ? "收起" : "配置"}</span>
                              {isEditing ? <IconChevronDown /> : <IconChevronRight />}
                            </button>
                          </div>
                        </div>

                        {/* 行内平滑展开配置区（不遮挡右侧即时预览） */}
                        {isEditing && (
                          <div className="lp-proj-drawer" data-testid={`lp-proj-editor-${proj.id}`}>
                            <div className="lp-proj-drawer-row">
                              <div className="lp-proj-drawer-label">
                                <strong>项目固定模式</strong>
                                <span>
                                  {res.isPinned
                                    ? res.sameAsDefault
                                      ? "与项目默认相同，修改默认值时仍保持此值。"
                                      : "已启用单独配置，优先于项目默认。"
                                    : res.override
                                      ? `已保留「${MODE_LABEL[res.override.mode]}」。选择模式会重新启用。`
                                      : "选择任意模式即启用本项目的单独配置。"}
                                </span>
                              </div>
                              <div className="settings-seg" role="group" aria-label={`${proj.name} 固定权限`}>
                                <button
                                  type="button"
                                  className="chip"
                                  aria-pressed={(res.override?.mode ?? res.effectiveMode) === "readonly" && res.isPinned}
                                  onClick={() => upsertProjectOverride(proj.id, true, "readonly")}
                                  data-testid={`lp-proj-set-readonly-${proj.id}`}
                                >
                                  固定只读
                                </button>
                                <button
                                  type="button"
                                  className="chip"
                                  aria-pressed={(res.override?.mode ?? res.effectiveMode) === "autowrite" && res.isPinned}
                                  onClick={() => upsertProjectOverride(proj.id, true, "autowrite")}
                                  data-testid={`lp-proj-set-autowrite-${proj.id}`}
                                >
                                  固定自动读写
                                </button>
                              </div>
                            </div>

                            <div className="lp-proj-drawer-foot">
                              <code className="lp-proj-path" title={proj.path}>
                                {proj.path}
                              </code>
                              <div className="lp-proj-drawer-actions">
                                {res.override && (
                                  confirmRemoveId === proj.id ? (
                                    <>
                                      <button
                                        type="button"
                                        className="btn-ghost small soft-danger"
                                        onClick={() => removeProjectOverride(proj.id)}
                                        data-testid={`lp-proj-remove-confirm-${proj.id}`}
                                      >
                                        确认移除
                                      </button>
                                      <button
                                        type="button"
                                        className="link-btn"
                                        onClick={() => setConfirmRemoveId(null)}
                                      >
                                        取消
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn-ghost small soft-danger lp-action-icon-btn"
                                      onClick={() => setConfirmRemoveId(proj.id)}
                                      data-testid={`lp-proj-remove-${proj.id}`}
                                    >
                                      <IconTrash />
                                      <span>移除配置</span>
                                    </button>
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </SettingCard>
            </div>
          )}

          {/* 页签 3：机器人名单与真实固定接单对比 */}
          {activeTab === "bots" && (
            <div
              id="lp-panel-bots"
              role="tabpanel"
              aria-labelledby="lp-tab-bots"
              className="lp-panel"
              data-testid="lp-panel-bots"
            >
              <div className="lp-bot-default">
                <strong><IconPeople />机器人默认</strong>
                <div className="settings-seg" role="group" aria-label="机器人默认权限">
                  {(["project", "readonly", "autowrite"] as const).map(mode => (
                    <button key={mode} className="chip" type="button" aria-pressed={config.botDefault === mode}
                      data-testid={`lp-bot-default-${mode}`}
                      onClick={() => { setConfig(prev => ({ ...prev, botDefault: mode })); setStatusMessage(null); }}>
                      {mode === "project" ? "跟随项目" : MODE_LABEL[mode]}
                    </button>
                  ))}
                </div>
                <p>仅对亲自委托生效，适用于机器人工作范围内的所有项目。单独配置优先。「自动读写」可覆盖项目只读。</p>
              </div>

              {/* 当前项目的真实固定接单规则对比卡片 */}
              {projectIntakeRules.length > 0 && (
                <div className="lp-intake-compare" data-testid="lp-intake-compare-card">
                  <div className="lp-intake-compare-head">
                    <strong>{activeProject?.name} · 固定接单</strong>
                    <span className="settings-pill">自动接单只读</span>
                  </div>
                  <div className="lp-intake-rules">
                    {projectIntakeRules.map((rule, idx) => {
                      const ruleBot = bots.find((b) => b.id === rule.botId) ?? null;
                      return (
                        <div key={`${rule.projectId}-${rule.botId}-${idx}`} className="lp-intake-rule-row">
                          <div className="lp-intake-rule-info">
                            {ruleBot ? (
                              <BotAvatar name={ruleBot.name} avatar={ruleBot.avatar} size={22} />
                            ) : (
                              <span className="lp-bot-fallback-dot"><IconAgent /></span>
                            )}
                            <span className="lp-intake-rule-text">
                              <b>{ruleBot?.name ?? "未载入接单人"}</b>
                              <small>
                                {rule.board} <IconBranch /> {rule.branch || "当前分支"}
                              </small>
                            </span>
                          </div>
                          {ruleBot && (
                            <div className="lp-intake-rule-actions">
                              <button
                                type="button"
                                className={`btn-ghost small${selectedBotId === ruleBot.id && source === "direct" ? " primary" : ""}`}
                                onClick={() => {
                                  setSelectedBotId(ruleBot.id);
                                  selectSourceAndResetStep("direct");
                                }}
                                data-testid={`lp-compare-direct-${ruleBot.id}`}
                              >
                                亲自委托
                              </button>
                              <button
                                type="button"
                                className={`btn-ghost small${selectedBotId === ruleBot.id && source === "ticket" ? " primary" : ""}`}
                                onClick={() => {
                                  setSelectedBotId(ruleBot.id);
                                  selectSourceAndResetStep("ticket");
                                }}
                                data-testid={`lp-compare-ticket-${ruleBot.id}`}
                              >
                                自动接单
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 搜索 + 来源对比 + 固定接单过滤 */}
              {bots.length > 0 && (
                <div className="lp-bots-toolbar">
                  <div className="lp-search-box">
                    <IconSearch />
                    <input
                      id={botSearchId}
                      type="search"
                      value={botSearch}
                      onChange={(e) => setBotSearch(e.target.value)}
                      placeholder="搜索机器人…"
                      aria-label="搜索机器人"
                      autoComplete="off"
                      data-testid="lp-bot-search"
                    />
                    {botSearch && (
                      <button
                        type="button"
                        className="lp-search-clear"
                        aria-label="清空机器人搜索"
                        onClick={() => setBotSearch("")}
                      >
                        <IconX />
                      </button>
                    )}
                  </div>

                  <div className="settings-seg" role="group" aria-label="选择机器人带队来源" data-testid="lp-bot-source-seg">
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={source === "direct"}
                      onClick={() => selectSourceAndResetStep("direct")}
                      data-testid="lp-bot-source-direct"
                    >
                      亲自委托
                    </button>
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={source === "ticket"}
                      onClick={() => selectSourceAndResetStep("ticket")}
                      data-testid="lp-bot-source-ticket"
                    >
                      自动接单
                    </button>
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={source === "child"}
                      onClick={() => selectSourceAndResetStep("child")}
                      data-testid="lp-bot-source-child"
                    >
                      下级主控
                    </button>
                  </div>
                </div>
              )}

              <SettingCard
                title={`本机机器人 (${filteredBots.length}/${bots.length})`}
                ariaLabel="本机机器人名单"
                testId="lp-bots-list-card"
                extra={
                  bots.length > 0 ? (
                    <button
                      type="button"
                      className={`lp-filter-toggle${fixedOnly ? " is-active" : ""}`}
                      aria-pressed={fixedOnly}
                      onClick={() => setFixedOnly((v) => !v)}
                      data-testid="lp-bot-fixed-only"
                    >
                      只看固定接单 ({fixedBotCountForProject})
                    </button>
                  ) : undefined
                }
              >
                {!bots.length ? (
                  <div className="lp-empty-box" data-testid="lp-bots-empty">
                    <span className="lp-empty-ico"><IconAgent /></span>
                    <strong>未载入机器人名单</strong>
                    <p>可以根据通用规则预览带队权限。</p>
                  </div>
                ) : !filteredBots.length ? (
                  <div className="lp-empty-box" data-testid="lp-bots-no-match">
                    <p>没有符合筛选条件的机器人。</p>
                    <button
                      type="button"
                      className="btn-ghost small"
                      onClick={() => {
                        setBotSearch("");
                        setFixedOnly(false);
                      }}
                    >
                      清空筛选
                    </button>
                  </div>
                ) : (
                  filteredBots.map((bot) => {
                    const selected = bot.id === selectedBotId && source !== "me";
                    const inProject = effectiveProjectId ? bot.projects.includes(effectiveProjectId) : true;
                    const botFixedRules = getBotIntakeRules(bot, effectiveProjectId);
                    const isFixed = isBotFixedForProject(bot, effectiveProjectId);
                    const outcome = evaluateOutcome(
                      bot,
                      source === "me" ? "direct" : source,
                      currentStep,
                      effectiveProjectId,
                      resolvedCurrent.effectiveMode,
                    );

                    const metaParts: string[] = [];
                    if (!bot.enabled) {
                      metaParts.push("已停用");
                    } else if (!inProject) {
                      metaParts.push("不在当前项目范围");
                    } else {
                      metaParts.push("范围内");
                    }
                    if (botFixedRules.length > 0) {
                      metaParts.push(botFixedRules.map((r) => r.board).join("、"));
                    } else if (isFixed) {
                      metaParts.push("本项目固定接单");
                    } else if (bot.intake) {
                      metaParts.push("可接单");
                    } else {
                      metaParts.push("接单关闭");
                    }

                    return (
                      <div key={bot.id} className={`lp-bot-entry${selected ? " is-selected" : ""}`}>
                      <button
                        type="button"
                        className={`lp-bot-row${selected ? " is-selected" : ""}${!bot.enabled ? " is-disabled" : ""}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedBotId(bot.id);
                          if (source === "me") selectSourceAndResetStep("direct");
                          revealResult();
                        }}
                        data-testid={`lp-bot-row-${bot.id}`}
                      >
                        <BotAvatar name={bot.name} avatar={bot.avatar} size={28} />
                        <span className="lp-bot-info">
                          <span className="lp-bot-name-line">
                            <strong>{bot.name}</strong>
                            {!bot.enabled && <span className="lp-muted-tag">已停用</span>}
                            {bot.enabled && isFixed && (
                              <span className="settings-pill brand">固定接单</span>
                            )}
                          </span>
                          <small>{metaParts.join(" · ")}</small>
                        </span>
                        <span className={`lp-perm-badge is-${outcome.tone}`}>
                          {outcome.label}
                        </span>
                      </button>
                      <select className="field lp-bot-setting" aria-label={`${bot.name} 亲自委托权限`}
                        data-testid={`lp-bot-setting-${bot.id}`} value={config.botOverrides[bot.id] ?? "default"}
                        onChange={event => setBotPermission(bot, event.currentTarget.value)}>
                        <option value="default">跟随默认</option>
                        <option value="readonly">只读</option>
                        <option value="autowrite">自动读写</option>
                      </select>
                      </div>
                    );
                  })
                )}
              </SettingCard>
            </div>
          )}
        </div>

        {/* 右栏：即时权限预览与工作流程 */}
        <aside className="lp-right" ref={preview} tabIndex={-1} aria-label="即时权限预览" data-testid="lp-preview-pane">
          <div className="lp-preview-card">
            <div className="lp-preview-head">
              <div className="lp-preview-title-wrap">
                <button type="button" className="link-btn primary lp-return" onClick={returnToControls} data-testid="lp-return">返回</button>
                <h3>权限预览</h3>
                <span className="settings-pill brand" data-testid="lp-preview-origin-badge">
                  {SOURCE_META[source].short}
                </span>
              </div>
              {source !== "me" && bots.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost small"
                  ref={pickerButton} aria-expanded={quickPickerOpen}
                  onClick={() => {
                    setQuickPickerOpen((v) => !v);
                    setQuickPickerSearch("");
                  }}
                  data-testid="lp-switch-bot-btn"
                >
                  {quickPickerOpen ? "收起名单" : "换个机器人"}
                </button>
              )}
            </div>

            {/* 轻量内联机器人快速切换器（无弹窗遮挡，防裁切） */}
            {quickPickerOpen && source !== "me" && bots.length > 0 && (
              <div className="lp-quick-picker" data-testid="lp-quick-bot-picker">
                <div className="lp-search-box lp-quick-search">
                  <IconSearch />
                  <input
                    ref={quickPickerInputRef}
                    type="search"
                    value={quickPickerSearch}
                    onChange={(e) => setQuickPickerSearch(e.target.value)}
                    placeholder="快速查找预览机器人…"
                    aria-label="快速查找预览机器人"
                    data-testid="lp-quick-bot-search"
                  />
                  {quickPickerSearch && (
                    <button
                      type="button"
                      className="lp-search-clear"
                      aria-label="清空快速搜索"
                      onClick={() => setQuickPickerSearch("")}
                    >
                      <IconX />
                    </button>
                  )}
                </div>
                <div className="lp-quick-picker-list" role="listbox" aria-label="选择预览机器人">
                  {!quickPickerBots.length ? (
                    <div className="lp-quick-empty">没有匹配的机器人</div>
                  ) : (
                    quickPickerBots.map((bot) => {
                      const active = bot.id === selectedBotId;
                      return (
                        <button
                          key={bot.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`lp-quick-item${active ? " is-selected" : ""}${!bot.enabled ? " is-disabled" : ""}`}
                          onClick={() => {
                            setSelectedBotId(bot.id);
                            setBotSearch("");
                            setFixedOnly(false);
                            closePicker();
                          }}
                          data-testid={`lp-quick-bot-${bot.id}`}
                        >
                          <BotAvatar name={bot.name} avatar={bot.avatar} size={22} />
                          <span className="lp-quick-name">{bot.name}</span>
                          {!bot.enabled && <span className="lp-muted-tag">停用</span>}
                          {active && <span className="lp-quick-check"><IconCheck /></span>}
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="lp-quick-picker-foot">
                  <span>仅切换预览</span>
                  <button
                    type="button"
                    className="link-btn primary"
                    onClick={() => {
                      setQuickPickerOpen(false);
                      switchLeftTab("bots");
                    }}
                  >
                    打开完整名单 <IconChevronRight />
                  </button>
                </div>
              </div>
            )}

            {/* 策略生效路径追踪 */}
            <div className="lp-trace-bar" data-testid="lp-policy-trace">
              <span className="lp-trace-step">
                {source === "direct" && activeBot && config.botOverrides[activeBot.id]
                  ? <>机器人默认 <b>{config.botDefault === "project" ? "跟随项目" : MODE_LABEL[config.botDefault]}</b></>
                  : <>{source === "me" ? "项目默认" : "当前项目"} <b>{MODE_LABEL[source === "me" ? config.defaultMode : resolvedCurrent.effectiveMode]}</b></>}
              </span>
              <span className="lp-trace-arrow" aria-hidden="true">
                <IconChevronRight />
              </span>
              <span className="lp-trace-step is-effective">
                {source === "direct" ? directPolicy.label : source === "me" ? (resolvedCurrent.isPinned ? "项目单独配置" : "跟随默认") : SOURCE_META[source].short}{" "}
                <b>{source === "direct" ? MODE_LABEL[directPolicy.mode] : source === "me" ? MODE_LABEL[resolvedCurrent.effectiveMode] : "固定只读"}</b>
              </span>
            </div>

            {/* 主控 ↔ 项目 直观关系与结果判定 */}
            <div className={`lp-stage-box is-${currentOutcome.tone}`} data-testid="lp-outcome-box">
              <div className="lp-diagram">
                <div className="lp-node">
                  <div className={`lp-node-avatar${source !== "me" && activeBot && !activeBot.enabled ? " is-off" : ""}`}>
                    {source === "me" ? (
                      <span className="lp-user-badge"><IconUser /></span>
                    ) : activeBot ? (
                      <BotAvatar name={activeBot.name} avatar={activeBot.avatar} size={38} />
                    ) : (
                      <span className="lp-user-badge"><IconAgent /></span>
                    )}
                  </div>
                  <span className="lp-node-name" data-testid="lp-preview-actor">
                    {source === "me" ? "我的主控" : activeBot?.name ?? "任意机器人"}
                  </span>
                </div>

                <div className={`lp-link is-${currentOutcome.tone}`}>
                  <span className="lp-link-line" aria-hidden="true" />
                  <span className="lp-outcome-pill" data-testid="lp-preview-outcome">
                    {currentOutcome.tone === "write" ? (
                      <IconEdit />
                    ) : currentOutcome.tone === "hold" ? (
                      <IconAlertTriangle />
                    ) : (
                      <IconLock />
                    )}
                    <strong>{currentOutcome.label}</strong>
                  </span>
                  <span className="lp-link-line lp-link-line-end" aria-hidden="true" />
                </div>

                <div className="lp-node">
                  <div className="lp-node-avatar">
                    <span className="lp-folder-badge"><IconFolder /></span>
                  </div>
                  <span className="lp-node-name" data-testid="lp-preview-project">
                    {(activeProject?.name ?? "未选项目").split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).map((part,i) => <span key={i}>{i > 0 && <wbr />}{part}</span>)}
                  </span>
                </div>
              </div>

              <p className="lp-reason" aria-live="polite" aria-atomic="true" data-testid="lp-preview-reason">
                {currentOutcome.reason}
              </p>

              {/* 若该机器人恰好在本项目有固定接单规则，提供一键「亲自委托 vs 自动接单」对比 */}
              {source !== "me" && activeBot && currentBotIsFixed && (
                <div className="lp-quick-compare" data-testid="lp-preview-intake-compare">
                  <span>
                    {currentBotIntakeRules.length > 0
                      ? currentBotIntakeRules.map((r) => `${r.board} · ${r.branch || "默认分支"}`).join("、")
                      : "此机器人为本项目固定接单主控"}
                  </span>
                  <button
                    type="button"
                    className="link-btn primary"
                    onClick={() => selectSourceAndResetStep(source === "ticket" ? "direct" : "ticket")}
                    data-testid="lp-toggle-intake-compare"
                  >
                    {source === "ticket" ? "对比亲自委托" : "对比自动接单"}
                  </button>
                </div>
              )}
            </div>

            {/* 工作流程 / 特殊情况模拟器 */}
            <div className="lp-sim-section">
              <div className="lp-sim-head">
                <h4 id="lp-sim-heading">模拟场景</h4>
                <div className="settings-seg" role="group" aria-label="切换模拟场景分组">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={scenarioGroup === "flow"}
                    onClick={() => {
                      setScenarioGroup("flow");
                      setStageIndex(0);
                    }}
                    data-testid="lp-group-flow"
                  >
                    工作流程
                  </button>
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={scenarioGroup === "other"}
                    onClick={() => {
                      setScenarioGroup("other");
                      setStageIndex(0);
                    }}
                    data-testid="lp-group-other"
                  >
                    特殊情况
                  </button>
                </div>
              </div>

              <div className="lp-timeline" role="group" aria-labelledby="lp-sim-heading" data-testid="lp-stages-list">
                {activeSteps.map((step, index) => {
                  const selected = stageIndex === index;
                  const stepOutcome = evaluateOutcome(
                    activeBot,
                    source,
                    step,
                    effectiveProjectId,
                    resolvedCurrent.effectiveMode,
                  );
                  return (
                    <button
                      key={step.id}
                      type="button"
                      className={`lp-stage-row${selected ? " is-selected" : ""}${scenarioGroup === "other" ? " is-special" : ""}`}
                      aria-pressed={selected}
                      onClick={() => setStageIndex(index)}
                      data-testid={`lp-stage-${step.id}`}
                    >
                      {scenarioGroup === "flow" ? (
                        <span className="lp-timeline-dot" aria-hidden="true" />
                      ) : (
                        <span className="lp-special-ico" aria-hidden="true">
                          {step.id === "ask" ? (
                            <IconRead />
                          ) : step.id === "blocked" ? (
                            <IconAlertTriangle />
                          ) : step.id === "submitted" ? (
                            <IconCheck />
                          ) : (
                            <IconClock />
                          )}
                        </span>
                      )}
                      <span className="lp-stage-label">{stepDisplayLabel(step)}</span>
                      <span className={`lp-stage-tag is-${stepOutcome.tone}`}>
                        {stepOutcome.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 底部说明 */}
            <div className="lp-preview-foot" data-testid="lp-preview-footnote">
              <IconShield />
              <span>
                {!bots.length && source !== "me"
                  ? "未载入机器人名单，当前按通用规则预览，不代表已授予机器人权限。"
                  : isDirty
                    ? "当前预览包含未保存的设置。"
                    : !SOURCE_META[source].inherits
                      ? "机器人权限只在你亲自委托时生效。"
                      : "这里只管项目文件。联网、Git 提交和验收另有规则。"}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
