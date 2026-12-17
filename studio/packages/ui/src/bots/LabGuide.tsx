import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { acceptsBotMessages, type BotRequest, type StudioBot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { BotAvatar } from "./BotAvatar.js";
import { pending } from "./duoRound.js";
import { useLab } from "./labFlags.js";
import { guideSteps, guidePrompt, visibleStops, type Stop } from "./guideStops.js";
import { readSurface } from "./botSurface.js";

export function LabGuide({ bot, link, live, start }: { bot: StudioBot; link: HostLink; live: boolean; start(stops: Stop[]): void }) {
  const enabled = useLab();
  const [stops] = useState(visibleStops);
  const [request,setRequest] = useState<BotRequest>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const id = useRef(crypto.randomUUID());
  const prompt = guidePrompt(stops);
  const waiting = request && pending(request);
  useEffect(() => {
    if (!waiting || !request || !live) return;
    let gone = false, timer: number;
    async function refresh() {
      try {
        const rows = await call(link,"GET /api/bot-requests");
        if (gone) return;
        const found = rows.find(r => r.botId === bot.id && r.id === id.current);
        if (!found) { setError("最近的请求里没有找到这条记录，请查看聊天。"); return; }
        setRequest(found); setError("");
        if (!pending(found)) return;
      } catch { if (gone) return; setError("暂时无法读取回执，正在重试。"); }
      timer = window.setTimeout(refresh, 1600);
    }
    timer = window.setTimeout(refresh, 900);
    return () => { gone = true; clearTimeout(timer); };
  }, [link, waiting, bot.id, live]);
  async function send() {
    setBusy(true); setError("");
    try { setRequest(await call(link,"POST /api/bots/:id/requests",{ id: bot.id },{ id: id.current, text: prompt, destination: "new" })); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  if (!stops.length) return <p>请先打开有任务卡的看板或有消息的会话，再从左栏进入工位。</p>;
  const guided = guideSteps(stops,request?.result || "");
  return <div className="bot-brief">
    {enabled(93) && <>
      <p>93 · 带你逐个查看当前页面的对象。可直接播放，也可请 {bot.name} 根据以下标题安排顺序和检查建议。只移动虚拟指针。</p>
      <div className="bot-brief-picks">
        <button className="btn-primary" onClick={() => start(stops)}>本地带看</button>
        {!request && <button className="btn-ghost" disabled={busy || !live || !acceptsBotMessages(bot) || prompt.length > 20000} onClick={() => void send()}>发送标题，请 AI 规划</button>}
      </div>
      <details className="bot-brief-preview"><summary>查看将发送的内容 · 新开聊天</summary><pre>{prompt}</pre></details>
      {error && <p role="alert">{error}</p>}
      {waiting && <p>等待路线，离开本页后可在机器人聊天中查看回复。</p>}
      {request && !waiting && (guided.length ? <><p>{guided.map(s=>s.title).join(" → ")}</p><button className="btn-primary" onClick={()=>start(guided)}>按 AI 路线带看</button></> :
        <p>没有匹配到编号。可使用本地带看，原回复保留在聊天中。</p>)}
    </>}
    {enabled(65) && <section><strong>65 · 聚光灯</strong><p>点一项，直接在原来的位置标出来。</p>
      {stops.map((s,i) => <button key={i} className="bot-pocket-row" onClick={() => start([s])}><span>{i+1}　{s.title}</span><small>定位 ↗</small></button>)}
    </section>}
  </div>;
}

export function Tour({ bot, stops, close }: { bot: StudioBot; stops: Stop[]; close(): void }) {
  const [index,move] = useState(0);
  const [play,auto] = useState(false);
  const [rect,place] = useState<DOMRect>();
  const step = stops[index]!;
  const last = index === stops.length-1;
  useLayoutEffect(() => {
    const el = step.element;
    let raf = 0, prev = "";
    function update() {
      const r = el.getBoundingClientRect();
      const visible = el.isConnected && r.width && r.height && r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0;
      const key = visible ? [r.x,r.y,r.width,r.height].join() : "gone";
      if (key !== prev) { prev = key; place(visible && readSurface(el,el)?.key === step.key ? r : undefined); }
      raf = requestAnimationFrame(update);
    }
    update();
    return () => cancelAnimationFrame(raf);
  },[step]);
  useEffect(() => {
    if (!play || last) return;
    const t = window.setTimeout(() => move(index+1),4500);
    return () => clearTimeout(t);
  }, [play,index,last]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener("keydown",key,true);
    return () => window.removeEventListener("keydown",key,true);
  },[close]);
  const w = Math.min(innerWidth-20,340);
  const left = rect ? Math.max(10,Math.min(innerWidth-w-10,rect.right + w + 22 < innerWidth ? rect.right+14 : rect.left-w-14)) : 10;
  return createPortal(<div className="lab-tour" data-testid="lab-tour">
    {rect && <div className="lab-spot" style={{left:rect.x-3,top:rect.y-3,width:rect.width+6,height:rect.height+6}}>
      <svg aria-hidden="true" viewBox="0 0 32 36" width="28" height="32" style={{position:"absolute",right:-8,bottom:-10}}>
        <path d="M2 2L29 17L18 19L24 31L17 34L11 22L4 29Z" fill="var(--primary)" stroke="white" strokeWidth="2" strokeLinejoin="round"/>
      </svg>
    </div>}
    <div className="lab-balloon" style={{left,top: Math.max(8,Math.min(innerHeight-215,rect?.y || 12)),width:w}}>
      <div><BotAvatar name={bot.name} avatar={bot.avatar} size={28}/><b>{bot.name} · {index+1} / {stops.length}</b></div>
      <strong>{step.title}</strong><p>{rect ? step.note : "原目标已离开视图，可跳过本项。"}</p>
      <div>{stops.length > 1 && <><button className="btn-ghost small" disabled={!index} onClick={()=>{auto(false);move(index-1)}}>上一步</button>
        <button className="btn-ghost small" disabled={last} onClick={()=>auto(!play)}>{play && !last ? "暂停" : "自动播放"}</button>
        <button className="btn-ghost small" disabled={last} onClick={()=>{auto(false);move(index+1)}}>下一步</button></>}
        <button className="btn-primary small" onClick={close}>结束</button></div>
    </div>
  </div>,document.body);
}
