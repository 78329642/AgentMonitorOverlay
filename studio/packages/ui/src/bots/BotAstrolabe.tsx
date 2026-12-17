import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BOT_ITEM_STATUS_LABEL,
  BOT_SKILL_LIMIT,
  botItemClosed,
  supportsBotRuntime,
  type BotItem,
  type BotSkillCatalog,
  type BotSkillChoice,
  type BotSkillRef,
  type BotSuggestion,
  type DutyItem,
  type ModelProfile,
  type StudioBot,
  type Workspace,
} from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useActiveSkin, type SkinBotAstrolabeStyle } from "../lib/skin.js";
import { readStoredJson, writeStoredJson } from "../lib/stored.js";
import { BotAvatar } from "./BotAvatar.js";
import "./botAstrolabe.css";

export type AstrolabeProps = {
  link: HostLink;
  bot: StudioBot;
  profiles: readonly ModelProfile[];
  workspaces: readonly Workspace[];
  onSaved(saved: StudioBot): void;
  onBusy?(busy: boolean): void;
  onAutoSaveStatus?(status: { state: "idle" | "saving" | "saved" | "error"; text: string }): void;
};

type RightTab = "vault" | "mounted" | "mind" | "duty" | "gear";
type SourceFilter = "all" | "project" | "plugin" | "global";
type DragPayload = { skill: BotSkillRef; from: "vault" | "sky" };

const dormantKey = (botId: string) => `amo.bot.astrolabe.dormant.v1.${botId}`;
const message = (err: unknown) => err instanceof Error ? err.message : String(err);

function readDormant(botId: string): BotSkillRef[] {
  const raw = readStoredJson(dormantKey(botId));
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is BotSkillRef =>
    !!row && typeof row === "object"
    && typeof row.id === "string" && typeof row.name === "string"
    && (row.source === "global" || row.source === "project" || row.source === "plugin")
    && typeof row.label === "string",
  );
}

function writeDormant(botId: string, rows: BotSkillRef[]): void {
  writeStoredJson(dormantKey(botId), rows);
}

function gemColor(source: BotSkillRef["source"]): string {
  return source === "project" ? "var(--astro-gold)" : source === "plugin" ? "var(--astro-purple)" : "var(--astro-cyan)";
}

function gemHex(source: BotSkillRef["source"], light: boolean): string {
  if (source === "project") return light ? "#c67a0c" : "#f6c76e";
  if (source === "plugin") return light ? "#7c3aed" : "#c59bff";
  return light ? "#0d9488" : "#67f0dc";
}

function sourceLabel(source: BotSkillRef["source"]): string {
  return source === "project" ? "项目" : source === "plugin" ? "插件" : "全局";
}

function SourceGlyph({ source }: { source: BotSkillRef["source"] }) {
  if (source === "project") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 1.5L13.5 8L8 14.5L2.5 8Z" />
        <circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (source === "plugin") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <path d="M8 1.8v3.2M8 11v3.2M1.8 8H5M11 8h3.2M3.6 3.6l2.2 2.2M10.2 10.2l2.2 2.2M12.4 3.6l-2.2 2.2M5.8 10.2l-2.2 2.2" />
        <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5C9.8 4.6 9.8 11.4 8 13.5M8 2.5C6.2 4.6 6.2 11.4 8 13.5M2.7 8h10.6" />
    </svg>
  );
}

function AstroRingsSvg({ edition }: { edition: SkinBotAstrolabeStyle }) {
  const ticks = useMemo(() => {
    const count = edition === "prism" ? 72 : 60;
    const majorEvery = edition === "prism" ? 6 : 5;
    const r1 = edition === "prism" ? 240 : 250;
    const r2 = edition === "prism" ? 248 : 260;
    return Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2;
      const major = i % majorEvery === 0;
      const len = major ? r2 : r1 + (r2 - r1) * 0.48;
      return {
        x1: +(300 + Math.cos(a) * r1).toFixed(1),
        y1: +(300 + Math.sin(a) * r1).toFixed(1),
        x2: +(300 + Math.cos(a) * len).toFixed(1),
        y2: +(300 + Math.sin(a) * len).toFixed(1),
        major,
      };
    });
  }, [edition]);

  if (edition === "constellation") {
    return (
      <svg className="astro-svg" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <circle cx="145" cy="190" r="96" fill="none" stroke="var(--astro-gold)" strokeWidth="0.6" strokeDasharray="2 8" opacity="0.22" />
        <circle cx="455" cy="190" r="96" fill="none" stroke="var(--astro-purple)" strokeWidth="0.6" strokeDasharray="2 8" opacity="0.22" />
        <circle cx="300" cy="450" r="102" fill="none" stroke="var(--astro-cyan)" strokeWidth="0.6" strokeDasharray="2 8" opacity="0.22" />
        <text x="145" y="76" textAnchor="middle" fill="var(--astro-gold)" fontSize="10.5" letterSpacing="2" opacity="0.78">✦ 项目星群</text>
        <text x="455" y="76" textAnchor="middle" fill="var(--astro-purple)" fontSize="10.5" letterSpacing="2" opacity="0.78">✦ 插件星群</text>
        <text x="300" y="566" textAnchor="middle" fill="var(--astro-cyan)" fontSize="10.5" letterSpacing="2" opacity="0.78">✦ 全局星群</text>
      </svg>
    );
  }
  if (edition === "prism") {
    return (
      <svg className="astro-svg" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          <linearGradient id="amoPrismRing" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.46" />
            <stop offset="50%" stopColor="var(--astro-line-strong)" stopOpacity="0.2" />
            <stop offset="100%" stopColor="var(--astro-purple)" stopOpacity="0.4" />
          </linearGradient>
        </defs>
        <g className="astro-spin-cw">
          <circle cx="300" cy="300" r="158" fill="none" stroke="url(#amoPrismRing)" strokeWidth="1.15" />
          <circle cx="300" cy="300" r="152" fill="none" stroke="var(--astro-line)" strokeWidth="0.55" opacity="0.7" />
        </g>
        <g className="astro-spin-ccw">
          <circle cx="300" cy="300" r="228" fill="none" stroke="var(--astro-line)" strokeWidth="0.9" strokeDasharray="2 10" />
          {ticks.map((t, i) => (
            <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="var(--astro-line-strong)" strokeWidth={t.major ? 1.05 : 0.6} opacity={t.major ? 0.52 : 0.25} />
          ))}
        </g>
      </svg>
    );
  }
  return (
    <svg className="astro-svg" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <linearGradient id="amoSunRing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--astro-gold)" stopOpacity="0.58" />
          <stop offset="50%" stopColor="var(--primary)" stopOpacity="0.34" />
          <stop offset="100%" stopColor="var(--astro-cyan)" stopOpacity="0.52" />
        </linearGradient>
      </defs>
      <g className="astro-spin-cw">
        <circle cx="300" cy="300" r="144" fill="none" stroke="url(#amoSunRing)" strokeWidth="1.25" />
        <circle cx="300" cy="300" r="136" fill="none" stroke="var(--astro-line)" strokeWidth="0.6" strokeDasharray="3 7" />
        <polygon points="300,149 303.5,157 296.5,157" fill="var(--astro-gold)" opacity="0.82" />
        <polygon points="300,451 303.5,443 296.5,443" fill="var(--astro-cyan)" opacity="0.72" />
      </g>
      <g className="astro-spin-ccw">
        <circle cx="300" cy="300" r="228" fill="none" stroke="var(--astro-line-strong)" strokeWidth="1" strokeDasharray="3 8" />
        <circle cx="300" cy="300" r="250" fill="none" stroke="var(--astro-line)" strokeWidth="0.7" />
        {ticks.map((t, i) => (
          <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="var(--astro-line-strong)" strokeWidth={t.major ? 1.05 : 0.6} opacity={t.major ? 0.52 : 0.25} />
        ))}
      </g>
      <text x="300" y="468" textAnchor="middle" fill="var(--primary)" fontSize="10" letterSpacing="1.5" opacity="0.72">内环 · 生效阳轨</text>
      <text x="300" y="576" textAnchor="middle" fill="var(--text-dim)" fontSize="10" letterSpacing="1.5" opacity="0.62">外环 · 休眠暗轨</text>
    </svg>
  );
}

const DUST_TINTS = ["#dbeafe", "#fef3c7", "#e9d5ff", "#ccfbf1", "#ffffff"];

export function BotAstrolabe({ link, bot, profiles, workspaces, onSaved, onBusy, onAutoSaveStatus }: AstrolabeProps) {
  const skin = useActiveSkin();
  const edition: SkinBotAstrolabeStyle = skin.botStatus.astrolabeStyle ?? "eclipse";

  // Keep latest confirmed server baseline for optimistic locking (expectedSkills / expectedFiles).
  const [serverBot, setServerBot] = useState<StudioBot>(bot);
  const serverBotRef = useRef(bot);
  useEffect(() => {
    if (bot.id !== serverBotRef.current.id) {
      serverBotRef.current = bot;
      setServerBot(bot);
    }
  }, [bot]);

  const [activeSkills, setActiveSkills] = useState<BotSkillRef[]>(() => bot.skills ?? []);
  const [dormantSkills, setDormantSkills] = useState<BotSkillRef[]>(() => {
    const activeIds = new Set((bot.skills ?? []).map((s) => s.id));
    return readDormant(bot.id).filter((s) => !activeIds.has(s.id));
  });
  const [catalog, setCatalog] = useState<BotSkillCatalog>();
  const [shared, setShared] = useState<BotSkillRef[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  const [rightTab, setRightTab] = useState<RightTab>("vault");
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [hideUnavailable, setHideUnavailable] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() => (bot.skills ?? [])[0]?.id ?? null);
  const [justPoppedId, setJustPoppedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const [skyDropOver, setSkyDropOver] = useState(false);
  const [vaultDropOver, setVaultDropOver] = useState(false);

  // Sync dormant skills to localStorage whenever changed
  useEffect(() => {
    writeDormant(bot.id, dormantSkills);
  }, [bot.id, dormantSkills]);

  // Load skill catalog & shared skills
  useEffect(() => {
    let alive = true;
    setCatalogError("");
    void Promise.all([
      call(link, "POST /api/bot-skills/catalog", {}, { profileId: serverBot.profileId, workspaceId: serverBot.workspaceId }),
      call(link, "GET /api/bot-skills/shared"),
    ]).then(([avail, common]) => {
      if (!alive) return;
      setCatalog(avail);
      setShared(common);
      const commonIds = new Set(common.map((s) => s.id));
      setDormantSkills((prev) => prev.filter((s) => !commonIds.has(s.id)));
    }, (err) => {
      if (alive) setCatalogError(message(err));
    });
    return () => { alive = false; };
  }, [link, serverBot.profileId, serverBot.workspaceId, retryCount]);

  // Serialized auto-save queue for activeSkills -> PUT /api/bots/:id
  const saveChain = useRef(Promise.resolve());
  const pendingCount = useRef(0);
  const notifyStatus = useCallback((state: "idle" | "saving" | "saved" | "error", text: string) => {
    onAutoSaveStatus?.({ state, text });
  }, [onAutoSaveStatus]);

  const persistActiveSkills = useCallback((nextSkills: BotSkillRef[], label: string) => {
    pendingCount.current += 1;
    onBusy?.(true);
    setSaveError("");
    notifyStatus("saving", "自动保存中…");
    saveChain.current = saveChain.current.then(async () => {
      const base = serverBotRef.current;
      try {
        const updated = await call(link, "PUT /api/bots/:id", { id: base.id }, {
          changes: { skills: nextSkills },
          expectedFiles: {},
          expectedSkills: { profileId: base.profileId, workspaceId: base.workspaceId, skills: base.skills ?? [] },
        });
        serverBotRef.current = updated;
        setServerBot(updated);
        onSaved(updated);
        notifyStatus("saved", label);
      } catch (err) {
        const msg = message(err);
        setSaveError(msg);
        notifyStatus("error", "保存失败");
      } finally {
        pendingCount.current -= 1;
        if (pendingCount.current === 0) onBusy?.(false);
      }
    });
  }, [link, onBusy, onSaved, notifyStatus]);

  const knownMap = useMemo(() => new Map((catalog?.skills ?? []).map((s) => [s.id, s])), [catalog]);
  const sharedIds = useMemo(() => new Set(shared.map((s) => s.id)), [shared]);

  // Combined mounted stars on Astrolabe
  const mountedStars = useMemo(() => {
    const out: Array<{ skill: BotSkillRef; state: "active" | "dormant"; choice?: BotSkillChoice }> = [];
    const seen = new Set<string>();
    for (const s of activeSkills) {
      if (sharedIds.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ skill: s, state: "active", choice: knownMap.get(s.id) });
    }
    for (const s of dormantSkills) {
      if (sharedIds.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ skill: s, state: "dormant", choice: knownMap.get(s.id) });
    }
    return out;
  }, [activeSkills, dormantSkills, sharedIds, knownMap]);

  const mountedIds = useMemo(() => new Set(mountedStars.map((x) => x.skill.id)), [mountedStars]);

  // Unmounted skills in the 120+ Vault
  const vaultSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (catalog?.skills ?? []).filter((s) => !sharedIds.has(s.id) && !mountedIds.has(s.id));
    return list
      .filter((s) => sourceFilter === "all" || s.source === sourceFilter)
      .filter((s) => !hideUnavailable || !s.unavailable)
      .filter((s) => !q || `${s.name} ${s.label} ${s.description}`.toLowerCase().includes(q))
      .sort((a, b) => Number(!!a.unavailable) - Number(!!b.unavailable));
  }, [catalog, sharedIds, mountedIds, sourceFilter, hideUnavailable, query]);

  const unmountedTotal = useMemo(
    () => (catalog?.skills ?? []).filter((s) => !sharedIds.has(s.id) && !mountedIds.has(s.id)).length,
    [catalog, sharedIds, mountedIds],
  );

  // Ripples ref shared with Canvas animation loop
  const ripplesRef = useRef<Array<{ x: number; y: number; r: number; alpha: number; color: string }>>([]);
  const currentPosRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const skyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const starNodesRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const triggerRippleAt = useCallback((id: string, color: string) => {
    const pos = currentPosRef.current.get(id);
    if (pos) {
      ripplesRef.current.push({ x: pos.x, y: pos.y, r: 9, alpha: 0.92, color });
    } else if (skyRef.current) {
      const rect = skyRef.current.getBoundingClientRect();
      ripplesRef.current.push({ x: rect.width / 2, y: rect.height / 2, r: 16, alpha: 0.88, color });
    }
  }, []);

  const toRef = useCallback((s: BotSkillRef): BotSkillRef => {
    const known = knownMap.get(s.id);
    return { id: s.id, name: known?.name ?? s.name, source: known?.source ?? s.source, label: known?.label ?? s.label };
  }, [knownMap]);

  const isLightMode = () => document.documentElement.dataset.theme === "light"
    || (!document.documentElement.dataset.theme && window.matchMedia?.("(prefers-color-scheme: light)").matches);

  const mountSkill = useCallback((raw: BotSkillRef, mode: "active" | "dormant") => {
    const ref = toRef(raw);
    const choice = knownMap.get(ref.id);
    if (sharedIds.has(ref.id)) return;
    if (mode === "active") {
      if (choice?.unavailable) return;
      if (activeSkills.some((s) => s.id === ref.id)) return;
      if (activeSkills.length >= BOT_SKILL_LIMIT) {
        setSaveError(`最多同时生效 ${BOT_SKILL_LIMIT} 项专属技能，可先将暂不用的技能切为休眠。`);
        return;
      }
      const nextActive = [...activeSkills, ref];
      setActiveSkills(nextActive);
      setDormantSkills((prev) => prev.filter((s) => s.id !== ref.id));
      setSelectedId(ref.id);
      setJustPoppedId(ref.id);
      setTimeout(() => setJustPoppedId((cur) => cur === ref.id ? null : cur), 560);
      triggerRippleAt(ref.id, gemHex(ref.source, isLightMode()));
      persistActiveSkills(nextActive, "已挂载生效");
    } else {
      if (dormantSkills.some((s) => s.id === ref.id)) return;
      setDormantSkills((prev) => [...prev.filter((s) => s.id !== ref.id), ref]);
      if (activeSkills.some((s) => s.id === ref.id)) {
        const nextActive = activeSkills.filter((s) => s.id !== ref.id);
        setActiveSkills(nextActive);
        persistActiveSkills(nextActive, "已切为休眠");
      } else {
        notifyStatus("saved", "已预挂休眠");
      }
      setSelectedId(ref.id);
      triggerRippleAt(ref.id, "#94a3b8");
    }
  }, [activeSkills, dormantSkills, knownMap, notifyStatus, persistActiveSkills, sharedIds, toRef, triggerRippleAt]);

  const toggleSleep = useCallback((id: string) => {
    const activeHit = activeSkills.find((s) => s.id === id);
    if (activeHit) {
      const nextActive = activeSkills.filter((s) => s.id !== id);
      setActiveSkills(nextActive);
      setDormantSkills((prev) => [...prev.filter((s) => s.id !== id), activeHit]);
      setSelectedId(id);
      triggerRippleAt(id, "#94a3b8");
      persistActiveSkills(nextActive, "已切为休眠");
      return;
    }
    const dormantHit = dormantSkills.find((s) => s.id === id);
    if (dormantHit) {
      const choice = knownMap.get(id);
      if (!choice || choice.unavailable) {
        setSaveError(choice?.unavailable || "该技能在当前渠道或项目不可用，无法唤醒生效。");
        return;
      }
      if (activeSkills.length >= BOT_SKILL_LIMIT) {
        setSaveError(`最多同时生效 ${BOT_SKILL_LIMIT} 项专属技能，请先休眠其他技能。`);
        return;
      }
      const nextActive = [...activeSkills, toRef(dormantHit)];
      setActiveSkills(nextActive);
      setDormantSkills((prev) => prev.filter((s) => s.id !== id));
      setSelectedId(id);
      setJustPoppedId(id);
      setTimeout(() => setJustPoppedId((cur) => cur === id ? null : cur), 560);
      triggerRippleAt(id, gemHex(dormantHit.source, isLightMode()));
      persistActiveSkills(nextActive, "已唤醒生效");
    }
  }, [activeSkills, dormantSkills, knownMap, persistActiveSkills, toRef, triggerRippleAt]);

  const unmountSkill = useCallback((id: string) => {
    triggerRippleAt(id, "#fb7185");
    const wasActive = activeSkills.some((s) => s.id === id);
    setDormantSkills((prev) => prev.filter((s) => s.id !== id));
    if (wasActive) {
      const nextActive = activeSkills.filter((s) => s.id !== id);
      setActiveSkills(nextActive);
      persistActiveSkills(nextActive, "已彻底卸下");
    } else {
      notifyStatus("saved", "已彻底卸下");
    }
    setSelectedId((cur) => cur === id ? null : cur);
  }, [activeSkills, notifyStatus, persistActiveSkills, triggerRippleAt]);

  const wakeAll = useCallback(() => {
    const candidates = dormantSkills.filter((s) => {
      const c = knownMap.get(s.id);
      return !!c && !c.unavailable;
    });
    const room = Math.max(0, BOT_SKILL_LIMIT - activeSkills.length);
    const toWake = candidates.slice(0, room).map(toRef);
    if (!toWake.length) return;
    const wakeIds = new Set(toWake.map((s) => s.id));
    const nextActive = [...activeSkills, ...toWake];
    setActiveSkills(nextActive);
    setDormantSkills((prev) => prev.filter((s) => !wakeIds.has(s.id)));
    persistActiveSkills(nextActive, "已全部激活");
  }, [activeSkills, dormantSkills, knownMap, persistActiveSkills, toRef]);

  const sleepAll = useCallback(() => {
    if (!activeSkills.length) return;
    const merged = [...dormantSkills];
    const existing = new Set(merged.map((s) => s.id));
    for (const s of activeSkills) {
      if (!existing.has(s.id)) merged.push(s);
    }
    setDormantSkills(merged);
    setActiveSkills([]);
    persistActiveSkills([], "已全部休眠");
  }, [activeSkills, dormantSkills, persistActiveSkills]);

  // ==================== CANVAS ANIMATION LOOP ====================
  const stateRef = useRef({ mountedStars, edition, selectedId });
  stateRef.current = { mountedStars, edition, selectedId };

  useEffect(() => {
    const sky = skyRef.current;
    const canvas = canvasRef.current;
    if (!sky || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const dust = Array.from({ length: 105 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: i < 14 ? 1.45 + Math.random() * 0.85 : 0.45 + Math.random() * 0.95,
      sparkle: i < 8,
      tint: DUST_TINTS[i % DUST_TINTS.length]!,
      a: 0.14 + Math.random() * 0.60,
      sp: 0.003 + Math.random() * 0.01,
      ph: Math.random() * Math.PI * 2,
    }));
    const smoothPos = new Map<string, { x: number; y: number }>();
    let time = 0;
    let raf = 0;

    const drawFrame = (advance: boolean) => {
      const rect = sky.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (advance) time += 16;
      const cx = w / 2;
      const cy = h / 2;
      const light = isLightMode();
      const { mountedStars: stars, edition: ed, selectedId: selId } = stateRef.current;

      // 1. Starfield
      for (const p of dust) {
        const tw = advance ? 0.35 + 0.65 * Math.sin(time * p.sp + p.ph) : 0.68;
        const px = p.x * w;
        const py = p.y * h;
        ctx.globalAlpha = light ? p.a * tw * 0.35 : p.a * tw;
        ctx.fillStyle = light ? "#3b5bdb" : p.tint;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
        if (p.sparkle && tw > 0.72) {
          const s = p.r * 3.3;
          ctx.strokeStyle = light ? "rgba(59,91,219,0.42)" : p.tint;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(px - s, py); ctx.lineTo(px + s, py);
          ctx.moveTo(px, py - s); ctx.lineTo(px, py + s);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // 2. Compute crisp geometric target coordinates per edition (smoothly interpolates on state/count/edition changes, then settles steady for effortless clicking & dragging)
      const targets = new Map<string, { x: number; y: number; state: "active" | "dormant"; skill: BotSkillRef }>();
      const rInner = Math.min(w, h) * 0.245;
      const rOuter = Math.min(w, h) * 0.375;

      if (ed === "eclipse") {
        const act = stars.filter((e) => e.state === "active");
        const dor = stars.filter((e) => e.state === "dormant");
        act.forEach((e, i) => {
          const a = (i / Math.max(1, act.length)) * Math.PI * 2 - Math.PI / 2;
          targets.set(e.skill.id, { x: cx + Math.cos(a) * rInner, y: cy + Math.sin(a) * rInner * 0.94, state: e.state, skill: e.skill });
        });
        dor.forEach((e, i) => {
          const a = (i / Math.max(1, dor.length)) * Math.PI * 2 - Math.PI / 4;
          targets.set(e.skill.id, { x: cx + Math.cos(a) * rOuter, y: cy + Math.sin(a) * rOuter * 0.93, state: e.state, skill: e.skill });
        });
      } else if (ed === "constellation") {
        const groups: Record<BotSkillRef["source"], typeof stars> = { project: [], plugin: [], global: [] };
        for (const e of stars) groups[e.skill.source].push(e);
        const centers = {
          project: { x: w * 0.25, y: h * 0.32 },
          plugin: { x: w * 0.75, y: h * 0.32 },
          global: { x: w * 0.50, y: h * 0.74 },
        };
        (Object.keys(groups) as Array<BotSkillRef["source"]>).forEach((src) => {
          const list = groups[src];
          const c = centers[src];
          list.forEach((e, i) => {
            const ang = (i / Math.max(1, list.length)) * Math.PI * 2 - 0.6;
            const rad = list.length === 1 ? 0 : Math.min(w, h) * 0.115;
            targets.set(e.skill.id, { x: c.x + Math.cos(ang) * rad, y: c.y + Math.sin(ang) * rad, state: e.state, skill: e.skill });
          });
        });
      } else {
        stars.forEach((e, i) => {
          const ring = i < 8 ? 0 : 1;
          const cnt = ring === 0 ? Math.min(stars.length, 8) : Math.max(1, stars.length - 8);
          const idx = ring === 0 ? i : i - 8;
          const r = ring === 0 ? rInner * 1.12 : rOuter;
          const a = (idx / cnt) * Math.PI * 2 - Math.PI / 2;
          targets.set(e.skill.id, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.94, state: e.state, skill: e.skill });
        });
      }

      const nextPos = new Map<string, { x: number; y: number; state: "active" | "dormant"; skill: BotSkillRef; color: string }>();
      targets.forEach((t, id) => {
        const prev = smoothPos.get(id) ?? { x: t.x, y: t.y };
        const lerp = advance ? 0.18 : 1;
        const dx = t.x - prev.x;
        const dy = t.y - prev.y;
        const nx = Math.abs(dx) < 0.35 ? Math.round(t.x) : prev.x + dx * lerp;
        const ny = Math.abs(dy) < 0.35 ? Math.round(t.y) : prev.y + dy * lerp;
        smoothPos.set(id, { x: nx, y: ny });
        nextPos.set(id, { x: nx, y: ny, state: t.state, skill: t.skill, color: gemHex(t.skill.source, light) });
      });
      for (const k of [...smoothPos.keys()]) if (!targets.has(k)) smoothPos.delete(k);
      currentPosRef.current = new Map([...nextPos.entries()].map(([k, v]) => [k, { x: v.x, y: v.y }]));

      const pts = [...nextPos.values()];
      const activePts = pts.filter((p) => p.state === "active");

      // Constellation threads between active stars
      if (activePts.length >= 2) {
        for (let i = 0; i < activePts.length; i++) {
          const a = activePts[i]!;
          const b = activePts[(i + 1) % activePts.length]!;
          if (ed === "constellation" && a.skill.source !== b.skill.source) continue;
          ctx.strokeStyle = ed === "constellation" ? a.color : (light ? "rgba(59, 91, 219, 0.22)" : "rgba(164, 188, 255, 0.22)");
          ctx.globalAlpha = ed === "constellation" ? 0.36 : 0.72;
          ctx.lineWidth = ed === "constellation" ? 1.25 : 0.9;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Beams from core -> stars + comet-tail photons
      pts.forEach((p, idx) => {
        if (p.state === "dormant") {
          ctx.save();
          ctx.setLineDash([3, 6]);
          ctx.strokeStyle = light ? "rgba(100,115,148,0.28)" : "rgba(148,163,198,0.20)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          ctx.restore();
          return;
        }
        const sel = selId === p.skill.id;
        const glowGrad = ctx.createLinearGradient(cx, cy, p.x, p.y);
        glowGrad.addColorStop(0, light ? "rgba(59, 91, 219, 0.14)" : "rgba(130, 164, 255, 0.20)");
        glowGrad.addColorStop(1, p.color);
        ctx.strokeStyle = glowGrad;
        ctx.globalAlpha = sel ? 0.34 : 0.16;
        ctx.lineWidth = sel ? 7 : 5;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        ctx.globalAlpha = sel ? 0.95 : 0.68;
        ctx.lineWidth = sel ? 1.8 : 1.15;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.globalAlpha = 1;

        if (advance) {
          const t = (time * 0.00056 + idx * 0.19) % 1;
          const tTail = Math.max(0, t - 0.14);
          const px = cx + (p.x - cx) * t;
          const py = cy + (p.y - cy) * t;
          const tx = cx + (p.x - cx) * tTail;
          const ty = cy + (p.y - cy) * tTail;
          const tailGrad = ctx.createLinearGradient(tx, ty, px, py);
          tailGrad.addColorStop(0, "transparent");
          tailGrad.addColorStop(1, p.color);
          ctx.strokeStyle = tailGrad;
          ctx.lineWidth = 2.6;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(px, py);
          ctx.stroke();

          ctx.fillStyle = light ? p.color : "#ffffff";
          ctx.shadowColor = p.color;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(px, py, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      });

      // Ripples
      const rps = ripplesRef.current;
      for (let i = rps.length - 1; i >= 0; i--) {
        const rp = rps[i]!;
        rp.r += 2.7;
        rp.alpha *= 0.91;
        ctx.strokeStyle = rp.color;
        ctx.globalAlpha = rp.alpha;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        if (rp.alpha < 0.03) rps.splice(i, 1);
      }

      // Position DOM stars smoothly (only mutate DOM when coordinates actually change)
      starNodesRef.current.forEach((node, id) => {
        const p = nextPos.get(id);
        if (p) {
          const lx = `${p.x}px`;
          const ly = `${p.y}px`;
          if (node.style.left !== lx) node.style.left = lx;
          if (node.style.top !== ly) node.style.top = ly;
        }
      });
    };

    if (reducedMotion) {
      drawFrame(false);
      const ro = new ResizeObserver(() => drawFrame(false));
      ro.observe(sky);
      return () => ro.disconnect();
    }

    const tick = () => {
      drawFrame(true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mountedStars, edition]);

  // Selected skill for bottom floating inspector
  const inspected = useMemo(() => {
    if (!selectedId) return null;
    const hit = mountedStars.find((x) => x.skill.id === selectedId);
    if (hit) return { skill: hit.skill, state: hit.state as "active" | "dormant", choice: hit.choice };
    const choice = knownMap.get(selectedId);
    if (choice) return { skill: choice, state: "vault" as const, choice };
    return null;
  }, [selectedId, mountedStars, knownMap]);

  const activeCount = mountedStars.filter((x) => x.state === "active").length;
  const dormantCount = mountedStars.filter((x) => x.state === "dormant").length;

  return (
    <div className="astro-main">
      {/* LEFT: ANIMATED ASTROLABE */}
      <div
        ref={skyRef}
        className={`astro-sky${skyDropOver ? " drop-ready" : ""}`}
        data-testid="bot-astrolabe-sky"
        onDragOver={(e) => {
          if (drag?.from === "vault") {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setSkyDropOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setSkyDropOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setSkyDropOver(false);
          if (drag?.from === "vault") mountSkill(drag.skill, "active");
          setDrag(null);
        }}
      >
        <canvas ref={canvasRef} className="astro-canvas" />
        <AstroRingsSvg edition={edition} />

        <div className="astro-sky-top">
          <div className="astro-legend">
            <span><i style={{ background: "var(--astro-gold)" }} />项目</span>
            <span><i style={{ background: "var(--astro-purple)" }} />插件</span>
            <span><i style={{ background: "var(--astro-cyan)" }} />全局</span>
            <span>· 发光=生效 · 蚀月=休眠</span>
          </div>
          <div className="astro-power-btns">
            {shared.length > 0 && <span className="astro-pill" title={shared.map((s) => s.name).join("、")}>共有光环 {shared.length}</span>}
            {dormantCount > 0 && <button type="button" className="btn-ghost small" onClick={wakeAll}>全激活</button>}
            {activeCount > 0 && <button type="button" className="btn-ghost small" onClick={sleepAll}>全休眠</button>}
          </div>
        </div>

        <div className="astro-drop-callout">✦ 松手将技能点亮并挂载到星盘</div>

        <div className="astro-core">
          <BotAvatar name={serverBot.name} avatar={serverBot.avatar} size={36} />
          <span className="astro-core-active">{activeCount} 生效</span>
          <span className="astro-core-dormant">{dormantCount} 休眠</span>
        </div>

        <div className="astro-star-layer">
          {mountedStars.map(({ skill, state }) => {
            const dorm = state === "dormant";
            return (
              <button
                key={skill.id}
                type="button"
                ref={(node) => {
                  if (node) starNodesRef.current.set(skill.id, node);
                  else starNodesRef.current.delete(skill.id);
                }}
                className={`astro-star${dorm ? " is-dormant" : ""}${selectedId === skill.id ? " is-selected" : ""}${justPoppedId === skill.id ? " is-pop" : ""}`}
                style={{ ["--gem" as string]: gemColor(skill.source) }}
                data-testid={`astrolabe-star-${skill.id}`}
                data-state={state}
                draggable
                title={dorm ? `${skill.name}（已挂载 · 休眠不生效）单击点亮，拖回右侧卸下` : `${skill.name}（生效中）单击切为休眠，拖回右侧卸下`}
                onClick={() => toggleSleep(skill.id)}
                onDragStart={(e) => {
                  setDrag({ skill, from: "sky" });
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("application/x-amo-astrolabe-star", skill.id);
                }}
                onDragEnd={() => {
                  setDrag(null);
                  setVaultDropOver(false);
                }}
              >
                <span className="astro-gem">
                  <SourceGlyph source={skill.source} />
                  {dorm && <i className="astro-dormant-badge" aria-hidden="true">☾</i>}
                </span>
                <span className="astro-star-label">{dorm ? `☾ ${skill.name}` : skill.name}</span>
              </button>
            );
          })}
        </div>

        <div className="astro-inspector">
          {inspected ? (
            <>
              <div className="astro-insp-left">
                <div className={`astro-insp-gem${inspected.state === "dormant" ? " is-dormant" : ""}`} style={{ ["--gem" as string]: gemColor(inspected.skill.source) }}>
                  <SourceGlyph source={inspected.skill.source} />
                </div>
                <div className="astro-insp-info">
                  <b>
                    <span>{inspected.skill.name}</span>
                    <span className={`astro-pill ${inspected.skill.source === "project" ? "gold" : inspected.skill.source === "plugin" ? "purple" : "cyan"}`}>{sourceLabel(inspected.skill.source)}</span>
                    {inspected.state === "active" && <span className="astro-pill cyan">● 生效中</span>}
                    {inspected.state === "dormant" && <span className="astro-pill dormant">☾ 已挂载 · 休眠不生效</span>}
                    {inspected.state === "vault" && <span className="astro-pill">未挂载</span>}
                  </b>
                  <p>{inspected.choice?.description || inspected.skill.label}</p>
                </div>
              </div>
              <div className="astro-insp-acts">
                {inspected.state === "active" && (
                  <>
                    <button type="button" className="btn-ghost small" onClick={() => toggleSleep(inspected.skill.id)}>☾ 暂时休眠</button>
                    <button type="button" className="btn-ghost small soft-danger" onClick={() => unmountSkill(inspected.skill.id)}>彻底卸下</button>
                  </>
                )}
                {inspected.state === "dormant" && (
                  <>
                    <button type="button" className="btn-primary small" onClick={() => toggleSleep(inspected.skill.id)}>✦ 点亮生效</button>
                    <button type="button" className="btn-ghost small soft-danger" onClick={() => unmountSkill(inspected.skill.id)}>彻底卸下</button>
                  </>
                )}
                {inspected.state === "vault" && (
                  <>
                    <button type="button" className="btn-ghost small" disabled={!!inspected.choice?.unavailable} onClick={() => mountSkill(inspected.skill, "dormant")}>预挂休眠</button>
                    <button type="button" className="btn-primary small" disabled={!!inspected.choice?.unavailable} onClick={() => mountSkill(inspected.skill, "active")}>✦ 挂载生效</button>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="astro-insp-left">
              <div className="astro-insp-info">
                <b>星盘已就绪</b>
                <p>从右侧星库拖入技能到星盘挂载生效；单击星核切换「生效 ⇄ 休眠」；拖回右侧彻底卸下。</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: 120+ SKILL VAULT / MOUNTED / MIND / DUTY / GEAR */}
      <aside
        className={`astro-vault${vaultDropOver ? " unequip-ready" : ""}`}
        data-testid="bot-astrolabe-vault"
        onDragOver={(e) => {
          if (drag?.from === "sky") {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setVaultDropOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setVaultDropOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setVaultDropOver(false);
          if (drag?.from === "sky") unmountSkill(drag.skill.id);
          setDrag(null);
        }}
      >
        <div className="astro-vault-tabs" role="tablist" aria-label="角色养成面板">
          <button type="button" aria-pressed={rightTab === "vault"} onClick={() => setRightTab("vault")}>
            技能星库 <span className="astro-pill">{unmountedTotal}</span>
          </button>
          <button type="button" aria-pressed={rightTab === "mounted"} onClick={() => setRightTab("mounted")}>
            已挂载 <span className="astro-pill">{mountedStars.length}</span>
          </button>
          <button type="button" aria-pressed={rightTab === "mind"} onClick={() => setRightTab("mind")}>职责记忆</button>
          <button type="button" aria-pressed={rightTab === "duty"} onClick={() => setRightTab("duty")}>值守建议</button>
          <button type="button" aria-pressed={rightTab === "gear"} onClick={() => setRightTab("gear")}>属性护甲</button>
        </div>

        {(saveError || catalogError) && (
          <div role="alert" className="astro-alert">
            <span>{saveError || catalogError}</span>
            <button type="button" className="btn-ghost small" onClick={() => { setSaveError(""); setCatalogError(""); setRetryCount((n) => n + 1); }}>重试</button>
          </div>
        )}

        {rightTab === "vault" && (
          <>
            <div className="astro-vault-head">
              <div className="astro-vault-title">
                <span>未挂载技能星库</span>
                <span className="astro-pill">{vaultSkills.length} / {unmountedTotal}</span>
              </div>
              <input
                type="search"
                className="field"
                aria-label="筛选技能"
                placeholder="查找技能名称、来源或说明（可拖入星盘）…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="astro-filters">
                {([["all", "全部"], ["project", "项目"], ["plugin", "插件"], ["global", "全局"]] as const).map(([key, label]) => (
                  <button key={key} type="button" className="astro-fp" aria-pressed={sourceFilter === key} onClick={() => setSourceFilter(key)}>{label}</button>
                ))}
                <label className="astro-hide-toggle">
                  <input type="checkbox" checked={hideUnavailable} onChange={(e) => setHideUnavailable(e.target.checked)} /> 隐藏不可用
                </label>
              </div>
            </div>
            <div className="astro-vault-list">
              {!catalog && !catalogError && <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0 }}>正在核对技能目录…</p>}
              {catalog?.note && <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0 }}>{catalog.note}</p>}
              {vaultSkills.map((skill) => {
                const disabled = !!skill.unavailable;
                return (
                  <div
                    key={skill.id}
                    className={`astro-vcard${disabled ? " is-disabled" : ""}`}
                    style={{ ["--gem" as string]: gemColor(skill.source) }}
                    data-testid={`vault-skill-${skill.id}`}
                    title={skill.description || skill.label}
                    draggable={!disabled}
                    onMouseEnter={() => setSelectedId(skill.id)}
                    onDragStart={(e) => {
                      if (disabled) { e.preventDefault(); return; }
                      setDrag({ skill, from: "vault" });
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("application/x-amo-growth-skill", skill.id);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setSkyDropOver(false);
                    }}
                  >
                    <span className="astro-vico"><SourceGlyph source={skill.source} /></span>
                    <div className="astro-vinfo">
                      <b>{skill.name}</b>
                      <small>{skill.unavailable || skill.description || skill.label}</small>
                    </div>
                    {disabled ? (
                      <span className="astro-pill">不可用</span>
                    ) : (
                      <div className="astro-vacts">
                        <button type="button" className="astro-vmini" title="挂载到星盘但先休眠不生效" aria-label={`预挂休眠 ${skill.name}`} onClick={() => mountSkill(skill, "dormant")}>☾</button>
                        <button type="button" className="astro-vmini" title="挂载并立即生效" aria-label={`装备 ${skill.name}`} onClick={() => mountSkill(skill, "active")}>+ 生效</button>
                      </div>
                    )}
                  </div>
                );
              })}
              {catalog && !vaultSkills.length && (
                <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", textAlign: "center", padding: "20px 8px", margin: 0 }}>
                  {query.trim() ? "没有匹配的未挂载技能。" : "所有可用技能均已挂载或属于共有光环。"}
                </p>
              )}
            </div>
          </>
        )}

        {rightTab === "mounted" && (
          <div className="astro-panel-pad">
            <div className="astro-vault-title">
              <span>✦ 生效中（{activeCount} / {BOT_SKILL_LIMIT}）</span>
              <span className="astro-pill cyan">新聊天生效</span>
            </div>
            {mountedStars.filter((x) => x.state === "active").map(({ skill, choice }) => (
              <div key={skill.id} className="astro-vcard" style={{ ["--gem" as string]: gemColor(skill.source) }} onMouseEnter={() => setSelectedId(skill.id)}>
                <span className="astro-vico"><SourceGlyph source={skill.source} /></span>
                <div className="astro-vinfo">
                  <b>{skill.name}</b>
                  <small>{choice?.description || skill.label}</small>
                </div>
                <div className="astro-vacts">
                  <button type="button" className="astro-vmini" onClick={() => toggleSleep(skill.id)}>☾ 休眠</button>
                  <button type="button" className="astro-vmini" onClick={() => unmountSkill(skill.id)}>卸下</button>
                </div>
              </div>
            ))}
            {activeCount === 0 && <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0 }}>当前没有生效中的专属技能。</p>}

            <div className="astro-vault-title" style={{ marginTop: 6 }}>
              <span>☾ 挂载休眠（{dormantCount}）</span>
              <span className="astro-pill dormant">暂不生效</span>
            </div>
            {mountedStars.filter((x) => x.state === "dormant").map(({ skill, choice }) => (
              <div key={skill.id} className="astro-vcard is-dormant" style={{ ["--gem" as string]: gemColor(skill.source) }} onMouseEnter={() => setSelectedId(skill.id)}>
                <span className="astro-vico"><SourceGlyph source={skill.source} /></span>
                <div className="astro-vinfo">
                  <b>{skill.name}</b>
                  <small>{choice?.unavailable || "仅保留在星盘槽位，暂不注入会话"}</small>
                </div>
                <div className="astro-vacts">
                  <button type="button" className="astro-vmini" disabled={!choice || !!choice.unavailable} onClick={() => toggleSleep(skill.id)}>✦ 唤醒</button>
                  <button type="button" className="astro-vmini" onClick={() => unmountSkill(skill.id)}>卸下</button>
                </div>
              </div>
            ))}
            {dormantCount === 0 && <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0 }}>点击星核或「☾ 休眠」可把暂时不用的技能留在星盘上。</p>}

            {shared.length > 0 && (
              <>
                <div className="astro-vault-title" style={{ marginTop: 6 }}>
                  <span>被动光环 · 共有技能（{shared.length}）</span>
                </div>
                <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0, lineHeight: 1.6 }}>
                  {shared.map((s) => s.name).join("、")}
                </p>
              </>
            )}
          </div>
        )}

        {rightTab === "mind" && (
          <MindPanel
            link={link}
            bot={serverBot}
            workspaces={workspaces}
            onSaved={(updated) => { serverBotRef.current = updated; setServerBot(updated); onSaved(updated); }}
            notifyStatus={notifyStatus}
          />
        )}

        {rightTab === "duty" && <DutySuggestionsPanel link={link} bot={serverBot} />}

        {rightTab === "gear" && (
          <GearPanel
            link={link}
            bot={serverBot}
            profiles={profiles}
            workspaces={workspaces}
            onSaved={(updated) => { serverBotRef.current = updated; setServerBot(updated); onSaved(updated); }}
            notifyStatus={notifyStatus}
          />
        )}
      </aside>
    </div>
  );
}

function MindPanel({
  link, bot, workspaces, onSaved, notifyStatus,
}: {
  link: HostLink;
  bot: StudioBot;
  workspaces: readonly Workspace[];
  onSaved(saved: StudioBot): void;
  notifyStatus(state: "idle" | "saving" | "saved" | "error", text: string): void;
}) {
  const [purpose, setPurpose] = useState(bot.purpose);
  const [memory, setMemory] = useState(bot.memory);
  const [scope, setScope] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [noteLoaded, setNoteLoaded] = useState(false);
  const [noteBase, setNoteBase] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const baseRef = useRef(bot);
  baseRef.current = bot;

  useEffect(() => { setPurpose(bot.purpose); }, [bot.id, bot.purpose]);
  useEffect(() => { setMemory(bot.memory); }, [bot.id, bot.memory]);

  useEffect(() => {
    if (!scope) return;
    let alive = true;
    setNoteLoaded(false);
    setErr("");
    void call(link, "GET /api/bots/:id/project-notes", { id: bot.id }).then(async (rows) => {
      const has = rows.some((r) => r.workspaceId === scope);
      const val = has ? (await call(link, "GET /api/bots/:id/project-notes/:workspaceId", { id: bot.id, workspaceId: scope })).text : null;
      if (alive) { setNote(val ?? ""); setNoteBase(val); setNoteLoaded(true); }
    }).catch((e) => { if (alive) setErr(message(e)); });
    return () => { alive = false; };
  }, [link, bot.id, scope]);

  async function saveCore(field: "purpose" | "memory", value: string) {
    const base = baseRef.current;
    if (value === base[field]) return;
    setErr("");
    notifyStatus("saving", "自动保存中…");
    try {
      const updated = await call(link, "PUT /api/bots/:id", { id: base.id }, {
        changes: { [field]: value },
        expectedFiles: { [field]: base[field] },
      });
      onSaved(updated);
      notifyStatus("saved", field === "purpose" ? "职责已保存" : "记忆已保存");
    } catch (e) {
      setErr(message(e));
      notifyStatus("error", "保存失败");
    }
  }

  async function saveProjectNote(value: string) {
    if (!scope || !noteLoaded || value === (noteBase ?? "")) return;
    setErr("");
    notifyStatus("saving", "保存工程笔记…");
    try {
      await call(link, "PUT /api/bots/:id/project-notes/:workspaceId", { id: bot.id, workspaceId: scope }, { text: value, expected: noteBase });
      setNoteBase(value);
      notifyStatus("saved", "工程笔记已保存");
    } catch (e) {
      setErr(message(e));
      notifyStatus("error", "保存失败");
    }
  }

  return (
    <div className="astro-panel-pad">
      {err && <div role="alert" className="form-error">{err}</div>}
      <div className="astro-pcard">
        <div className="astro-pcard-head">
          <span>职业职责（Purpose）</span>
          <span className="astro-pill">{purpose.length} / 8000</span>
        </div>
        <textarea
          className="field"
          rows={4}
          aria-label="编辑职责"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          onBlur={() => void saveCore("purpose", purpose)}
        />
        <small style={{ color: "var(--text-dim)", fontSize: 11 }}>移开焦点自动保存到机器人档案。</small>
      </div>

      <div className="astro-pcard">
        <div className="astro-pcard-head">
          <span>记忆与工程笔记</span>
          <select className="field" style={{ width: "auto", maxWidth: 165, height: 24, fontSize: 11.5 }} aria-label="记忆范围" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">长期记忆（通用）</option>
            {workspaces.map((w) => <option key={w.id} value={w.id}>工程 · {w.name}</option>)}
          </select>
        </div>
        {!scope ? (
          <textarea
            className="field"
            rows={6}
            aria-label="编辑长期记忆"
            value={memory}
            onChange={(e) => setMemory(e.target.value)}
            onBlur={() => void saveCore("memory", memory)}
          />
        ) : !noteLoaded ? (
          <p style={{ fontSize: "var(--fs-cap)", color: "var(--text-dim)", margin: 0 }}>正在读取工程笔记…</p>
        ) : (
          <textarea
            className="field"
            rows={6}
            aria-label="编辑工程笔记"
            value={note ?? ""}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => void saveProjectNote(note ?? "")}
          />
        )}
        <small style={{ color: "var(--text-dim)", fontSize: 11 }}>
          {scope ? "仅在所选工程持卡开工时读取，移开焦点自动保存。" : "长期记忆会用于后续聊天，移开焦点自动保存。"}
        </small>
      </div>
    </div>
  );
}

function DutySuggestionsPanel({ link, bot }: { link: HostLink; bot: StudioBot }) {
  const [duties, setDuties] = useState<DutyItem[]>();
  const [suggestions, setSuggestions] = useState<BotSuggestion[]>();
  const [items, setItems] = useState<BotItem[]>();
  const [error, setError] = useState("");
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let alive = true;
    setError("");
    void Promise.all([
      call(link, "GET /api/duty"),
      call(link, "GET /api/bots/:id/suggestions", { id: bot.id }),
      call(link, "GET /api/bots/:id/items", { id: bot.id }),
    ]).then(([dutyState, sugs, botItems]) => {
      if (!alive) return;
      setDuties(dutyState.items.filter((d) => d.action.kind === "bot" && d.action.botId === bot.id));
      setSuggestions(sugs.filter((s) => s.status === "open"));
      setItems(botItems.filter((i) => !botItemClosed(i.status)));
    }).catch((e) => { if (alive) setError(message(e)); });
    return () => { alive = false; };
  }, [link, bot.id, epoch]);

  async function toggleDuty(item: DutyItem) {
    try {
      const next = await call(link, "PATCH /api/duty/items/:id", { id: item.id }, { enabled: !item.enabled });
      setDuties(next.items.filter((d) => d.action.kind === "bot" && d.action.botId === bot.id));
    } catch (e) { setError(message(e)); }
  }

  async function dismissSuggestion(s: BotSuggestion) {
    try {
      await call(link, "POST /api/bots/:id/suggestions/:suggestionId/:action", { id: bot.id, suggestionId: s.id, action: "dismiss" });
      setSuggestions((prev) => prev?.filter((row) => row.id !== s.id));
    } catch (e) { setError(message(e)); }
  }

  const scheduleText = (d: DutyItem) => "daily" in d.schedule ? `每天 ${d.schedule.daily}` : `每 ${Math.round(d.schedule.every / 60)} 分钟`;

  return (
    <div className="astro-panel-pad">
      {error && <div role="alert" className="form-error">{error}</div>}

      <div className="astro-pcard">
        <div className="astro-pcard-head">
          <span>定时值守</span>
          <button type="button" className="btn-ghost small" onClick={() => setEpoch((n) => n + 1)}>刷新</button>
        </div>
        {!duties ? <small style={{ color: "var(--text-dim)" }}>读取中…</small> : duties.length ? duties.map((d) => (
          <div key={d.id} className="astro-vcard" style={{ ["--gem" as string]: d.enabled ? "var(--astro-cyan)" : "var(--astro-dormant)", cursor: "pointer" }} onClick={() => void toggleDuty(d)}>
            <div className="astro-vinfo">
              <b>{d.title}</b>
              <small>{scheduleText(d)}</small>
            </div>
            <span className={`astro-pill ${d.enabled ? "cyan" : "dormant"}`}>{d.enabled ? "运行中" : "已暂停"}</span>
          </div>
        )) : <small style={{ color: "var(--text-dim)" }}>暂未给该机器人配置定时值守。</small>}
      </div>

      <div className="astro-pcard">
        <div className="astro-pcard-head">
          <span>巡视建议</span>
          <span className="astro-pill gold">{suggestions?.length ?? "—"}</span>
        </div>
        {!suggestions ? <small style={{ color: "var(--text-dim)" }}>读取中…</small> : suggestions.length ? suggestions.map((s) => (
          <div key={s.id} className="astro-vcard" style={{ ["--gem" as string]: "var(--astro-gold)", cursor: "default" }}>
            <div className="astro-vinfo">
              <b>{s.title}</b>
              <small>{s.reason || s.action}</small>
            </div>
            <button type="button" className="astro-vmini" onClick={() => void dismissSuggestion(s)}>忽略</button>
          </div>
        )) : <small style={{ color: "var(--text-dim)" }}>暂无待处理的巡视建议。</small>}
      </div>

      <div className="astro-pcard">
        <div className="astro-pcard-head">
          <span>未结待办</span>
          <span className="astro-pill">{items?.length ?? "—"}</span>
        </div>
        {!items ? <small style={{ color: "var(--text-dim)" }}>读取中…</small> : items.length ? items.slice(0, 6).map((item) => (
          <div key={item.id} className="astro-vcard" style={{ ["--gem" as string]: "var(--primary)", cursor: "default" }}>
            <div className="astro-vinfo">
              <b>{item.title}</b>
              <small>{item.waitNote || BOT_ITEM_STATUS_LABEL[item.status]}</small>
            </div>
            <span className="astro-pill">{BOT_ITEM_STATUS_LABEL[item.status]}</span>
          </div>
        )) : <small style={{ color: "var(--text-dim)" }}>没有未结待办事项。</small>}
      </div>
    </div>
  );
}

function GearPanel({
  link, bot, profiles, workspaces, onSaved, notifyStatus,
}: {
  link: HostLink;
  bot: StudioBot;
  profiles: readonly ModelProfile[];
  workspaces: readonly Workspace[];
  onSaved(saved: StudioBot): void;
  notifyStatus(state: "idle" | "saving" | "saved" | "error", text: string): void;
}) {
  const [err, setErr] = useState("");
  const choices = profiles.filter((p) => !p.hidden && !p.unavailable && supportsBotRuntime(p.runtime));
  const currentProfile = profiles.find((p) => p.id === bot.profileId);

  async function patchField(changes: Partial<Pick<StudioBot, "profileId" | "workspaceId" | "permission">>) {
    setErr("");
    notifyStatus("saving", "自动保存中…");
    try {
      const updated = await call(link, "PUT /api/bots/:id", { id: bot.id }, { changes, expectedFiles: {} });
      onSaved(updated);
      notifyStatus("saved", "属性已更新");
    } catch (e) {
      setErr(message(e));
      notifyStatus("error", "保存失败");
    }
  }

  return (
    <div className="astro-panel-pad">
      {err && <div role="alert" className="form-error">{err}</div>}
      <div className="astro-pcard">
        <div className="astro-pcard-head"><span>职业与护甲（自动保存）</span></div>
        <label>
          模型渠道
          <select className="field" aria-label="机器人渠道" value={bot.profileId} onChange={(e) => void patchField({ profileId: e.target.value })}>
            {choices.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label>
          权限护甲
          <select className="field" aria-label="机器人权限" value={bot.permission ?? ""} onChange={(e) => void patchField({ permission: e.target.value || null })}>
            <option value="">渠道默认（{currentProfile?.runtime === "claude" ? "计划只读" : "只读"}）</option>
            <option value="read-only">只读模式（read-only）</option>
            <option value="plan">计划模式（plan）</option>
            <option value="ask">询问确认（ask）</option>
            <option value="full-access">完整工程访问（full-access）</option>
          </select>
        </label>
        <label>
          归属项目（营地）
          <select className="field" aria-label="机器人绑定项目" value={bot.workspaceId ?? ""} onChange={(e) => void patchField({ workspaceId: e.target.value || null })}>
            <option value="">全局游侠（不绑定项目）</option>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <small style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.5 }}>
          星盘外观皮肤（日食双轨 / 自由星座 / 琉璃天文馆）可在「设置 → 外观皮肤 → 机器人状态」里自由切换。
        </small>
      </div>
    </div>
  );
}
