import type { BotWorkStartReceipt } from "./bot-work.js";

export type PlaybookKind = "visual" | "review";
export interface PlaybookFields {
  name: string;
  kind: PlaybookKind;
  materials: string;
  inputs: string;
  steps: string;
  checks: string;
  output: string;
}
export interface Playbook extends PlaybookFields {
  id: string;
  version: number;
  workspaceId?: string;
  source?: { taskId: string; resultId: string };
}
export interface PracticeRevision { text: string; enabled: boolean; at: string }
export interface Practice extends PracticeRevision {
  id: string;
  personal: boolean;
  source: string;
  history: PracticeRevision[];
  reason?: ReturnCheck;
  last?: { task: string; at: string };
}
export interface ReturnCheck { text: string; count: number; taskId: string }
export interface PlaybookLibrary {
  books: Playbook[];
  rules: Practice[];
  revision: string;
  candidates: ReturnCheck[];
}
export interface PlaybookScope { workspaceId: string; botId: string }
export interface PlaybookRequest extends PlaybookScope {
  id: string;
  version: number;
  title: string;
  target: string;
  changes: string;
  keep: string;
  attachments: string[];
  operationId: string;
  skip: string[];
}
export interface PracticeUse { id: string; text: string; source: string; version: number }
export interface PlaybookTrace {
  book: Playbook;
  at: string;
  used: PracticeUse[];
  skipped: string[];
}
export interface PlaybookPlan {
  text: string;
  permission: string;
  issues: string[];
  conflicts: string[];
  used: PracticeUse[];
  revision: string;
}
export interface PlaybookRoutes {
  "POST /api/playbooks/copy": { req: PlaybookScope & { id: string; destination: string; text: string; revision?: string }; res: { destination: string; text: string; revision: string; applied: boolean } };
  "POST /api/playbooks/library": { req: PlaybookScope; res: PlaybookLibrary };
  "POST /api/playbooks/draft": { req: { taskId: string; resultId: string }; res: { draft: Playbook; trace?: PlaybookTrace } };
  "POST /api/playbooks/save": { req: { draft: Playbook; confirmedLocal?: boolean }; res: Playbook };
  "POST /api/playbooks/practice": { req: PlaybookScope & { id?: string; revision: string; text: string; personal: boolean; enabled: boolean; candidate?: ReturnCheck }; res: PlaybookLibrary };
  "POST /api/playbooks/plan": { req: PlaybookRequest; res: PlaybookPlan };
  "POST /api/playbooks/run": { req: PlaybookRequest & { revision: string }; res: BotWorkStartReceipt };
}
