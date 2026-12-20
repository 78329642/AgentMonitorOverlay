import { createRoot } from "react-dom/client";
import { RemoteConsole, type Bridge } from "./RemoteConsole.js";

declare global {
  interface Window {
    StudioDirect: { request(id: number, json: string): void; invitation(): string; focusTarget(): string|null; version():string; theme(light:boolean):void };
    directResponse(id: number, value: unknown, error: string): void;
  }
}
let id = 0;
const waiting = new Map<number, (value: unknown, error: string) => void>();
window.directResponse = (id, value, error) => { waiting.get(id)?.(value, error); waiting.delete(id); };
function native<T>(args: unknown,ms=28000): Promise<T> {
  return new Promise((resolve,reject) => {
    const key = ++id;
    const timeout = setTimeout(() => { waiting.delete(key); reject(new Error("连接超时，请检查网络后重试")); }, ms);
    waiting.set(key,(value,error) => { clearTimeout(timeout); if(error) reject(new Error(error)); else resolve(value as T); });
    window.StudioDirect.request(key, JSON.stringify(args));
  });
}
const bridge: Bridge = {
  phone:op=>native({op},120000),
  inbox:input=>native({op:"focus",...input}),
  discover:id=>native({op:"discover",id}),
  takeFocus(){
    try {
      const t=JSON.parse(window.StudioDirect.focusTarget()||"null");
      if(t?.page==="focus")return {page:"focus",peer:"",task:"",session:"",item:""};
      if(t&&[t.peer,t.task,t.session,t.item].every(v=>typeof v==="string"&&v.length<=180)&&t.peer&&(t.task||t.session))return t;
    }catch{ /* Ignore invalid notification extras. */ }
  },
  vault:{
    read: async <T,>(key:string)=>(await native<{data?:T}>({op:"read",key})).data,
    save:(key,data)=>native({op:"save",key,data}),
    clear:key=>native({op:"clear",key}),
  },
  version:JSON.parse(window.StudioDirect.version()),
  preview: html=>native({op:"preview",html}),
  copy: text=>native({op:"copy",text}),
  checkGithub: beta=>native({op:"githubCheck",beta},60000),
  install: (id,sha256,github)=>native({op:"install",id,sha256,github},240000),
  state:()=>native({op:"state"}),
  change:input=>native(input),
  run:(id,action)=>native({op:"command",id,action}),
};
let appliedTheme:string|undefined;
new MutationObserver(()=>{
  const element=document.querySelector<HTMLElement>(".rw");
  if(element&&element.dataset.theme!==appliedTheme){appliedTheme=element.dataset.theme;window.StudioDirect.theme(appliedTheme==="light");}
}).observe(document.getElementById("root")!,{attributes:true,attributeFilter:["data-theme"],subtree:true,childList:true});
createRoot(document.getElementById("root")!).render(<main className="remote-phone"><RemoteConsole mobile bridge={bridge} invite={window.StudioDirect.invitation()}/></main>);
