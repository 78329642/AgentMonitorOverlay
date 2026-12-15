import type { CSSProperties } from "react";
import { DEFAULT_BOT_STATUS, type SkinBotStatusConfig, type SkinBotStatusStyle } from "../lib/skin.js";
import type { ActiveBotStatus } from "./botNavStatus.js";

export type BotStatusPreset = {
  id: string;
  name: string;
  desc: string;
  patch: Partial<SkinBotStatusConfig>;
};

export const BOT_STATUS_PRESETS: readonly BotStatusPreset[] = [
  { id: "ring-default", name: "经典分段环", desc: "V2 默认 · 清晰", patch: { style: "ring", thickness: 2.2, gap: 1.5, cutDeg: 8, glow: 0, workingAnim: "spin", spinSeconds: 5, helpPulse: false, expandedMulti: "chips", expandedRing: true } },
  { id: "cyber-neon", name: "赛博霓虹环", desc: "粗环强发光", patch: { style: "ring", thickness: 3.0, gap: 2.0, cutDeg: 10, glow: 75, workingAnim: "spin", spinSeconds: 3, helpPulse: true, expandedMulti: "chips", expandedRing: true } },
  { id: "calm-badge", name: "主标 + 卫星点", desc: "V1 · 零改高度", patch: { style: "badge", thickness: 2.0, gap: 1.5, cutDeg: 8, glow: 0, workingAnim: "spin", spinSeconds: 2, helpPulse: false, expandedMulti: "dots", expandedRing: false } },
  { id: "split-cmd", name: "双通道指挥台", desc: "等你数 + 后台跑", patch: { style: "split", thickness: 2.0, gap: 1.5, cutDeg: 8, glow: 25, workingAnim: "spin", spinSeconds: 2, helpPulse: true, expandedMulti: "chips", expandedRing: false } },
  { id: "dock-bar", name: "Dock 底座条", desc: "极简活动条", patch: { style: "dock", thickness: 3.0, gap: 1.5, cutDeg: 8, glow: 35, workingAnim: "pulse", spinSeconds: 5, helpPulse: false, expandedMulti: "dots", expandedRing: false } },
  { id: "text-pill", name: "文字胶囊", desc: "零学习成本", patch: { style: "pill", thickness: 2.0, gap: 1.5, cutDeg: 8, glow: 0, workingAnim: "none", spinSeconds: 5, helpPulse: false, expandedMulti: "chips", expandedRing: false } },
];

export const BOT_STATUS_STYLES: ReadonlyArray<{ id: SkinBotStatusStyle; name: string }> = [
  { id: "ring", name: "分段环" },
  { id: "badge", name: "角标+点" },
  { id: "split", name: "双通道" },
  { id: "bar", name: "左缘条" },
  { id: "dock", name: "底座条" },
  { id: "dots", name: "多点阵" },
  { id: "pill", name: "文字胶囊" },
];

export const BOT_SHORT_LABELS: Record<ActiveBotStatus | "paused" | "unread" | "idle", string> = {
  help: "等你",
  review: "验收",
  archivable: "归档",
  working: "运行",
  queued: "排队",
  waiting: "等待",
  paused: "暂停",
  unread: "未读",
  idle: "",
};

/** 把皮肤的机器人状态颜色写成 CSS 变量，同时用于真实侧栏和皮肤预览。 */
export function botStatusCssVars(bs: SkinBotStatusConfig = DEFAULT_BOT_STATUS): CSSProperties {
  return {
    "--bot-ring-help": bs.colors.help,
    "--bot-ring-review": bs.colors.review,
    "--bot-ring-archivable": bs.colors.archivable,
    "--bot-ring-working": bs.colors.working,
    "--bot-ring-queued": bs.colors.queued,
    "--bot-ring-waiting": bs.colors.waiting,
    "--bot-ring-unread": bs.colors.unread,
    "--bot-ring-spin": `${bs.spinSeconds}s`,
  } as CSSProperties;
}

/** 机器人状态环的克制微光：严格控制在按钮安全区内（blur <= 3px），绝不溢出一刀切平，也不把细环糊成一团。 */
export function botStatusRingBloom(glowPct: number): { bloom?: CSSProperties; coreFilter?: string } {
  if (glowPct <= 0) return {};
  const g = Math.min(1, glowPct / 100);
  const blurPx = (1.2 + g * 1.8).toFixed(1);
  const opacity = +(0.18 + g * 0.3).toFixed(2);
  return {
    bloom: { filter: `blur(${blurPx}px)`, opacity },
    coreFilter: `brightness(${(1.02 + g * 0.14).toFixed(2)})`,
  };
}

/** 非环形指示器（角标 / 灯条 / 左缘条）的柔和辉光滤镜。 */
export function botStatusGlowFilter(glowPct: number, color: string): string | undefined {
  if (glowPct <= 0) return undefined;
  const g = Math.min(1, glowPct / 100);
  const r = (2.5 + g * 5.5).toFixed(1);
  return `brightness(${(1.05 + g * 0.3).toFixed(2)}) drop-shadow(0 0 ${r}px ${color})`;
}

/** 根据活跃分段和皮肤切口角度生成 conic-gradient 背景。 */
export function botStatusRingBackground(segments: readonly ActiveBotStatus[], bs: SkinBotStatusConfig, enabled: boolean, hasNewReply: boolean): string | null {
  if (!enabled) return "paused";
  if (!segments.length) return hasNewReply ? bs.colors.unread : null;
  if (segments.length === 1) return bs.colors[segments[0]!];
  const gap = Math.max(0, Math.min(22, bs.cutDeg));
  const slice = 360 / segments.length;
  const stops: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const start = i * slice;
    const end = Math.max(start + 2, (i + 1) * slice - gap);
    const color = bs.colors[segments[i]!];
    stops.push(`${color} ${start}deg ${end}deg`);
    if (gap > 0) stops.push(`transparent ${end}deg ${(i + 1) * slice}deg`);
  }
  return `conic-gradient(${stops.join(", ")})`;
}
