import { compareVersions } from "@amo-studio/updates";
import type { VersionView } from "./version-view.js";

export function pendingUpdates(view: VersionView) {
  const u = view.updates;
  const installed = u?.installed ?? view.version;
  if (!u || u.state !== "online" || !u.available || u.restart || u.progress || compareVersions(u.available, installed) <= 0) return [];
  return [{ id: "studio", name: "AMO Studio", installed, available: u.available }];
}
