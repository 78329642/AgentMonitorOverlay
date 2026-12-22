import type { Bookmark, GitChanges, Session, SessionItem, Task, Topic, Workspace } from "@amo-studio/protocol";
import { taskInfoSurface } from "../board/botMaterials.js";
import { botSurface, type BotMaterial } from "../bots/botSurface.js";
import { changeSetMaterial, excerpt } from "../chat/materials.js";
import { turnChanges } from "../files/changes.js";
import { call, type HostLink } from "../host/client.js";

export function reviewList(changes: GitChanges) {
  const { status, files } = changes;
  if (!status.repo) return "未找到 Git 仓库，未读取改动。";
  const labels = { added: "新增", modified: "修改", deleted: "删除", renamed: "重命名" };
  const branch = status.branch || status.head?.slice(0, 10);
  return excerpt([
    branch && `当前分支或提交 ${branch}`,
    `未提交改动 · ${changes.truncated ? "至少 " : ""}${files.length} 个文件（仅清单）`,
    ...files.slice(0, 100).map(f => `${f.untracked ? "未跟踪" : labels[f.status]} · ${f.oldPath ? f.oldPath + " → " : ""}${f.path} · ${f.binary ? "二进制" : `+${f.additions} −${f.deletions}`}`),
    (changes.truncated || files.length > 100) && "更多文件请在 Review 中查看。",
  ].filter(Boolean).join("\n"), 14_000);
}

export function reviewSurface(link: HostLink, task: Task, workspace: Workspace | undefined, session: Session | null | undefined) {
  const id = session?.workspaceId ?? task.workspaceId;
  const where = [`AMO 项目 ${id}`, session?.cwd || workspace?.path, session && `AMO 会话 ${session.id}`].filter(Boolean).join("\n");
  return taskInfoSurface(task, "Git Review", where, "松手查看未提交改动清单", async () => reviewList(
    await call(link, "GET /api/workspaces/:id/git/changes", { id }, undefined, { range: "working", ...(session?.cwd ? { worktree: session.id } : {}) }),
  ));
}

// Only expose bookmark locations. Notes, quoted conversations and unrelated unfiled bookmarks stay private.
export function bookmarkList(task: Task, bookmarks: readonly Bookmark[]) {
  const rows = bookmarks.filter(mark => task.topicId ? mark.topicId === task.topicId :
    !mark.topicId && (mark.kind === "chat" ? mark.taskId === task.id : mark.workspaceId === task.workspaceId));
  return excerpt([
    `书签 · ${rows.length} 项（仅位置，不含说明或对话正文）`,
    ...rows.slice(0, 60).map(mark => mark.kind === "chat" ? `- 会话 ${mark.sessionId} · 消息 ${mark.itemId}` :
      `- ${mark.path}${mark.startLine ? ":" + mark.startLine + (mark.endLine ? "-" + mark.endLine : "") : ""}`),
    rows.length > 60 && `另有 ${rows.length - 60} 项未列出。`,
  ].filter(Boolean).join("\n"), 14_000);
}

export function marksSurface(link: HostLink, task: Task, topic?: Topic) {
  const scope = task.topicId ? `专题 ${topic?.title || task.topicId} · ${task.topicId}` : "未归专题 · 当前项目的文件和本任务的对话";
  return taskInfoSurface(task, "书签", scope, "松手引用书签位置 · 不含正文", async () => bookmarkList(task, await call(link, "GET /api/bookmarks")));
}

export function sessionChangesSurface(task: Task, session: Session | null, items: readonly SessionItem[], cwd?: string) {
  if (task.archivedAt || task.remote || task.botId || session?.archivedAt || session?.runtime === "remote") return {};
  if (!session) return taskInfoSurface(task, "会话改动", "当前未选择会话。", "松手引用任务 · 未选择会话");
  let material: BotMaterial | undefined;
  return botSurface(() => {
    if (material) return material;
    // Session switches can leave the previous page in the history hook until the new request resolves.
    const files = turnChanges(items.filter(item => item.sessionId === session.id));
    const ref = `AMO 会话 ${session.id} · ${session.title || "新会话"}`;
    if (!files.length) return { kind: "session", key: session.id, title: "会话改动 · 暂无记录", text: ref + "\n当前未读到已记录的文件改动。", hint: "松手引用会话 · 暂无改动记录" };
    material = changeSetMaterial(files, "会话改动", "changes:" + session.id, cwd);
    material.text += "\n" + ref;
    return material;
  });
}
