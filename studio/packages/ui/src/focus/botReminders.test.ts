import { expect, it } from "vitest";
import type { BotReminder, Session, Task } from "@amo-studio/protocol";
import { groupReminders } from "./botReminders.js";

const task = { id: "card", workspaceId: "project", title: "回归" } as Task;
const session = { id: "chat", taskId: "card", title: "排查" } as Session;
const receipt: BotReminder = { id: "r", taskId: task.id, workspaceId: task.workspaceId, botId: "one", when: "review" };
const event = { subscription: "listen", taskId: task.id, sessionId: session.id, label: "会话更新" };

it("combines topic, session and explicit task reminders without losing their independent receipts", () => {
  const second = { ...receipt, botId: "two", id: "r2" };
  const topic = { subscription: "topic", taskId: task.id, label: "待审阅" };
  const rows = groupReminders({ tasks: [task], sessions: [session] }, [receipt, second], [topic, event]);
  expect(rows).toMatchObject([{ title: task.title, taskId: task.id, sessionId: session.id, receipts: [receipt, second], local: [topic, event] }]);
  expect(groupReminders({ tasks: [task], sessions: [session] }, [second], [topic]))
    .toMatchObject([{ receipts: [second], local: [topic] }]);
});

it("skips old scope, removed tasks and retired chats, leaving other reminders intact", () => {
  expect(groupReminders({ tasks: [{ ...task, workspaceId: "other" }], sessions: [] }, [receipt], [event])).toEqual([]);
  expect(groupReminders({ tasks: [], sessions: [session] }, [receipt], [event])).toEqual([]);
  expect(groupReminders({ tasks: [task], sessions: [] }, [receipt], [event])).toMatchObject([{ receipts: [receipt], local: [] }]);
});
