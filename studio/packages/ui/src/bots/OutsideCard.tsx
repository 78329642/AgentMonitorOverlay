import { useRef, useState, type PointerEvent } from "react";
import type { OutsideDrop } from "../../../app/src/outside-view.js";
import { useLab } from "./labFlags.js";
import "./outsideCard.css";

import type { BeginPreparation } from "./BotDesktop.js";

type Props = {
  beginPreparation: BeginPreparation;
  entry: OutsideDrop; disabled: boolean; dismiss():void; append(text:string):void;
  addImage(file:File):void; addPath(path:string):void; preview(file:File):void;
};
type Point = { x:number; y:number };
const types: Record<OutsideDrop["kind"], string> = {web:"网页",video:"视频",image:"图片或贴图",file:"本机文件",window:"窗口"};
const questions = {
  web:"请分析这张网页截图中的布局、视觉层次和交互问题。",
  image:"请分析图中的布局、颜色和组件，给出还原步骤。",
  video:"请分析这个视频画面的构图和关键细节。",
  file:"请只读检查指定文件，说明用途和可能的问题。",
  window:"请根据这张截图解释当前画面，并说明可以怎样改进。",
};
export function OutsideCard({entry,disabled,dismiss,append,addImage,addPath,preview,beginPreparation}:Props) {
  const enabled=useLab();
  const [selection,setSelection]=useState<{a:Point;b:Point}>();
  const [error,setError]=useState("");
  const img=useRef<HTMLImageElement>(null);
  const {kind,path}=entry;
  const num=kind==="web" && enabled(95) ? "95" : kind==="video" && enabled(98) ? "98" : kind==="file" && enabled(97) ? "97" : enabled(96) ? "96" : "94";
  function pos(e:PointerEvent):Point {
    const r=e.currentTarget.getBoundingClientRect();
    return {x:Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y:Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))};
  }
  const box=selection && {left:Math.min(selection.a.x,selection.b.x),top:Math.min(selection.a.y,selection.b.y),
    w:Math.abs(selection.a.x-selection.b.x),h:Math.abs(selection.a.y-selection.b.y)};
  async function picture() {
    const image=img.current;
    if (!image || !image.naturalWidth || disabled) return;
    const job = beginPreparation();
    if (!job) return;
    try {
      const {naturalWidth:w,naturalHeight:h}=image;
      const area=box ?? {left:0,top:0,w:1,h:1};
      const canvas=document.createElement("canvas");
      canvas.width=Math.round(area.w*w);canvas.height=Math.round(area.h*h);
      if (canvas.width<2 || canvas.height<2) throw new Error("请重新框选区域。");
      canvas.getContext("2d")!.drawImage(image,area.left*w,area.top*h,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
      if (!job.current() || image!==img.current) return;
      if (!blob) throw new Error("无法读取画面，请尝试粘贴截图。");
      addImage(new File([blob],"窗外取景.png",{type:"image/png"}));
      append(questions[kind]); dismiss();
    } catch(e) { setError(String(e)); }
    finally { job.finish(); }
  }
  const current=useRef<HTMLDivElement>(null);
  async function media() {
    if (!path || disabled || !window.amo?.outsideMedia) return;
    const job = beginPreparation();
    if (!job) return;
    try {
      const bytes=await window.amo.outsideMedia(entry.token);
      if (!job.current() || !current.current) return;
      const ext=path.split(".").pop()!.toLowerCase();
      const type=kind==="video" ? "video/"+(ext==="m4v"?"mp4":ext) : "image/"+(ext==="jpg"?"jpeg":ext);
      const file=new File([new Uint8Array(bytes)],entry.title,{type});
      if (kind==="video") preview(file);
      else { addImage(file); append(questions.image); }
      dismiss();
    } catch(e) { setError(String(e)); }
    finally { job.finish(); }
  }
  return <div ref={current} className="outside-card" data-testid="outside-card">
    <div><b>{num}</b><strong>{types[kind]} · 本机预览</strong><button className="btn-ghost small" onClick={dismiss}>丢弃</button></div>
    <p>{entry.title}</p>
    {entry.url && enabled(95) && <p>{entry.url}</p>}
    {path && enabled(97) && <p>{path}</p>}
    {entry.detail && <small>{entry.detail}</small>}
    {entry.preview && enabled(96) ? <>
      <div className="outside-region" onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);const p=pos(e);setSelection({a:p,b:p});}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){const b=pos(e);setSelection(old=>old && {...old,b});}}}
        onPointerUp={e=>{const b=pos(e);setSelection(old=>old && {...old,b});}} onPointerCancel={()=>setSelection(undefined)}>
        <img ref={img} src={entry.preview} draggable={false} alt="落点附近画面"/>
        {box && <i style={{left:box.left*100+"%",top:box.top*100+"%",width:box.w*100+"%",height:box.h*100+"%"}}/>}
      </div>
      <small>可拖框裁剪，注意避开隐私信息。只发送加入草稿的内容。</small>
    </> : <small>当前没有画面，可粘贴截图或拖入文件。</small>}
    <div>
      {entry.preview && enabled(96) && <button disabled={disabled} className="btn-primary small" onClick={()=>void picture()}>{box?"加入选区":"加入画面"}</button>}
      {box && <button className="btn-ghost small" onClick={()=>setSelection(undefined)}>重选</button>}
      {entry.url && enabled(95) && <button className="btn-ghost small" disabled={disabled} onClick={()=>append("请阅读并总结网页，无法访问时请说明。\n"+entry.title+"\n"+entry.url)}>引用网页</button>}
      {path && enabled(97) && <button disabled={disabled} className="btn-ghost small" onClick={()=>{addPath(path);append(questions.file);}}>引用路径</button>}
      {path && ((kind==="video" && enabled(98)) || (kind==="image" && enabled(96))) && <button disabled={disabled} className="btn-ghost small" onClick={()=>void media()}>{kind==="video"?"打开视频选帧":"加入原图"}</button>}
    </div>
    {error && <small role="alert">{error}</small>}
  </div>;
}
