import type { BotAssignment, BotWorkStartReceipt } from "./bot-work.js";

export interface NoteTarget {
  workspaceId: string; project: string;
  bots: { id: string; name: string }[];
  tasks: { id: string; title: string; botId?: string; owner: string; status: string }[];
}
export interface NoteDispatch extends BotAssignment {
  botId?: string; appendTo?: string; revision?: string;
}
export interface NoteAnswer {
  scope: string; targets?: NoteTarget[]; plan?: NoteDispatch; receiver?: string; canFileTask?: boolean;
  avatars?: Record<string, string | null>;
  receipt?: BotWorkStartReceipt; summary?: string; opened?: boolean;
}
export interface NoteDraft {
  text: string; start: number; operationId: string; mode: "new" | "task" | "bind" | "append";
  workspaceId?: string; botId?: string; taskId?: string; images: string[]; scope?: string;
  plan?: NoteDispatch; pending?: boolean;
}
export interface NoteReferences {
  draft?: NoteDraft; refs: { taskId: string; scope: string; start: number; text: string; additions?: { text:string; start:number }[]; state?: string }[];
  revision?: string;
}
