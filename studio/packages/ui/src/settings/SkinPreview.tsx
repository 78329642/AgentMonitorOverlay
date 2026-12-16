import type { CSSProperties } from "react";
import { IconFileSolid } from "../attach/icons.js";
import { botMascotUrl } from "../bots/BotAvatar.js";
import { BOT_SHORT_LABELS, botStatusGlowFilter, botStatusRingBackground, botStatusRingBloom } from "../bots/botStatusVisual.js";
import { BOT_NAV_STATUS_LABELS, type ActiveBotStatus } from "../bots/botNavStatus.js";
import { contrastRatio, deriveSkin, rgba, SKIN_CODE_FONTS, SKIN_UI_FONTS, type SkinConfig, type SkinMode } from "../lib/skin.js";

// 外观皮肤页右栏的实时工作台预览（2026-12-15 升级：深浅归入皮肤本身，单一大预览，内置折叠/展开机器人侧栏联动预览）。

const SAMPLE_WALLPAPER = "data:image/svg+xml;utf8," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><radialGradient id="a" cx="20%" cy="20%" r="60%"><stop offset="0%" stop-color="#4f6ef7" stop-opacity=".75"/><stop offset="100%" stop-color="#0a0d18" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="85%" cy="80%" r="55%"><stop offset="0%" stop-color="#1aabbc" stop-opacity=".65"/><stop offset="100%" stop-color="#0a0d18" stop-opacity="0"/></radialGradient></defs><rect width="800" height="500" fill="#141a2e"/><rect width="800" height="500" fill="url(#a)"/><rect width="800" height="500" fill="url(#b)"/></svg>',
);

const grade = (r: number, aaa: number) => (r >= aaa ? "AAA" : r >= 4.5 ? "AA" : "偏低");

const PREVIEW_BOTS: ReadonlyArray<{ id: "N1" | "H1" | "S2" | "J1" | "A1"; name: string; preview: string; unread?: boolean; paused?: boolean; selected?: boolean; chats: readonly ActiveBotStatus[] }> = [
  { id: "N1", name: "独角鲸", preview: "#142 等你确认，另有 3 聊并发", unread: true, chats: ["help", "review", "working", "working"] },
  { id: "H1", name: "锤头鲨", preview: "3 个页面任务并行中", chats: ["working", "working", "working", "queued"] },
  { id: "S2", name: "海马", preview: "回归已完成，请验收", unread: true, chats: ["review"] },
  { id: "J1", name: "水母", preview: "已暂停接单", paused: true, chats: [] },
  { id: "A1", name: "海豹", preview: "随时待命", selected: true, chats: [] },
];

const PRIO: Record<ActiveBotStatus, number> = { help: 7, review: 6, archivable: 5, working: 4, queued: 3, waiting: 2 };

function summarizePreviewBot(chats: readonly ActiveBotStatus[], maxSegs: number) {
  const counts = new Map<ActiveBotStatus, number>();
  for (const s of chats) counts.set(s, (counts.get(s) ?? 0) + 1);
  const entries = [...counts.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => PRIO[b.status] - PRIO[a.status]);
  const segments = [...chats].sort((a, b) => PRIO[b] - PRIO[a]).slice(0, maxSegs);
  const human = chats.filter((s) => s === "help" || s === "review" || s === "archivable").length;
  return { primary: entries[0]?.status, entries, segments, total: chats.length, human, auto: chats.length - human };
}

function backgroundLayer(skin: SkinConfig, mode: SkinMode, wallpaper?: string): { layer: CSSProperties; scrim: CSSProperties } {
  const dark = mode === "dark";
  const p = deriveSkin(skin, mode);
  if (skin.surfaceBg === "glow") {
    const k = Math.max(0.08, skin.glowIntensity / 100);
    return { layer: { background: `radial-gradient(circle at 16% 10%, ${rgba(skin.brand, +(dark ? 0.68 * k : 0.34 * k).toFixed(2))}, transparent 58%), radial-gradient(circle at 86% 84%, ${rgba(p.link, +(dark ? 0.54 * k : 0.26 * k).toFixed(2))}, transparent 54%)` }, scrim: {} };
  }
  if (skin.surfaceBg === "dots") {
    return { layer: { backgroundImage: `radial-gradient(${rgba(p.accent, dark ? 0.24 : 0.22)} 1px, transparent 1px)`, backgroundSize: "14px 14px" }, scrim: {} };
  }
  if (skin.surfaceBg === "image") {
    const scrim = skin.bgScrim / 100;
    return {
      layer: { backgroundImage: `url("${wallpaper ?? SAMPLE_WALLPAPER}")`, opacity: skin.bgOpacity / 100, filter: `blur(${skin.bgBlur}px)`, transform: "scale(1.06)" },
      scrim: { background: dark ? `rgba(0, 0, 0, ${scrim})` : `rgba(255, 255, 255, ${scrim})` },
    };
  }
  return { layer: {}, scrim: {} };
}

/** 实时缩略工作台预览：跟随皮肤自带的明暗模式，支持切换折叠态 (48px) / 展开态机器人侧栏。 */
export function SkinPreview({
  skin,
  mode = skin.mode,
  side = "rail",
  wallpaper,
  showBotDrag = false,
  botDragState = "ready",
  botDragDropSeq = 0,
}: {
  skin: SkinConfig;
  mode?: SkinMode;
  side?: "rail" | "expanded";
  wallpaper?: string;
  showBotDrag?: boolean;
  botDragState?: "ready" | "over";
  botDragDropSeq?: number;
}) {
  const p = deriveSkin(skin, mode);
  const bs = skin.botStatus;
  const lc = skin.linkConfig;
  const linkRatio = Math.min(contrastRatio(p.link, p.chatHex), ...Object.values(p.links).map((c) => contrastRatio(c, p.chatHex)));
  const textRatio = contrastRatio(p.reply, p.chatHex);
  const bubble = skin.bubble === "gradient" ? `linear-gradient(135deg, ${p.bubble}, ${p.bubbleTo})` : p.bubble;
  const ui = SKIN_UI_FONTS[skin.uiFont].css;
  const code = skin.codeFont === "custom" ? `"${skin.customCodeFont ?? ""}", ${SKIN_CODE_FONTS.jetbrains.css}` : SKIN_CODE_FONTS[skin.codeFont].css;
  const style = {
    "--m-bg": p.bg, "--m-header": p.header, "--m-nav": p.nav, "--m-panel": p.panel, "--m-chat": p.chat,
    "--m-canvas": p.canvas, "--m-dot": p.canvasDot, "--m-accent": p.accent, "--m-cta": p.cta, "--m-cta-ink": p.ctaInk,
    "--m-link": p.link, "--m-ink": p.ink, "--m-reply": p.reply, "--m-muted": p.muted, "--m-line": p.line,
    "--m-line-strong": p.lineStrong, "--m-selected": p.selected, "--m-bubble": bubble, "--m-bubble-border": p.bubbleBorder,
    "--m-code-bg": p.codeBg, "--m-code-ink": p.codeInk, "--m-code-border": p.codeBorder, "--m-selection": p.selection,
    "--panel": p.panel, "--border": p.line, "--text": p.ink, "--chat-label": p.ink, "--r-m": `${skin.radius}px`,
    "--amo-ref-task": p.links.task, "--amo-ref-topic": p.links.topic, "--amo-ref-project": p.links.project,
    "--amo-ref-session": p.links.session, "--amo-ref-bot": p.links.bot, "--amo-ref-file": p.links.file,
    "--amo-ref-folder": p.links.file, "--amo-ref-image": p.links.file, "--amo-ref-url": p.links.url,
    "--amo-ref-skill": p.links.skill, "--amo-ref-action": p.links.action, "--amo-ref-anno": p.links.anno,
    "--amo-ref-session-max": `${lc.sessionMaxCh}ch`,
    "--amo-ref-glow": (skin.glowIntensity / 100).toFixed(2),
    "--m-shadow": skin.panelStyle === "elevated" ? `0 4px 12px ${p.shadow}` : "none",
    "--m-glow": skin.glowIntensity > 0 ? `inset 0 1px 0 rgba(255,255,255,0.2), 0 0 ${Math.round(6 + (skin.glowIntensity / 100) * 14)}px ${rgba(skin.brand, +(0.22 + (skin.glowIntensity / 100) * 0.42).toFixed(2))}` : "none",
    "--m-blur": skin.panelStyle === "glass" && skin.surfaceBg !== "solid" ? "blur(10px)" : "none",
    "--m-radius": `${skin.radius}px`,
    "--m-gap": skin.density === "compact" ? "6px" : skin.density === "comfortable" ? "13px" : "9px",
    "--m-font": ui,
    "--m-display": skin.uiFont === "editorial" ? '"Noto Serif SC Variable", "Songti SC", "SimSun", serif' : ui,
    "--m-code": code,
    "--m-size": `${Math.max(11, skin.chatFontSize - 1)}px`,
    "--m-lh": String(skin.chatLineHeight),
    "--m-spin": `${bs.spinSeconds}s`,
    colorScheme: mode,
  } as CSSProperties;
  const bg = backgroundLayer(skin, mode, wallpaper);
  const tall = bs.style === "pill" || bs.style === "dots";
  const allowAnim = skin.motion !== "snappy";

  return (
    <div className="skin-preview-set" data-mode={mode}>
      <div className="skin-preview-head">
        <h4>{mode === "dark" ? "深色皮肤预览" : "浅色皮肤预览"}</h4>
        <span className="skin-metric" data-warn={linkRatio < 4.5 || undefined}>链接 {linkRatio.toFixed(1)}:1 {grade(linkRatio, 7)}</span>
        <span className="skin-metric" data-warn={textRatio < 4.5 || undefined}>正文 {textRatio.toFixed(1)}:1 {grade(textRatio, 7)}</span>
      </div>
      <div className="skin-mock" style={style} data-link-style={lc.style} data-link-icons={lc.showIcon ? "on" : "off"} data-nav-active={skin.navActiveStyle} data-composer={skin.composerStyle} data-process={skin.processStyle} data-canvas-pattern={skin.canvasPattern} data-canvas-edge={skin.canvasEdge} aria-hidden="true">
        <div className="skin-mock-layer" style={bg.layer} />
        <div className="skin-mock-layer" style={bg.scrim} />
        <div className="skin-mock-inner">
          <div className="skin-mock-top">
            <span className="skin-mock-brand"><span className="skin-mock-logo">A</span>AMO Studio</span>
            <span className="skin-mock-cta" style={{ boxShadow: "var(--m-glow)" }}>＋ 新任务</span>
          </div>
          <div className="skin-mock-body" data-side={side}>
            {side === "rail" ? (
              <div className="skin-mock-rail" data-rail-name={bs.railName}>
                {PREVIEW_BOTS.map((bot) => {
                  const info = summarizePreviewBot(bot.chats, bs.maxSegments);
                  const state = bot.paused ? "paused" : (info.primary ?? "idle");
                  const hasWorking = info.segments.includes("working");
                  const animCls = !allowAnim ? "" : hasWorking && bs.workingAnim === "spin" ? "is-spin" : hasWorking && bs.workingAnim === "pulse" ? "is-pulse" : state === "help" && bs.helpPulse ? "is-pulse" : "";
                  const primaryCol = state === "paused" || state === "idle" ? "var(--m-muted)" : bs.colors[state];
                  const glowFilter = state !== "paused" && state !== "idle" ? botStatusGlowFilter(bs.glow, primaryCol) : undefined;
                  const ringBloom = state !== "paused" && state !== "idle" ? botStatusRingBloom(bs.glow) : {};
                  const ringSize = 24 + (bs.gap + bs.thickness) * 2;
                  const ringBg = botStatusRingBackground(info.segments, bs, !bot.paused, !!bot.unread);
                  const mask = `radial-gradient(farthest-side, transparent calc(100% - ${bs.thickness + 0.3}px), #000 calc(100% - ${bs.thickness}px))`;
                  return (
                    <div key={bot.id} className={`skin-m-rail-btn${bot.selected ? " is-sel" : ""}${tall ? " is-tall" : ""}${bot.paused ? " is-paused" : ""}`}>
                      {bs.style === "ring" && ringBg && (
                        ringBg === "paused"
                          ? <span className="skin-m-ring is-paused" style={{ width: ringSize, height: ringSize }} />
                          : <span className="skin-m-ring-glow">
                              {ringBloom.bloom && <span className={`skin-m-ring-bloom ${animCls}`} style={{ width: ringSize + 2, height: ringSize + 2, background: ringBg, WebkitMask: mask, mask, ...ringBloom.bloom }} />}
                              <span className={`skin-m-ring ${animCls}`} style={{ width: ringSize, height: ringSize, background: ringBg, WebkitMask: mask, mask, filter: ringBloom.coreFilter }} />
                            </span>
                      )}
                      {bs.style === "badge" && state !== "idle" && <>
                        <span className={`skin-m-badge ${state === "help" && bs.helpPulse && allowAnim ? "is-pulse" : ""}`} style={{ background: primaryCol, filter: glowFilter }} />
                        {info.entries.length > 1 && <span className="skin-m-sats">{info.entries.slice(1, 3).map((e) => <i key={e.status} style={{ background: bs.colors[e.status] }} />)}</span>}
                      </>}
                      {bs.style === "split" && state !== "idle" && <>
                        {info.human > 0 && <span className={`skin-m-split-h ${state === "help" && bs.helpPulse && allowAnim ? "is-pulse" : ""}`} style={{ background: primaryCol, filter: glowFilter }}>{info.human}</span>}
                        {info.auto > 0 && <span className={`skin-m-split-a ${allowAnim && hasWorking && bs.workingAnim === "spin" ? "is-spin" : ""}`} style={{ borderColor: hasWorking ? bs.colors.working : bs.colors.queued }} />}
                      </>}
                      {bs.style === "bar" && state !== "idle" && (
                        <span className="skin-m-bars" style={{ filter: glowFilter }}>
                          {(bot.paused ? [{ c: "var(--m-muted)", h: 6 }] : info.entries.slice(0, 4).map((e, i) => ({ c: bs.colors[e.status], h: i === 0 ? 10 : 5 }))).map((g, i) => (
                            <i key={i} style={{ width: Math.max(2, Math.round(bs.thickness)), height: g.h, background: g.c }} />
                          ))}
                        </span>
                      )}
                      {bs.style === "dock" && state !== "idle" && (
                        <span className={`skin-m-dock ${animCls}`} style={{ height: Math.max(2, bs.thickness), filter: glowFilter }}>
                          {(bot.paused ? ["var(--m-muted)"] : info.segments.slice(0, 4).map((st) => bs.colors[st])).map((c, i) => <i key={i} style={{ background: c }} />)}
                        </span>
                      )}
                      <span className="skin-m-frame" data-frame={bs.frame} data-active={state !== "idle" && state !== "paused" ? "true" : undefined}
                        style={state !== "idle" && state !== "paused" ? ({ "--m-frame-accent": primaryCol } as CSSProperties) : undefined}>
                        <span className={`skin-m-av${tall || bs.style === "dock" ? " is-sm" : ""}`}><img src={botMascotUrl(bot.id)} alt="" /></span>
                      </span>
                      {bs.style === "dots" && state !== "idle" && (
                        <span className="skin-m-dots">{(bot.paused ? ["var(--m-muted)"] : info.segments.slice(0, 4).map((st) => bs.colors[st])).map((c, i) => <i key={i} style={{ background: c }} />)}</span>
                      )}
                      {bs.style === "pill" && state !== "idle" && (
                        <span className="skin-m-pill" style={{ color: primaryCol, background: `color-mix(in srgb, ${primaryCol} 18%, transparent)` }}>
                          {bot.paused ? "暂停" : (info.total > 1 ? `${BOT_SHORT_LABELS[state]}+${info.total - 1}` : BOT_SHORT_LABELS[state])}
                        </span>
                      )}
                      {bot.unread && !(bs.style === "split" && info.human > 0) && <span className="skin-m-unread" style={{ background: bs.colors.unread }} />}
                      {bs.railName === "dock" && bot.selected && (
                        <span className="skin-m-dock-pill">
                          <span>{bot.name}</span>
                          <i className="skin-m-dock-alt">Alt</i>
                        </span>
                      )}
                      {bs.railName === "drawer" && (
                        <span className="skin-m-drawer-copy">
                          <strong>{bot.name}</strong>
                          <span>{bot.paused ? "已暂停" : state === "idle" ? "空闲" : BOT_SHORT_LABELS[state]}</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="skin-mock-side">
                <div className="skin-mock-nav is-active"><span>全部任务</span><span>6</span></div>
                <div className="skin-mock-side-label">Bots</div>
                {PREVIEW_BOTS.map((bot) => {
                  const info = summarizePreviewBot(bot.chats, bs.maxSegments);
                  const state = bot.paused ? "paused" : (info.primary ?? "idle");
                  const ringBg = botStatusRingBackground(info.segments, bs, !bot.paused, !!bot.unread);
                  const col = state === "idle" || state === "paused" ? "var(--m-muted)" : bs.colors[state];
                  return (
                    <div key={bot.id} className={`skin-m-bot${bot.selected ? " is-sel" : ""}${bot.paused ? " is-paused" : ""}`}>
                      <span className="skin-m-bot-av">
                        {bs.expandedRing && ringBg && ringBg !== "paused" && (() => {
                          const eb = state !== "idle" && state !== "paused" ? botStatusRingBloom(bs.glow) : {};
                          return (
                            <span className="skin-m-bot-ring-glow" style={{ inset: -Math.max(1.5, bs.gap + 0.8) }}>
                              {eb.bloom && <span className="skin-m-bot-ring skin-m-bot-ring-bloom" style={{ padding: Math.min(3.2, bs.thickness + 0.8), background: ringBg, ...eb.bloom }} />}
                              <span className="skin-m-bot-ring" style={{ padding: Math.min(2.4, bs.thickness), background: ringBg, filter: eb.coreFilter }} />
                            </span>
                          );
                        })()}
                        <span className="skin-m-frame is-exp" data-frame={bs.frame} data-active={state !== "idle" && state !== "paused" ? "true" : undefined}
                          style={state !== "idle" && state !== "paused" ? ({ "--m-frame-accent": col } as CSSProperties) : undefined}>
                          <span className="skin-m-av is-lg"><img src={botMascotUrl(bot.id)} alt="" /></span>
                        </span>
                      </span>
                      <span className="skin-m-bot-copy">
                        <span className="skin-m-bot-top">
                          <strong>{bot.name}</strong>
                          <span className="skin-m-bot-state" style={state === "idle" ? undefined : { color: col, background: `color-mix(in srgb, ${col} 15%, transparent)` }}>{BOT_NAV_STATUS_LABELS[state]}</span>
                        </span>
                        {info.total > 1 && bs.expandedMulti === "chips" ? (
                          <span className="skin-m-bot-chips">
                            {info.entries.map((e) => <span key={e.status} style={{ color: bs.colors[e.status], background: `color-mix(in srgb, ${bs.colors[e.status]} 16%, transparent)` }}><i style={{ background: bs.colors[e.status] }} />{e.count} {BOT_NAV_STATUS_LABELS[e.status]}</span>)}
                          </span>
                        ) : info.total > 1 && bs.expandedMulti === "dots" ? (
                          <span className="skin-m-bot-chips">
                            {info.entries.map((e) => <span key={e.status}><i style={{ background: bs.colors[e.status] }} />{e.count}</span>)}
                          </span>
                        ) : (
                          <span className="skin-m-bot-prev">{bot.preview}</span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="skin-mock-chat">
              <div className="skin-mock-user" style={{ boxShadow: "var(--m-glow)" }}>
                把 <span className="amo-ref mention-token" data-ref-kind="task" data-ref-tag="任务">@Merge主玩法</span>{" "}
                <span className="amo-ref mention-token" data-ref-kind="topic" data-ref-tag="专题">@服务器联调</span>{" "}
                <span className="amo-ref mention-token" data-ref-kind="project" data-ref-tag="项目">@Jellybean</span>{" "}
                和 <span className="amo-ref mention-token" data-ref-kind="session" data-ref-tag="会话"><span className="amo-ref-label">@直接升级主控开搞并将具体实现交给执行任务</span></span> 对齐一下。
              </div>
              <div className="skin-mock-process">已读取 skin.ts · 3 处变量同步</div>
              <div className="skin-mock-reply">
                参考 <span className="amo-ref file-link" data-ref-kind="file" data-ref-tag="文件"><IconFileSolid />error-context.md</span>、
                <span className="amo-ref file-chip msg-url" data-ref-kind="url" data-ref-tag="网页"><span className="amo-ref-label">github.com</span></span>、
                <span className="amo-ref skill-token" data-ref-kind="skill" data-ref-tag="技能">$code-review</span> 与{" "}
                <span className="amo-ref mention-token" data-ref-kind="action" data-ref-tag="指令">@快速提交</span>，
                普通代码如 <span className="skin-mock-code">compileSkinCss</span> 保持中性底。
                <pre className="skin-mock-pre">applySkin(activeSkin()); // 主窗口与 Focus 一起换</pre>
                <div className="skin-mock-diff">
                  <span style={{ color: skin.diffColors.add, background: `color-mix(in srgb, ${skin.diffColors.add} 16%, transparent)` }}>+ applySkin(starlight);</span>
                  <span style={{ color: skin.diffColors.del, background: `color-mix(in srgb, ${skin.diffColors.del} 16%, transparent)` }}>- legacyTheme();</span>
                </div>
              </div>
              <div className="skin-mock-canvas"><span>主控 · 独角鲸</span><i className="skin-mock-edge" /><span>执行 · 锤头鲨</span></div>
              <div
                key={showBotDrag && botDragDropSeq > 0 ? `drop-${botDragDropSeq}` : "composer"}
                className={`skin-mock-composer${showBotDrag ? " bot-drag-zone" : ""}`}
                data-drag-style={showBotDrag ? bs.dragStyle : undefined}
                data-bot-over={showBotDrag && botDragState === "over" ? "message" : undefined}
                data-bot-dropped={showBotDrag && botDragDropSeq > 0 ? "message" : undefined}
                style={showBotDrag ? ({ "--bd-c": "var(--m-accent)", "--bd-r": "calc(var(--m-radius) + 2px)" } as CSSProperties) : undefined}
              >
                <span>{showBotDrag ? (botDragState === "over" ? "松手即可插入机器人标签…" : "拖入机器人即可发消息…") : "继续这段会话…"}</span>
                <span className="skin-mock-send">↑</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 皮肤库卡片上的小色样：按皮肤自身的明暗模式展示，一眼区分深浅皮肤。 */
export function SkinSwatch({ skin }: { skin: SkinConfig }) {
  const p = deriveSkin(skin, skin.mode);
  const style = {
    "--sw-bg": p.chatHex,
    "--sw-side": deriveSkin({ ...skin, surfaceBg: "solid" }, skin.mode).nav,
    "--sw-accent": p.accent,
    "--sw-link": p.link,
    "--sw-line": skin.mode === "dark" ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.12)",
  } as CSSProperties;
  return (
    <span className="skin-swatch" style={style} aria-hidden="true">
      <span className="skin-swatch-side"><i /><i /></span>
      <span className="skin-swatch-main"><span className="skin-swatch-bar" /><span className="skin-swatch-link" /></span>
    </span>
  );
}
