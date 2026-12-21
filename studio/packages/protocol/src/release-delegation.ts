export type ReleaseRole = "fix" | "git" | "publish";
export interface ReleaseRequest {
  operation: string;
  request: string;
  managerId?: string;
  members: Record<ReleaseRole, string>;
  paths: string[];
  commit: boolean;
  push: boolean;
  releases: { product: "studio" | "android"; version: string; publish: boolean; promote: boolean }[];
  notes: string;
}
export interface ReleaseProgress {
  operation: string;
  source: string;
  original: string;
  authorizedAt: string;
  managerId?: string;
  request: ReleaseRequest;
  branch: string;
  repository: string;
  base: string;
  sha?: string;
  pushed?: string;
  stopped?: boolean;
  error?: string;
  stages: { role: ReleaseRole; taskId: string; status: string; sessionId?: string; resultId?: string; evidence?: string }[];
  publications: { product: string; status: string; url?: string }[];
  preview?: string;
  issues?: string[];
}
export interface ReleaseDelegationRoutes {
  "POST /api/sessions/:id/release-plan": {
    req: { action:"preview" | "confirm"; input: ReleaseRequest; preview?: string } |
      { action:"status" | "stop" | "retry"; operation?:string };
    res: ReleaseProgress | null;
  };
}
