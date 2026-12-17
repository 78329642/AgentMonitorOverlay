// A pointer-only overlay. It has no Studio bridge, Host token or access to the page underneath.
import electron = require("electron");
// The application tsconfig is Node-only. Describe just the isolated overlay DOM.
type OverlayNode = {src:string; hidden:boolean; style:{left:string; top:string; width:string; height:string}; textContent:string; classList:{add(name:string):void; toggle(name:string,force:boolean):void}; addEventListener(name:string,cb:(e:Pointer)=>void):void;setPointerCapture(id:number):void};
type Pointer = {clientX:number;clientY:number;button:number;buttons:number;pointerId:number;key:string;preventDefault():void;stopPropagation?():void};
declare const window:{addEventListener(name:string,cb:(e:Pointer)=>void):void};
declare const document:{body:OverlayNode;querySelector(selector:string):OverlayNode|null};
declare const innerWidth:number, innerHeight:number;
electron.ipcRenderer.once("outside:region-init",()=>{
  const hint = document.querySelector("span")!;
  let start: {x:number;y:number} | undefined, pointerId:number;
  const cancel = () => electron.ipcRenderer.send("outside:region-update",null);
  const update = (e:Pointer,finish=false) => {
    if (!start || pointerId !== e.pointerId) return;
    electron.ipcRenderer.send("outside:region-update",start,{x:e.clientX,y:e.clientY},finish);
    if (finish) start=undefined;
  };
  // The original robot drag may release either button over this window.
  // Ignore both releases and the resulting context menu until a new press.
  window.addEventListener("contextmenu",e=>e.preventDefault());
  window.addEventListener("keydown",e=>{if(e.key==="Escape") cancel();});
  window.addEventListener("mousedown",e=>{if(e.button===2) cancel();});
  window.addEventListener("pointerdown",e=>{
    if (e.button!==0 || e.buttons!==1 || start) return;
    document.body.setPointerCapture(e.pointerId);
    pointerId=e.pointerId;
    start={x:e.clientX,y:e.clientY};
    hint.textContent="松开左键加入草稿";
    update(e);
  });
  window.addEventListener("pointermove",e=>update(e));
  window.addEventListener("pointerup",e=>{if(e.button===0) update(e,true);});
  window.addEventListener("pointercancel",()=>{if(start) cancel();});
  document.body.classList.add("active");
});
electron.ipcRenderer.on("outside:region", (_event, rect?:Electron.Rectangle, tag?:{x:number;y:number;text:string}, retry?:boolean) => {
  const box = document.querySelector("div")!, label = document.querySelector("output")!, tip = document.querySelector("section")!;
  box.classList.toggle("empty",!rect);
  label.hidden=!tag;
  if (rect && tag) {
    Object.assign(box.style, {left:rect.x+"px", top:rect.y+"px", width:rect.width+"px", height:rect.height+"px"});
    label.textContent = tag.text;
    label.style.left = tag.x+"px";
    label.style.top = tag.y+"px";
    const nearTop = Math.min(rect.y,tag.y)<64;
    tip.classList.toggle("bottom",nearTop);
    tip.hidden=nearTop && Math.max(rect.y+rect.height,tag.y+24)>innerHeight-64;
  } else {
    Object.assign(box.style,{left:"",top:"",width:"",height:""});
    tip.hidden=false;
  }
  if (retry) document.querySelector("span")!.textContent="选区太小，请按住左键重新框选";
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
