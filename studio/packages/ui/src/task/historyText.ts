import { splitAnnotationRefs, splitFileRefItems, splitHandoffContext, splitRoleUpdate, withFileRefs } from "@amo-studio/protocol";
import { splitMentionRefs } from "../attach/mentions.js";

// Unwrap in reverse send order. Keep the file table until the inline tokens are restored.
export function historyText(message: string): string | null {
  const sent = splitHandoffContext(message).text;
  const context = sent.search(/(?:^|\r?\n\r?\n)(?:\[AMO_SHARED_CONTEXT:[^\]\r\n]+\]\r?\n|本任务属于团队工单专属根 .*，执行基准 |本任务关联猩球原单。用 team_task_get )/);
  const body = context < 0 ? sent : sent.slice(0, context);
  const own = splitAnnotationRefs(splitRoleUpdate(body).text).text;
  if (/^(?:【画布回答】专题「|(?:Git Review |文件)批注：我看了)/.test(own)) return null;
  const files = splitFileRefItems(own);
  return withFileRefs(splitMentionRefs(files.text).text, files.refs);
}
