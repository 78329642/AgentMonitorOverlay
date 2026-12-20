import type { Session, Task, Topic } from "@amo-studio/protocol";
import { botSurface } from "../bots/botSurface.js";
import { COLUMN_NAMES, SESSION_LOOK } from "../lib/status.js";

// A filed first message is still a private draft. Only take the card's description and visible status.
export function taskSurface(task: Task, detail?: string, hint?: string) {
  if (task.archivedAt || task.remote || task.botId) return {};
  return botSurface(() => ({
    kind: "task", key: task.id, taskId: task.id, title: task.title || "未命名任务",
    text: [`AMO 任务 ${task.id} · ${COLUMN_NAMES[task.column]}`, detail, task.description].filter(Boolean).join("\n"),
    hint: hint || `${COLUMN_NAMES[task.column]} · 松手安排任务`,
  }));
}

// Controls describe a specific part of a task. Never call their click handlers or turn a reference into a join action.
export function taskInfoSurface(task: Task, title: string, detail: string, hint = "松手引用" + title, load?: () => Promise<string>) {
  if (task.archivedAt || task.remote || task.botId) return {};
  const name = task.title || "未命名任务";
  const text = [`AMO 任务 ${task.id} · ${name}`, detail].filter(Boolean).join("\n");
  return botSurface(() => ({
    kind: "text", title: title + " · " + name, text, hint,
    ...(load && { loadText: async () => text + "\n" + await load() }),
  }));
}

export function topicSurface(topic: Topic, tasks: readonly Task[]) {
  if (topic.archivedAt) return {};
  return botSurface(() => {
    const cards = tasks.filter(t => t.topicId === topic.id && !t.archivedAt && !t.remote && !t.botId);
    return {
      kind: "topic", key: topic.id, title: topic.title, topicCards: cards.map(card => card.id),
      text: [`AMO 专题 ${topic.id} · ${cards.length} 个本地任务`, topic.description,
        ...cards.slice(0, 40).map(t => `- ${COLUMN_NAMES[t.column]} · ${t.title || "未命名任务"}`),
        cards.length > 40 && `另有 ${cards.length - 40} 个任务未列出`].filter(Boolean).join("\n"),
      hint: `${cards.length} 个任务 · 松手梳理专题或设置驻守提醒`,
    };
  });
}

export function sessionSurface(session: Session, model: string) {
  if (session.archivedAt || session.runtime === "remote") return {};
  return botSurface(() => ({
    kind: "session", key: session.id, title: session.title || "新会话",
    text: [`AMO 会话 ${session.id} · ${model} · ${SESSION_LOOK[session.status].label}`, session.taskId && `所属任务 ${session.taskId}`].filter(Boolean).join("\n"),
    hint: "松手引用会话信息",
  }));
}
