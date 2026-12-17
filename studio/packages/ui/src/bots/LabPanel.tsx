import { useState } from "react";
import type { StudioBot } from "@amo-studio/protocol";
import { showError } from "../lib/toast.js";
import type { BotActionProps } from "./BotActions.js";
import { useLab, labNames, setLab } from "./labFlags.js";
import { LabGuide } from "./LabGuide.js";
import { LabRelay } from "./LabRelay.js";
import { LabTools } from "./LabTools.js";
import { LabStatus } from "./LabStatus.js";
import type { Stop } from "./guideStops.js";
import "./labPanel.css";

const sections = [
  ["工作状态", [66,75,77,78,79,80,81,82,83,84,86,89,91,92]],
  ["协作交接", [67,71,72,73,87]],
  ["记忆与工具", [68,70,88,90]],
  ["带我看", [65,93]],
  ["玩法开关", []],
] as const;
type Page = typeof sections[number][0];
function Switches() {
  const enabled = useLab();
  const all = labNames.map((_,i)=>62+i);
  function change(ids:number[], yes:boolean) { if (!setLab(ids,yes)) showError("本机无法保存玩法设置。"); }
  return <div className="bot-brief">
    <p>开关保存在本机。关闭会隐藏相应入口，不删除已保存的记忆，也不会停止已经发出的请求。原有 01–33 保留。</p>
    <div className="bot-brief-picks"><button className="btn-ghost small" onClick={()=>change(all,false)}>关闭全部新增玩法</button>
      <button className="btn-ghost small" onClick={()=>change(all,true)}>全部开启</button></div>
    <div className="lab-switches">{labNames.map((name,i)=><label key={i}><input type="checkbox" checked={enabled(i+62)} onChange={e=>change([62+i],e.target.checked)}/><b>{62+i}</b>{name}</label>)}</div>
    <p>94 允许把单个头像拖出窗口，松手后读取落点信息。96 同时截取落点附近的可见画面供本机预览。两项都开启时，拖动头像到截图起点，按 Alt 继续拖动框选，松开左键就把选区加入草稿。按 Shift + Alt 开始框选可隐藏工作台。发送前请检查隐私内容。</p>
  </div>;
}
export function LabPanel(props: BotActionProps & {bot:StudioBot; onClose():void; onBusy(b:boolean):void; busy:boolean; start(stops:Stop[]):void; seed?:string}) {
  const enabled = useLab();
  const [chosen,choose] = useState<Page>(props.seed ? "记忆与工具" : "工作状态");
  const tabs = sections.filter(([,ids])=>!ids.length || ids.some(enabled));
  const page = tabs.find(([name])=>name === chosen)?.[0] || tabs[0]![0];
  return <div className="lab-panel">
    <div className="bot-brief-picks lab-tabs">{tabs.map(([name])=><button className="btn-ghost small" key={name} disabled={props.busy} aria-pressed={name===page} onClick={()=>choose(name)}>{name}</button>)}</div>
    <div key={page} className="lab-content">{page==="玩法开关" ? <Switches/> : page==="带我看" ? <LabGuide {...props}/> :
      page==="协作交接" ? <LabRelay {...props}/> : page==="记忆与工具" ? <LabTools {...props}/> : <LabStatus {...props}/>}</div>
  </div>;
}
