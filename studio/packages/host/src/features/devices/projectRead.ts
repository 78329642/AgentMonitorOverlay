import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, realpath, open, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { DeviceError } from "./transport.js";
import type { DeviceResult } from "@amo-studio/protocol";

const blocked=()=>new DeviceError("该文件不支持预览或不在授权项目内");
const allowed=(s:string)=>!!s&&!/^[.]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|credential|secret|password|private[-_]?key|api[-_]?key|token|keystore|auth\.json|\.(pem|key|pfx|crt|p12|jks)$/i.test(s);
const text=/\.(cs|ts|tsx|js|jsx|mjs|cjs|jsonc?|css|scss|less|html?|vue|xml|md|txt|csv|sql|py|c|h|cpp|hpp|java|kt|swift|rs|go|lua|toml|ya?ml|shader|hlsl|gradle|diff|patch|log|ps1|sh)$/i;
const run=promisify(execFile);
export async function projectRead(root:string,type:"source"|"files"|"git"|"diff",path:string):Promise<Pick<DeviceResult,"entries"|"content">>{
  const parts=path?path.split("/"):[];
  if(parts.some(p=>!allowed(p)))throw blocked();
  const base=await realpath(root);
  let target=base,deleted=false;
  for(const part of parts){
    target=join(target,part);
    const meta=await lstat(target).catch(e=>{
      // Git can still describe a deleted file even if its parent directory has disappeared.
      if(type==="diff"&&e.code==="ENOENT")return undefined;
      throw blocked();
    });
    if(!meta){deleted=true;break;}
    if(meta.isSymbolicLink())throw blocked();
  }
  if(!deleted&&relative(base,await realpath(target))!==parts.join(sep))throw blocked();
  if(type==="files"){
    if(!(await lstat(target)).isDirectory())throw blocked();
    const entries=(await readdir(target,{withFileTypes:true})).filter(e=>allowed(e.name)&&(e.isDirectory()||e.isFile()&&text.test(e.name)))
      .map(e=>({name:e.name,directory:e.isDirectory()})).sort((a,b)=>Number(b.directory)-Number(a.directory)||a.name.localeCompare(b.name));
    return {entries:entries.slice(0,1200),content:entries.length>1200?"仅显示前 1200 项":undefined};
  }
  if((type==="source"||type==="diff")&&!text.test(path))throw blocked();
  if(type==="source"||type==="diff"&&!deleted){
    const meta=await lstat(target);
    if(!meta.isFile()||meta.nlink!==1||meta.size>512000)throw blocked();
    if(type==="source"){
      const file=await open(target,"r");
      try{
        const st=await file.stat();
        if(st.ino!==meta.ino||st.dev!==meta.dev||st.nlink!==1||st.size>512000)throw blocked();
        const buf=Buffer.alloc(st.size);
        const {bytesRead}=await file.read(buf,0,buf.length,0);
        if(buf.includes(0))throw blocked();
        return {content:buf.toString("utf8",0,bytesRead)};
      }finally{await file.close();}
    }
  }
  const git=async(...args:string[])=>(await run("git",["--no-optional-locks","--literal-pathspecs","-c","core.fsmonitor=false","-c","diff.external=", ...args],{cwd:base,windowsHide:true,timeout:7000,maxBuffer:700000,encoding:"utf8"})).stdout;
  const repository=await realpath((await git("rev-parse","--show-toplevel")).trim()).catch(()=>{throw blocked();});
  const prefix=relative(repository,base);
  if(prefix.startsWith("..")||prefix.includes(":"))throw blocked();
  if(type==="git"){
    const lines=(await git("status","--porcelain=v1","-z","--no-renames","--untracked-files=all","--",".")).split("\0").map(line=>prefix?line.slice(0,3)+line.slice(4+prefix.length):line);
    return {entries:lines.filter(l=>text.test(l.slice(3))&&l.slice(3).split("/").every(allowed)).slice(0,1000).map(l=>({name:l.slice(3),directory:false,state:l.slice(0,2).trim()}))};
  }
  const args=["--no-ext-diff","--no-textconv","--no-renames","--",path];
  const staged=await git("diff","--cached",...args),working=await git("diff",...args);
  return {content:[staged&&"已暂存\n"+staged,working&&"工作区\n"+working].filter(Boolean).join("\n\n")||"没有文本差异"};
}
