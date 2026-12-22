import type { ReleaseRequest } from "./release-delegation.js";

// Only controls routing. A mention or a keyword by itself never grants authority.
export function coordinatedMessage(text:string) {
  if (text.indexOf("@")===text.lastIndexOf("@")) return false;
  return /@[^@\s]+[\s\S]*@[^@\s]+/u.test(text) &&
    (/然后|接着|之后|再\s*@|通过后|完成后|修复完|再让|交给|依次|按顺序|接力|协作|协同|再由/u.test(text) ||
     /(?:修复|修好|验证|测试)[\s\S]*(?:提交|推送|发版|发布)|(?:提交|推送)[\s\S]*(?:发布|发版)/u.test(text));
}

// A complete, affirmative instruction can be delivered directly from the person's composer.
// Match the entire input. Quoted requests, conditions, prose and inferred details go to the AI for scoped dispatch.
export function directCollaboration(text:string, bots:readonly {id:string;name:string}[], holder?:string): Omit<ReleaseRequest,"operation"|"managerId"> | undefined {
  const request=text.trim();
  if (request.length>4000 || !request.startsWith("@")) return;
  const parts=request.split(/\s*[，,。\n]\s*(?:然后|再让|再由|接着|再)?\s*(?=@)/u);
  if (parts.length<2 || parts.length>12) return;
  const actors=parts.map(part=>{
    const found=bots.filter(b=>part.startsWith("@"+b.name) && /^\s/u.test(part.slice(b.name.length+1)));
    if (found.length!==1) return;
    return {id:found[0]!.id, action:part.slice(found[0]!.name.length+1).trim()};
  });
  const [fix,git,publish]=actors;
  if (!fix || !git || actors.some(a=>!a) || new Set(actors.map(a=>a?.id)).size!==parts.length) return;
  if (/[，,。\n]\s*(?:然后|再让|再由|接着|再)\s*@/u.test(request) && actors.every(a=>a &&
      /^(?:先|再)?(?:排查|检查|复核|分析|审核|评审|总结|核对|审查|审阅|整理)[\p{L}\p{N} _./-]{1,180}。?$/u.test(a.action) &&
      !/不要|取消|暂不|不必|停止|如果|能否|是否|可以吗|吗[。]?$|修复|提交|推送|发布|发版|修改|写入|删除/u.test(a.action))) {
    const jobs=actors.map(a=>({botId:a!.id,instruction:a!.action,write:false}));
    const members:ReleaseRequest["members"]={fix:"",git:"",publish:""};
    jobs.forEach((job,i)=>{members[`job${i}`]=job.botId;});
    return {request,members,jobs,paths:[],commit:false,push:false,releases:[],notes:""};
  }
  if (parts.length>3) return;
  return releaseActions(request,fix,git,publish,holder);
}

// Only the actors come from the proposal. Parse permissions from the person's text as in named dispatch.
export function unnamedRelease(text:string, members:ReleaseRequest["members"], holder?:string) {
  if (text.length>4000 || text.includes("@")) return;
  const parts=text.replace(/^(?:那你|请你|请|先|帮我|\s)*/u,"").split(/\s*[，,。\n]\s*(?:然后|再|接着|继续)?\s*(?=提交|公开发布)/u);
  if (parts.length<2 || parts.length>3) return;
  return releaseActions(text,{id:members.fix,action:parts[0]!},{id:members.git,action:parts[1]!},
    parts[2] ? {id:members.publish,action:parts[2]} : undefined,holder);
}

type Actor={id:string;action:string};
function releaseActions(request:string,fix:Actor,git:Actor,publish?:Actor,holder?:string): Omit<ReleaseRequest,"operation"|"managerId"> | undefined {
  const files=/^修复\s+([a-zA-Z0-9_.\/\-、]+)\s*(?:并验证|并测试)?$/u.exec(fix.action);
  const commit=/^提交(?:代码)?(并?推送(?:到同名分支)?)?[。]?$/u.exec(git.action);
  if (!files || !commit) return;
  const paths=files[1]!.split("、");
  if (paths.some(p=>!p.includes(".") || p.split("/").some(segment=>!segment || segment==="." || segment===".."))) return;
  const releases:ReleaseRequest["releases"]=[];
  let notes="";
  if (publish) {
    if (!commit[1] || holder && holder!==publish.id) return;
    const match=/^公开发布\s+(.+?)[，,]\s*发布说明[：:]([^\r\n]+)$/u.exec(publish.action);
    if (!match || !(notes=match[2]!.trim()) || /[^\p{L}\p{N} _.-]|不要|取消|暂停|暂不|禁止|别发|不发|停止|如果|暂缓|先别/u.test(notes)) return;
    for (const item of match[1]!.split("、")) {
      const product=/^(Studio|Android)\s+v?(\d+\.\d+\.\d+)\s*(正式版|测试版)$/iu.exec(item.trim());
      if (!product) return;
      releases.push({product:product[1]!.toLowerCase()==="studio"?"studio":"android",version:product[2]!,publish:true,promote:product[3]==="正式版"});
    }
  }
  return {request,members:{fix:fix.id,git:git.id,publish:publish?.id??""},paths,commit:true,push:!!commit[1],releases,notes};
}
