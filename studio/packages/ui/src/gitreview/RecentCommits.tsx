import { useEffect, useState } from "react";
import type { GitLog } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { botSurface } from "../bots/botSurface.js";
import { commitMaterial } from "../chat/materials.js";
import { gitStatus, openReview } from "./open.js";

/** Keep drop targets in the workbench. The separate Review window has its own pointer capture. */
export function RecentCommits({ link, workspaceId, sessionId, cwd }: { link: HostLink; workspaceId: string; sessionId: string; cwd?: string | undefined }) {
  const [result, setResult] = useState<(GitLog & { repository: string }) | string>("读取提交中…");
  useEffect(() => {
    let live = true;
    Promise.all([gitStatus(link, workspaceId), call(link, "GET /api/workspaces/:id/git/log", { id: workspaceId }, undefined, { limit: "6", ...(cwd && { worktree: sessionId }) })])
      .then(([status, log]) => { if (live) setResult({ ...log, repository: cwd || status?.root || `AMO 项目 ${workspaceId}` }); })
      .catch(() => { if (live) setResult("读取失败，请收起后重试。"); });
    return () => { live = false; };
  }, [link, workspaceId, sessionId, cwd]);
  if (typeof result === "string" || !result.commits.length) return <div className="tc-head" role="status">{typeof result === "string" ? result : "当前分支还没有提交。"}</div>;
  return <section className="tc-commits" aria-label="最近提交">
    <div className="tc-head"><strong>{result.branch || "HEAD"}</strong> · 点击查看，拖入机器人审查</div>
    {result.commits.map(c => <button key={c.sha} type="button" className="tc-row" data-testid="recent-commit" title={`${c.sha}\n${c.subject}`}
      {...botSurface(() => commitMaterial(c.sha, result.repository, c.subject))}
      onClick={() => openReview({ workspaceId, commit: c.sha, ...(cwd && { worktreeSessionId: sessionId }) })}>
      <code>{c.sha.slice(0, 8)}</code><span>{c.subject}</span>
    </button>)}
  </section>;
}
