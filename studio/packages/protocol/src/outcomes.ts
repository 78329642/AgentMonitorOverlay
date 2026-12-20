/** A choice records the person's editing basis. It never changes workflow review state. */
export interface OutcomeView {
  tab: string;
  scrollY: number;
  width: number;
  height: number;
  resources: string[];
}
export interface OutcomeSource {
  taskId: string;
  path: string;
  versionId?: string;
  sessionId?: string;
}
export interface OutcomeVersion {
  id: string;
  at: string;
  kind: "image" | "markdown" | "html";
  resultId?: string;
  decision?: "use" | "reject";
  reason?: string;
  keep?: string;
  view?: OutcomeView;
  thumbnail?: string;
  removed?: boolean;
  selected?: boolean;
  references: string[];
}
export interface OutcomeGroup {
  taskId: string;
  title: string;
  project: string;
  workspaceId: string;
  path: string;
  currentAt?: string;
  versions: OutcomeVersion[];
}
export interface OutcomePreview {
  source: OutcomeSource;
  version: OutcomeVersion;
  revision: string;
  image?: string;
  text?: string;
}
export interface OutcomeChoice {
  source: OutcomeSource;
  revision: string;
  decision: "use" | "reject";
  reason: string;
  keep: string;
  view?: OutcomeView;
  capture?: string;
  thumbnail?: string;
}
export interface OutcomeTransfer {
  taskId: string;
  versionId: string;
  botId?: string;
  title?: string;
  text: string;
  operationId: string;
}
export interface OutcomePlan {
  revision: string;
  target: string;
  text: string;
  attachments: string[];
  excluded: string[];
}
export interface OutcomeReceipt { taskId: string; status: string }
export interface OutcomeRoutes {
  "POST /api/outcomes/list": { req: { workspaceId?: string; botId?: string; taskId?: string; resultId?: string }; res: OutcomeGroup[] };
  "POST /api/outcomes/preview": { req: OutcomeSource; res: OutcomePreview };
  "POST /api/outcomes/choose": { req: OutcomeChoice; res: OutcomeVersion };
  "POST /api/outcomes/change": { req: { taskId: string; versionId: string; action: "unselect" | "clean"; revision?: string }; res: { revision: string; message: string; blocked: boolean } };
  "POST /api/outcomes/plan": { req: OutcomeTransfer; res: OutcomePlan };
  "POST /api/outcomes/continue": { req: OutcomeTransfer & { revision: string }; res: OutcomeReceipt };
}
