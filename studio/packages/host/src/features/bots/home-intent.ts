import { coordinatedMessage, sessionRoutingMention, splitAnnotationRefs, splitFileRefItems, type Workspace } from "@amo-studio/protocol";
import { mentionedWorkspaces } from "../../core/workspace-mentions.js";

const workVerb = /^(?:修复|修正|修改|调整|重构|删除|添加|新增|更新|实现|开发|制作|设计|编写|整理|生成|交付|完成|解决|优化|编排|撰写|写(?:一|个|份)|做(?:一|个|份)|fix\b|implement\b|build\b|write\b|create\b|update\b|refactor\b)/iu;
const projectStart = /^(?:(?:请|先|麻烦)\s*)?(?:在|给|为|针对|到|去)\s*/u;
const stripLeadIn = /^(?:(?:请你|请|帮我|麻烦你|麻烦|给我|替我|直接|现在|独立|先|务必|please)\s*)+/iu;
const projectPrefix = /(?:\bws-[\w-]+|(?:项目|工程|仓库)\s*[:：]|(?:在|针对|到|切到)\s*[^\s，。！？]{1,80}\s*(?:项目|工程|仓库)|(?:在|针对|切到)\s+[\w./-]+\s+|(?:另一个|其他|外部|别的)(?:项目|工程|仓库)|\b(?:project|repo)\s*[:：]|^\s*@)/iu;

export const hasHomeProjectReference = (text: string) => projectPrefix.test(text);

export function targetHomeProject(projects: readonly Workspace[], text: string, selected?: string | null) {
  const byId = mentionedWorkspaces(projects, text, true).filter(project => text.toLowerCase().includes(project.id.toLowerCase()));
  const named = byId.length ? byId : mentionedWorkspaces(projects, text, true);
  if (named.length > 1) return;
  const project = named[0] ?? projects.find(row => row.id === selected);
  const name = named[0];
  const rest = name ? [name.name, name.id].reduce((value, token) =>
    value.replaceAll(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "giu"), "当前"), text) : text;
  if (projectPrefix.test(rest.replace(/(?:在|到|针对)\s*(?:当前|默认|这个|本)(?:项目|工程|仓库)/gu, "").replace(/(?:项目|工程|仓库)\s*[:：]\s*当前/gu, ""))) return;
  if (selected && named.length && selected !== named[0]!.id) return;
  return project;
}

export function homeIntent(text: string, project?: Workspace): { kind: "chat" | "existing" | "execute" | "lead"; title?: string } {
  if (/^[\/「“"'\x60]|[?？]|(?:只|仅|先)(?:想|是|用于)?(?:讨论|聊聊|聊天|探讨|想想|看看|讲讲|问问|说明|分析|建议|提供思路|查进度)|(?:不要|不用|不必|别|禁止|无需|先不|暂不)(?:直接|现在|马上)?(?:建|新建|创|开工|开卡|执行|实施|实际|改|做|动手|带队)|不建(?:卡|任务)|(?:怎么|如何|能否|是否|可否|有没有|进度|到哪(?:了|儿)|做完了吗|跟进|提醒|查询)|(?:举例|假设|引用|转述|示例)[：:]|\b(?:do not|don.t|just discuss|hypothetically|what if|how to|remind me)\b/iu.test(text) ||
      coordinatedMessage(text) || sessionRoutingMention(text) || splitFileRefItems(text).refs.length || splitAnnotationRefs(text).refs.length) return { kind: "chat" };
  if (/\btask-[\w-]+|(?:继续|沿用|接着|上次|昨天|此前|原任务|原卡|现有(?:任务|方案)|已有(?:任务|方案)|追加|补充要求|再改|重做|返工|升级主控)|\b(?:continue|resume|existing task|follow up)\b/iu.test(text)) return { kind: "existing" };
  let request = text.trim().replace(stripLeadIn, "");
  if (project) {
    const start = request.replace(/^@/u, "").replace(projectStart, "").replace(/^(?:项目|工程|仓库)\s*[:：]?\s*/u, "");
    const prefix = [project.name, project.id].sort((a, b) => b.length - a.length).find(token => start.toLowerCase().startsWith(token.toLowerCase()));
    if (prefix) request = start.slice(prefix.length).replace(/^(?:\s*(?:项目|工程|仓库|里|中|内))*[\s，,:：]*/u, "").replace(stripLeadIn, "");
    else request = request.replace(/^(?:在|到|针对)?\s*(?:当前|默认|这个|本)(?:项目|工程|仓库)[\s，,:：]*/u, "").replace(stripLeadIn, "");
  }
  if (!project && hasHomeProjectReference(text)) {
    request = request.replace(/^(?:(?:在|到|针对|切到)\s*[^\s，。！？]{1,80}\s*(?:项目|工程|仓库)|(?:在|到|针对|切到)\s+[\w./-]+|(?:项目|工程|仓库)\s*[:：]?\s*[^\s，。！？]+)[\s，,:：]*/u, "").replace(stripLeadIn, "");
  }
  const lead = /^(?:带队|牵头|统筹|拆分(?:任务|工作)|安排(?:分工|团队)|让.{0,14}带队|lead\b|coordinate\b)/iu.test(request);
  if (!lead && !workVerb.test(request)) return { kind: "chat" };
  const title = request.split(/[\n。！？；;]/u, 1)[0]!.trim().replace(/[,，。!！]+$/u, "").slice(0, 100);
  if (!request.slice(request.match(workVerb)?.[0].length ?? 2).trim()) return { kind: "chat" };
  const complex = lead || /(?:整套|从零|全链路|完整的?系统|(?:做|实现|开发|搭建|设计).{0,32}(?:系统|平台|一整套|一套完整)|并行分工|拆成.{0,10}(?:任务|模块)|多阶段|across (?:teams|projects))/iu.test(request) ||
    new RegExp("[，,；;。\\n](?:\\s*)(?:然后|再|同时|并且)?\\s*" + workVerb.source.slice(1), "iu").test(request);
  return { kind: complex ? "lead" : "execute", title };
}
