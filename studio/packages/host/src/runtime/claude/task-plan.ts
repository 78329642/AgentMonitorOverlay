import { z } from "zod";
import { planFields, planStatus, type PlanStep } from "../execution-plan.js";

const id = z.string().trim().min(1);
const subject = z.string().trim().min(1);
const task = z.object({ id, subject, status: planStatus });
const list = z.object({ tasks: z.array(task) });
const created = z.object({ task: task.omit({ status: true }) });
const change = z.object({ taskId: id, subject: subject.optional(), status: planStatus.or(z.literal("deleted")).optional() });
const updated = z.object({ success: z.literal(true), taskId: id, updatedFields: z.array(z.string()), statusChange: z.object({ to: change.shape.status }).optional() });

/** Claude assigns ids in the result. Never guess an id from the call order or apply a rejected change. */
export class ClaudeTaskPlan {
  planId?: string;
  private readonly tasks = new Map<string, PlanStep>();

  apply(name: string, input: Record<string, unknown>, result: unknown, text: string) {
    if (name === "TaskList") {
      const parsed = list.safeParse(result);
      if (!parsed.success) return;
      this.tasks.clear();
      for (const entry of parsed.data.tasks) this.tasks.set(entry.id, { content: entry.subject, status: entry.status });
    } else if (name === "TaskCreate") {
      // SDK user messages carry tool_use_result. Terminal transcripts can have only the CLI receipt.
      const parsed = created.safeParse(result ?? { task: { id: /^Task #(\d+) created successfully:/i.exec(text)?.[1], subject: input.subject } });
      if (!parsed.success) return;
      this.tasks.set(parsed.data.task.id, { content: parsed.data.task.subject, status: "pending" });
    } else if (name === "TaskUpdate") {
      const parsed = change.safeParse(input);
      if (!parsed.success) return;
      const { taskId, subject, status } = parsed.data;
      const receipt = updated.safeParse(result);
      if (result != null ? !receipt.success || receipt.data.taskId !== taskId : /^Updated task #(\d+)\b/i.exec(text)?.[1] !== taskId) return;
      const fields = receipt.data?.updatedFields;
      const next = receipt.data?.statusChange?.to ?? (!fields || fields.includes("status") ? status : undefined);
      if (next === "deleted" || status === "deleted") {
        if (!this.tasks.delete(taskId)) return;
      } else {
        const old = this.tasks.get(taskId);
        const title = !fields || fields.includes("subject") ? subject : undefined;
        if (!title && !next) return;
        const content = title ?? old?.content, state = next ?? old?.status;
        if (!content || !state) return;
        this.tasks.set(taskId, { content, status: state });
      }
    } else return;
    return planFields([...this.tasks.values()]);
  }
}
