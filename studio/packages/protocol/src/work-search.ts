export const SEARCH_KINDS = ["任务", "会话", "成果", "文件变更", "决定", "经验"] as const;
export interface WorkQuery {
  text: string; workspaceId?: string; botId?: string; kind?: string; choice?: string; since?: string; until?: string; open?: string; parentId?: string; offset?: number;
}
export interface WorkHit {
  id: string; kind: typeof SEARCH_KINDS[number]; title: string; project: string; at: string; version: string;
  snippet: string; topicId?: string; taskId?: string; sessionId?: string; detail?: string; image?: string;
}
export interface WorkSearchRoutes {
  "POST /api/work-search": { req: WorkQuery; res: { hits: WorkHit[]; total: number; source?: WorkHit; parent?: WorkHit } };
}
