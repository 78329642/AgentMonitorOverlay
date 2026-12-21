export interface PracticeRevision { text: string; enabled: boolean; at: string }
export interface Practice extends PracticeRevision {
  id: string;
  personal: boolean;
  source: string;
  history: PracticeRevision[];
  reason?: ReturnCheck;
}
export interface ReturnCheck { text: string; count: number; taskId: string }
export interface PracticeLibrary {
  rules: Practice[];
  revision: string;
  candidates: ReturnCheck[];
}
export interface PracticeScope { workspaceId: string; botId: string }
export interface PracticeRoutes {
  "POST /api/practices/copy": { req: PracticeScope & { id: string; destination: string; text: string; revision?: string }; res: { destination: string; text: string; revision: string; applied: boolean } };
  "POST /api/practices/library": { req: PracticeScope; res: PracticeLibrary };
  "POST /api/practices/save": { req: PracticeScope & { id?: string; revision: string; text: string; personal: boolean; enabled: boolean; candidate?: ReturnCheck }; res: PracticeLibrary };
}
