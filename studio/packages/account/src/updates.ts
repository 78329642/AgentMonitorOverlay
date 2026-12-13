// Only the platform talks to the update service. Its public snapshot contains no login, server or executable paths.
export interface ToolVersion {
  id: string;
  name: string;
  installed: string | null;
  available: string | null;
  notes: string | null;
  standing: "not-installed" | "latest" | "update" | "ahead" | "not-in-channel" | "restart" | "dev";
}

export interface PlatformUpdates {
  source?: "github" | "team";
  repository?: string;
  channelLocked?: boolean;
  request?: { key: string; state: "running" | "done" | "failed"; message: string };
  channel: "test" | "stable";
  state: "signed-out" | "checking" | "online" | "offline";
  checkedAt: number;
  tools: ToolVersion[];
}

/** 0.9.10 > 0.9.9; a pre-release (0.9.1-beta) sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core = "", pre = ""] = v.split(/-(.*)/s, 2);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}
