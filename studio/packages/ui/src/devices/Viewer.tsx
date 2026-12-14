import { useEffect, useState } from "react";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { Bar, Busy } from "./controls.js";
import { fetchFile, reason, type Bridge } from "./model.js";
import { RichText } from "./Content.js";

export interface Source {itemId:string;index:number;name:string;image?:boolean}
export function Viewer({source,bridge,peer,sessionId,close}:{source:Source;bridge:Bridge;peer:string;sessionId:string;close:()=>void}) {
  const [error,show]=useState(""),[progress,update]=useState(0);
  const [file,ready]=useState<{mime:string;text?:string;url?:string}>();
  useEffect(()=>{
    const abort=new AbortController();
    let url="";
    void (async()=>{
      if(source.image) {
        const {image}=await bridge.run(peer,{op:"image",sessionId,itemId:source.itemId,index:source.index});
        if(!image?.match(/^data:image\/(png|jpeg|gif|webp);base64,/)) throw new Error("无法打开图片");
        if(!abort.signal.aborted)ready({url:image,mime:"image"});
      }else{
        const {mime,bytes}=await fetchFile(bridge,peer,sessionId,source.itemId,source.index,abort.signal,update);
        if(abort.signal.aborted)return;
        if(/^image\/(png|jpeg|gif|webp)$/.test(mime)){
          url=URL.createObjectURL(new Blob([bytes],{type:mime}));
          ready({url,mime});
        } else ready({mime,text:new TextDecoder().decode(bytes)});
      }
    })().catch(e=>{if(!abort.signal.aborted)show(reason(e));});
    return ()=>{abort.abort();if(url)URL.revokeObjectURL(url);};
  },[bridge,source,peer,sessionId]);
  const text=file?.text||"";
  const [limit,extend]=useState(80000);
  return <div className="rw-layer rw-viewer">
    <Bar title={source.name} back={close} sub="会话文件 · 只读"/>
    <div className="rw-scroll rw-padded">
      {error?<p className="rw-alert">{error}</p>:!file?<Busy text={"正在读取 "+progress+"%"}/>:file.url?<img src={file.url} alt={source.name}/>:
        <>{file.mime==="text/html"&&<>
          {bridge.preview&&<button className="rw-primary" onClick={()=>void bridge.preview!(text).catch(e=>show(reason(e)))}><ExternalLink size={17}/>打开离线 HTML 预览</button>}
          <p className="rw-hint">下方为源代码。交互预览在独立的离线窗口打开。</p></>}
          {file.mime==="text/markdown"?<RichText text={text.slice(0,limit)} bridge={bridge}/>:<pre>{text.slice(0,limit)}</pre>}
          {text.length>limit&&<button className="rw-link" onClick={()=>extend(limit+80000)}>继续显示</button>}
        </>}
      {file&&!source.image&&<p className="rw-note"><ShieldCheck size={16}/>文件校验通过</p>}
    </div>
  </div>;
}
