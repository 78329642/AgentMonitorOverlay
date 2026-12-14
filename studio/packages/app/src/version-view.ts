import type { BuildMode, UpdateView } from "@amo-studio/updates";
export type { UpdateAction } from "@amo-studio/updates";

export interface VersionView {
  version: string;
  bundled: { name: string; version: string }[];
  mode: BuildMode;
  updates: UpdateView | null;
  job: ReleaseJob | null;
}
export type VersionStatus = VersionView & { pending: { id: string; name: string; installed: string; available: string }[] };

export interface ReleaseTool {
  id: string;
  name: string;
  version: string;
  portable: boolean;
}

export interface ReleaseCatalog {
  branch: string | null;
  commit: string | null;
  ahead: number;
  changes: number;
  tools: ReleaseTool[];
  repository: string | null;
}

export interface ReleasePreview {
  token: string;
  title: string;
  detail: string;
  action: ReleaseRequest["action"];
}

export interface ReleaseRequest {
  androidVersion?: string;
  tool: string;
  action: "zip" | "test" | "promote";
  version: string;
  notes?: string;
}

export interface ReleaseJob {
  id: string;
  action: ReleaseRequest["action"];
  tool: string;
  name: string;
  version: string;
  repository: string | null;
  branch: string | null;
  commit: string | null;
  preflight?: boolean;
  startedAt: number;
  finishedAt?: number;
  lastOutputAt: number;
  steps: ReleaseStep[];
  logBytes: number;
  logPath?: string;
  logError?: string;
  state: "running" | "done" | "failed";
  text: string;
  archive?: string;
  releaseUrl?: string;
  apkUrl?: string;
  prerelease?: { tool: string; version: string };
}

export interface ReleaseStep {
  id: string;
  label: string;
  state: "pending" | "running" | "done" | "failed";
  startedAt?: number;
  finishedAt?: number;
}

export interface ReleaseLogPart {
  bytes: Uint8Array;
  total: number;
}
