import type { PlatformUpdates, ToolVersion } from "@amo-studio/account";

export interface VersionView {
  version: string;
  bundled: { name: string; version: string }[];
  mode: "source" | "portable" | "platform";
  platformFound: boolean;
  updates: PlatformUpdates | null;
  job: ReleaseJob | null;
}

export type VersionStatus = VersionView & { pending: ToolVersion[]; platformPage: string; differentRepo: boolean };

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
  tool: string;
  action: "zip" | "test" | "promote";
  version: string;
  notes?: string;
}

export interface ReleaseJob {
  state: "running" | "done" | "failed";
  text: string;
  output: string;
  archive?: string;
  releaseUrl?: string;
  prerelease?: { tool: string; version: string };
}
