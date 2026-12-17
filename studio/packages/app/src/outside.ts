import { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, nativeImage, screen, type Point } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { open } from "node:fs/promises";
import { inspectOutside } from "./outside-target.js";
import { beside, outsideClip, regionArea, regionClip, regionOutline, releaseFrame, reviewPoint, type DragFace, type OutsideDelivery, type OutsideDrop, type ReviewMaterial } from "./outside-view.js";
import { outsideGhost } from "./outside-ghost.js";
import { reviewDrag } from "./review-drag.js";

const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>body{margin:0;overflow:hidden;user-select:none}body.picking{background:#101d3210;height:100vh;cursor:crosshair}
div{position:absolute;display:flex;align-items:center;font:600 14px "Microsoft YaHei";color:white;filter:drop-shadow(0 5px 8px #0004)}
[hidden],.picking strong{display:none}img,i{width:45px;height:45px;border-radius:50%;text-align:center;font:30px/45px sans-serif}
.picking div{gap:9px;border-radius:32px;background:#202845f5;padding:6px 15px 6px 6px;border:2px solid #879bff}
body:not(.picking) div{width:100%;top:13px;flex-direction:column;gap:3px}
body:not(.picking).above div{top:auto;bottom:13px;flex-direction:column-reverse}
body:not(.picking) :is(img,i){background:#f5f7ff;outline:2px solid #7186fa;box-shadow:0 0 0 6px #7186fa55}
body:not(.picking) :is(strong,span){max-width:258px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;border-radius:16px;padding:0 10px;line-height:22px}
strong{margin-top:5px;background:#202845f5;border:1px solid #879bff}.above strong{margin:0 0 5px}
body:not(.picking) span{font-size:12px;background:#485bca}
.cancel-bar{display:none;position:fixed;top:18px;left:50%;transform:translateX(-50%);gap:12px;align-items:center;padding:8px 14px;border-radius:999px;background:#111624f5;border:1px solid #879bff88;color:#e8eeff;font:500 13px "Microsoft YaHei";cursor:default;z-index:10;box-shadow:0 12px 32px #0009}
body.picking .cancel-bar{display:flex}
.cancel-bar button{border:1px solid #f26d8577;background:#f26d8528;color:#ffb8c6;border-radius:999px;padding:4px 12px;font:600 12px "Microsoft YaHei";cursor:pointer}
.cancel-bar button:hover{background:#f26d8548;color:#fff}</style>
<section class="cancel-bar"><span>点击桌面任意窗口取景 · 右键或按 Esc 取消</span><button type="button" id="cancelPick">取消取景</button></section>
<div><img alt="" hidden><i hidden>🤖</i><strong></strong><span>94 · 松手取景预览 · 不自动发送</span></div>`;

const regionHtml = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body{margin:0;overflow:hidden;background:transparent;pointer-events:none}
div{position:fixed;box-sizing:border-box;border:1px solid white;outline:1px solid #141b25}
output{position:fixed;padding:3px 8px;border-radius:5px;background:#141b25;color:white;white-space:nowrap;font:500 12px/18px "Segoe UI",sans-serif}
</style><div hidden></div><output hidden></output>`;

function captureSize({bounds,scaleFactor}:Electron.Display) {
  const scale = Math.min(scaleFactor,4096/Math.max(bounds.width,bounds.height));
  return {width:Math.round(bounds.width*scale),height:Math.round(bounds.height*scale)};
}

async function captureDisplay(display:Electron.Display) {
  const sources = await desktopCapturer.getSources({types:["screen"],thumbnailSize:captureSize(display)});
  const source = sources.find(s=>s.display_id===String(display.id)) ?? (sources.length===1 && screen.getAllDisplays().length===1 ? sources[0] : undefined);
  if (source && !source.thumbnail.isEmpty()) return source.thumbnail;
}

function isPoint(p:unknown): p is Point {
  return !!p && typeof p==="object" && "x" in p && "y" in p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

async function capturePreview(point: Point) {
  try {
    const display = screen.getDisplayNearestPoint(point);
    const {bounds} = display;
    const image = await captureDisplay(display);
    if (image) {
      const crop = image.crop(outsideClip(point,bounds,image.getSize()));
      if (!crop.isEmpty()) return "data:image/png;base64,"+crop.toPNG().toString("base64");
    }
  } catch { /* Metadata and a manual file drop are still available on protected desktops. */ }
}

async function scene(point: Point, preview?: Promise<string | undefined>): Promise<OutsideDrop> {
  const target = await inspectOutside(screen.dipToScreenPoint(point)).catch(()=>({kind:"window" as const,title:"窗外取景"}));
  return { ...target, token:randomUUID(), preview: await preview };
}

export function installOutside(main: BrowserWindow, preload:string, testing:boolean, openAssistant:(id:string)=>Promise<BrowserWindow>, owns:(win:BrowserWindow)=>boolean) {
  const pending = new WeakMap<BrowserWindow,OutsideDelivery>();
  const active = new WeakMap<BrowserWindow,OutsideDrop>();
  const pickers = new Set<BrowserWindow>();
  const reviews = reviewDrag(main, testing);
  const ghost = outsideGhost(bounds => overlay(bounds), testing);
  let timer: NodeJS.Timeout | undefined, idle:NodeJS.Timeout | undefined;
  let selecting: ((at?: Point) => void) | undefined;
  let region: { end:Point; released:boolean; paint?:()=>void } | undefined;
  let opacity: number | undefined;
  let working = false, hidden = false, capture = false, escRegistered = false;
  const owner = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !main.isDestroyed() && event.sender===main.webContents && event.senderFrame===event.sender.mainFrame;
  const desk = (event: Electron.IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !owns(win) || event.senderFrame!==win.webContents.mainFrame) throw new Error("请在桌面助手预览。");
    return win;
  };
  const point = () => testing ? (globalThis as {__amoOutsidePoint?:Point}).__amoOutsidePoint ?? {x:240,y:180} : screen.getCursorScreenPoint();
  // Use the pointer event's position, not a later cursor sample after the IPC queue drains.
  // Outside the workbench, the cursor may have crossed into a different DPI domain.
  function regionPoint(client:Point) {
    if (testing) return client;
    const bounds = main.getContentBounds(), zoom = main.webContents.getZoomFactor();
    const x = Math.round(client.x * zoom), y = Math.round(client.y * zoom);
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return point();
    return { x:bounds.x+x, y:bounds.y+y };
  }
  function clearGhost(releasing = false) {
    clearInterval(timer); clearTimeout(idle);
    timer = undefined;
    if (!releasing) reviews.clear();
    ghost.stop();
  }
  function restore() {
    if (hidden && !main.isDestroyed()) main.showInactive();
    hidden = false;
    if (opacity !== undefined && !main.isDestroyed()) main.setOpacity(opacity);
    opacity = undefined;
  }
  function clearPickers() {
    selecting = undefined;
    region = undefined;
    clearTimeout(idle);
    if (escRegistered) {
      try { globalShortcut.unregister("Escape"); } catch { /* ignore */ }
      escRegistered = false;
    }
    for (const win of pickers) if (!win.isDestroyed()) win.destroy();
    pickers.clear();
  }
  function cancel() { clearGhost(); ghost.destroy(); selecting?.(); clearPickers(); restore(); }
  function overlay(bounds:Electron.Rectangle, icon?:string, outline = false) {
    const picking = icon !== undefined;
    const win = new BrowserWindow({ ...bounds, ...(testing ? { x:-32000,y:-32000 } : {}), frame:false, transparent:true, hasShadow:false, show:false,
      skipTaskbar:true, alwaysOnTop:true, resizable:false, movable:false, focusable:picking && !testing, fullscreenable:false,
      webPreferences:{preload:join(dirname(preload),"outside-preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false} });
    if (!picking) win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    win.webContents.on("will-navigate",e=>e.preventDefault());
    if (picking || outline) {
      const loadGuard = setTimeout(() => { if (!win.isDestroyed() && selecting) cancel(); }, 1800);
      win.once("closed", () => {
        clearTimeout(loadGuard);
        if (selecting && pickers.has(win)) cancel();
      });
      win.webContents.once("did-finish-load",()=>{
        clearTimeout(loadGuard);
        if (win.isDestroyed()) return;
        win.webContents.setZoomFactor(1);
        if (outline) return;
        const p=point();
        win.webContents.send("outside:paint",icon,picking,{clientX:p.x-bounds.x,clientY:p.y-bounds.y});
        if (!testing) {
          if (screen.getDisplayNearestPoint(p).id===screen.getDisplayMatching(bounds).id) win.show();
          else win.showInactive();
        }
      });
    }
    void win.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(outline ? regionHtml : html)).catch(()=>{ if (!win.isDestroyed()) cancel(); });
    return win;
  }
  async function showDraft(id:string, at:Point, clip:OutsideDelivery) {
    restore();
    if (main.isDestroyed()) return;
    const win = await openAssistant(id);
    if (!testing) {
      const pos = beside(at,screen.getDisplayNearestPoint(at).workArea,win.getBounds());
      win.setPosition(pos.x,pos.y);
    }
    pending.set(win,clip);
    win.webContents.send("outside:available");
  }
  async function deliver(id:string, at:Point): Promise<ReviewMaterial | undefined> {
    working = true;
    try {
      const shot = !testing && capture ? () => capturePreview(at) : undefined;
      const { item, preview } = await releaseFrame(reviews.covered(at), identified => reviews.drop(at, identified), shot);
      if (item) return item;
      // The test renderer must never read the user's real screen or inspect other apps.
      const fixture = (globalThis as {__amoOutside?:OutsideDrop}).__amoOutside;
      const clip = testing ? { ...(fixture ?? {kind:"window" as const,title:"窗外取景"}), preview:capture ? fixture?.preview : undefined, token:randomUUID() } :
        await Promise.race([scene(at,preview),new Promise<OutsideDrop>(resolve=>setTimeout(async()=>{
          resolve({ kind:"window", title:"窗外取景", token:randomUUID(), preview: await preview?.catch(()=>undefined) });
        },2800).unref())]);
      await showDraft(id,at,clip);
    } finally { working=false; restore(); }
  }
  ipcMain.on("outside:ghost",(event,icon:unknown,name:unknown,style:unknown)=>{
    if (!owner(event) || selecting || working) return;
    if (typeof icon!=="string") { clearGhost(); return; }
    if (timer || icon.length>60000 || (icon && !icon.startsWith("data:image/png;base64,"))) return;
    const face: DragFace = { icon, name: typeof name === "string" ? name.slice(0,120) : "", style: typeof style === "string" ? style.slice(0,24) : undefined };
    const zoom = main.webContents.getZoomFactor();
    const workbench = main.getContentBounds();
    let last: Point | undefined, overReview = false;
    reviews.start();
    const follow = () => {
      const at = point();
      const moved = !last || last.x !== at.x || last.y !== at.y;
      if (!moved && !reviews.tracking()) return;
      last = at;
      // The native cursor can re-enter before the renderer's pointermove reaches the bridge.
      if (!testing && reviewPoint(at,workbench,1)) { reviews.leave(); ghost.hide(); overReview = false; return; }
      const inside = reviews.move(at,face);
      if (inside) ghost.hide();
      else if (moved || overReview) ghost.move(at,face,zoom);
      overReview = inside;
    };
    follow();
    timer=setInterval(follow,16);
    idle=setTimeout(clearGhost,60000);
  });
  // The workbench retains pointer capture. A click-through window draws only the
  // outline and dimensions. No desktop image is requested until the button is up.
  async function selectRegion(id:string, start:Point, hide:boolean) {
    const display = testing ? undefined : screen.getDisplayNearestPoint(start);
    const bounds = display?.bounds ?? {x:0,y:0,width:860,height:520};
    const pixels = display ? captureSize(display) : bounds;
    const drag: NonNullable<typeof region> = { end:start, released:false };
    region = drag;
    const release = new Promise<Point | undefined>(resolve => { selecting = resolve; });
    try {
      if (!testing && hide) {
        opacity = main.getOpacity();
        main.setOpacity(0);
      }
      idle = setTimeout(cancel,30000);
      const win = overlay({x:start.x,y:start.y,width:112,height:34},undefined,true);
      pickers.add(win);
      const paint = () => {
        if (win.isDestroyed()) return;
        const outline = regionOutline(start,drag.end,bounds,pixels);
        if (!outline) {
          if (win.isVisible()) win.hide();
          return;
        }
        win.setBounds(testing ? {...outline.bounds,x:-32000,y:-32000} : outline.bounds);
        win.webContents.send("outside:region",outline.box,outline.label);
        if (!testing && !win.isVisible()) win.showInactive();
      };
      win.webContents.once("did-finish-load",()=>{
        if (region !== drag || drag.released) return;
        drag.paint = paint;
        paint();
      });
      const at = await release;
      if (!at || region !== drag) return;
      const area = regionArea(start,at,bounds);
      if (!regionClip(area,bounds)) throw new Error("选区太小，请重新拖动机器人截图。");
      // Remove the outline before the compositor supplies the live frame.
      pickers.delete(win);
      win.destroy();
      if (!testing) await delay(32);
      if (region !== drag) return;
      const image = display ? await captureDisplay(display) :
        nativeImage.createFromDataURL((globalThis as {__amoOutside?:OutsideDrop}).__amoOutside?.preview ?? "");
      if (region !== drag) return;
      if (!image || image.isEmpty()) throw new Error("无法截取屏幕，请重试或粘贴截图。");
      const rect = regionClip(area,image.getSize());
      if (!rect) throw new Error("选区太小，请重新拖动机器人截图。");
      clearPickers();
      working = true;
      try { await showDraft(id,at,{screenshot:image.crop(rect).toPNG()}); }
      finally { working = false; restore(); }
    } finally {
      if (region === drag) cancel();
    }
  }
  ipcMain.on("outside:region-update",(event,at:unknown,finish:unknown)=>{
    if (!owner(event) || !region || region.released) return;
    if (at === null) { cancel(); return; }
    if (!isPoint(at)) return;
    region.end = regionPoint(at);
    if (finish === true) {
      region.released = true;
      selecting?.(region.end);
    } else region.paint?.();
  });
  ipcMain.handle("outside:drop",async(event,id:unknown,pick:unknown,icon:unknown,allowCapture:unknown)=>{
    if (!owner(event) || typeof id!=="string" || !/^[\w-]{1,80}$/.test(id) || typeof icon!=="string" || icon.length>60000 || (icon && !icon.startsWith("data:image/png;base64,"))) throw new Error("无法识别机器人。");
    if (working || selecting) throw new Error("请先完成上一次取景。");
    if (typeof pick !== "boolean") {
      if (allowCapture !== true || !pick || typeof pick !== "object" || !("start" in pick) || !isPoint(pick.start) ||
          !("hide" in pick) || typeof pick.hide !== "boolean") throw new Error("无法开始框选截图。");
      clearGhost();
      ghost.destroy();
      return selectRegion(id,regionPoint(pick.start),pick.hide);
    }
    capture = allowCapture===true;
    const at = point();
    if (!pick && !testing && reviewPoint(at,main.getContentBounds(),1)) { clearGhost(); return; }
    clearGhost(!pick);
    if (!pick) return deliver(id,at);
    ghost.destroy();
    try {
      for(const display of screen.getAllDisplays()) pickers.add(overlay(display.bounds,icon));
      if (!testing && main.isVisible()) { hidden=true;main.hide(); }
      if (!testing) {
        try { escRegistered = globalShortcut.register("Escape", cancel); } catch { escRegistered = false; }
      }
      idle=setTimeout(cancel,15000);
      const chosen = await new Promise<Point | undefined>(resolve => { selecting = resolve; });
      if (chosen) return deliver(id,chosen);
    } catch (e) { cancel();throw e; }
  });
  ipcMain.on("outside:choose",(event,ok:unknown)=>{
    const win=BrowserWindow.fromWebContents(event.sender);
    if (!win || !pickers.has(win) || !selecting || event.senderFrame!==win.webContents.mainFrame) return;
    if (region) return;
    const choose=selecting,at=point();
    clearPickers();
    if (ok!==true) restore();
    choose(ok===true ? at : undefined);
  });
  ipcMain.handle("outside:take",event=>{
    const win=desk(event), clip=pending.get(win);
    if (clip) {
      pending.delete(win);
      if ("screenshot" in clip) return clip;
      const {preview:_,...metadata}=clip;
      active.set(win,metadata);
    }
    return clip;
  });
  // The renderer can request only the last file positively identified beneath this drop,
  // never a renderer-supplied path. Large videos stay available through the native file picker.
  ipcMain.handle("outside:media",async(event,token:unknown)=>{
    const entry=active.get(desk(event));
    if (!entry || token!==entry.token || !entry.path || !/^[a-z]:[\\/]/i.test(entry.path) ||
      !/\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v|mkv)$/i.test(entry.path)) throw new Error("请使用添加文件选择本机图片或视频。");
    const file=await open(entry.path,"r");
    try {
      const stat=await file.stat();
      if (!stat.isFile() || stat.size>64*1024*1024) throw new Error("请用添加文件选择大视频，支持直接在本机预览。");
      return await file.readFile();
    } finally { await file.close(); }
  });
  main.on("closed",cancel);
  main.webContents.on("render-process-gone",cancel);
  main.webContents.on("did-start-loading",cancel);
}
