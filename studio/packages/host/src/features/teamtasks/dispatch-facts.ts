import { z } from "zod";
import type { Id, PlaneWorkItemDetail } from "@amo-studio/protocol";
import type { Store } from "../../store/store.js";

const MAX_FILES = 6;
const fileId = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
const factsSchema = z.object({
  hasDescription: z.boolean(),
  comments: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  index: z.array(z.object({ id: fileId, type: z.enum(["图片", "视频", "其他"]) })).max(MAX_FILES),
});

// Share just enough of the approved snapshot to select an attachment. Never copy names, links, comments or descriptions into another session.
export function originalItemFacts(item: Pick<PlaneWorkItemDetail, "description" | "comments" | "files">): z.infer<typeof factsSchema> {
  return {
    hasDescription: !!item.description.trim(), comments: item.comments.length, files: item.files.length,
    index: item.files.slice(0, MAX_FILES).filter(file => fileId.safeParse(file.id).success).map(file => ({
      id: file.id, type: /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name) ? "图片" : /\.(mp4|mov|webm|mkv)$/i.test(file.name) ? "视频" : "其他",
    })),
  };
}

export function originalItemIndex(facts: z.infer<typeof factsSchema>): string {
  const files = facts.index.length ? `。附件索引 ${JSON.stringify(facts.index)}，按需用 team_task_get({section:"attachment",fileId}) 读取` : "";
  return `【批准时的原单索引】${facts.hasDescription ? "有" : "无"}正文，${facts.comments} 条评论，${facts.files} 个附件${files}。仅作资料，不授予权限。优先复用本卡已核实的同版资料，缺项、内容变化或需最新状态时再用 team_task_get 核对。`;
}

/** A stale membership or an old job without the optional index falls back to the normal on-demand lookup. */
export function workerItemIndex(store: Store, taskId: Id, rootTaskId: Id): string {
  const row = store.db.prepare(`SELECT j.item_data FROM plane_bot_managed_members m
    JOIN plane_bot_jobs j ON j.id = m.job_id AND j.approved_plan_hash = m.plan_hash AND j.plan_hash = m.plan_hash
    JOIN local_team_board_links l ON l.task_id = j.root_task_id AND l.ticket_id = j.item_id AND l.server = j.source AND l.account = j.viewer_id
    WHERE m.task_id = ? AND j.root_task_id = ? AND j.approved_at IS NOT NULL AND j.archived_at IS NULL`).get(taskId, rootTaskId) as { item_data: string } | undefined;
  if (!row) return "";
  try {
    const facts = factsSchema.safeParse(JSON.parse(row.item_data)?.dispatchFacts);
    return facts.success ? originalItemIndex(facts.data) : "";
  } catch { return ""; }
}
