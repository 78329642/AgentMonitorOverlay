// A pointer-only overlay. It has no Studio bridge, Host token or access to the page underneath.
import electron = require("electron");
// The application tsconfig is Node-only. Describe just the isolated overlay DOM.
type OverlayNode = {src:string; hidden:boolean; style:{left:string; top:string; width:string; height:string}; textContent:string; classList:{add(name:string):void; toggle(name:string,force:boolean):void}; addEventListener(name:string,cb:(e:Pointer)=>void):void};
type Pointer = {clientX:number;clientY:number;button:number;key:string;preventDefault():void;stopPropagation?():void};
declare const window:{addEventListener(name:string,cb:(e:Pointer)=>void):void};
declare const document:{body:OverlayNode;querySelector(selector:string):OverlayNode|null};
declare const innerWidth:number, innerHeight:number;
electron.ipcRenderer.on("outside:region", (_event, rect:Electron.Rectangle, tag:{x:number;y:number;text:string}) => {
  const box = document.querySelector("div")!, label = document.querySelector("output")!;
  Object.assign(box.style, {left:rect.x+"px", top:rect.y+"px", width:rect.width+"px", height:rect.height+"px"});
  label.textContent = tag.text;
  label.style.left = tag.x+"px";
  label.style.top = tag.y+"px";
  box.hidden=label.hidden=false;
});
electron.ipcRenderer.on("outside:flip", (_event, above:boolean) => document.body.classList.toggle("above", above));
electron.ipcRenderer.on("outside:paint", (_event, icon:string, picking:boolean, initial:{clientX:number;clientY:number} | null, name?:string) => {
  const badge = document.querySelector("div")!;
  const image = document.querySelector("img")!;
  image.hidden = !icon;
  document.querySelector("i")!.hidden = !!icon;
  if (icon) image.src = icon;
  if (!picking || !initial) {
    document.querySelector("strong")!.textContent = name || "机器人";
    return;
  }
  document.body.classList.add("picking");
  document.querySelector("span")!.textContent = "94 · 点击取景预览　Esc 取消";
  badge.hidden = true;
  const position = (e: {clientX:number;clientY:number}) => {
    badge.hidden = false;
    badge.style.left = Math.max(0,Math.min(innerWidth-270,e.clientX+12))+"px";
    badge.style.top = Math.max(0,Math.min(innerHeight-65,e.clientY+12))+"px";
  };
  if (initial.clientX>=0 && initial.clientX<innerWidth && initial.clientY>=0 && initial.clientY<innerHeight) position(initial);
  const cancelBtn = document.querySelector("#cancelPick");
  cancelBtn?.addEventListener?.("mouseup", e => { e.stopPropagation?.(); electron.ipcRenderer.send("outside:choose", false); });
  const bar = document.querySelector(".cancel-bar");
  bar?.addEventListener?.("mouseup", e => { e.stopPropagation?.(); });
  window.addEventListener("mousemove",position);
  window.addEventListener("mouseleave",()=>{badge.hidden=true;});
  window.addEventListener("contextmenu",e=>e.preventDefault());
  window.addEventListener("mouseup",e=>electron.ipcRenderer.send("outside:choose", e.button===0));
  window.addEventListener("keydown",e=>{if(e.key==="Escape") electron.ipcRenderer.send("outside:choose",false);});
});
