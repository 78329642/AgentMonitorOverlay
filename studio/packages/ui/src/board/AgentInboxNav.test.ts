import { createElement } from "react";
import type { Session } from "@amo-studio/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AgentInboxNav } from "./AgentInboxNav";

it("keeps forks but excludes subagents from the rail list and count", () => {
  const sessions = [
    { id: "main", kind: "main", status: "running" },
    { id: "fork", kind: "fork", parentId: "main", status: "running" },
    { id: "child", kind: "sub", parentId: "main", status: "running" },
    { id: "failed", kind: "sub", parentId: "main", status: "error" },
  ] as Session[];
  const render = (items: Session[]) => renderToStaticMarkup(
    createElement(AgentInboxNav, { rail: true, sessions: items, tasks: [], topics: [], workspaces: [], onOpen: () => {} }),
  );
  const html = render(sessions);
  expect(html).toContain('aria-label="运行中（2）"');
  expect(html).toContain("nav-agent-main");
  expect(html).toContain("nav-agent-fork");
  expect(html).not.toContain("nav-agent-child");
  expect(render(sessions.slice(2))).toBe("");
});
