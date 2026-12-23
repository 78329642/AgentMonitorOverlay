import { describe, expect, it } from "vitest";
import type { GitChangedFile, SessionItem } from "@amo-studio/protocol";
import { sessionChanged, sessionEdits } from "./session.js";

const base = { sessionId: "s", createdAt: "2026-12-11T00:00:00Z" };
let seq = 0;
const tool = (fields: Partial<Extract<SessionItem, { type: "tool" }>>): SessionItem => ({
  ...base,
  id: `i${++seq}`,
  seq,
  type: "tool",
  name: "edit",
  kind: "edit",
  summary: "",
  status: "completed",
  ...fields,
});
const changed = (path: string, more: Partial<GitChangedFile> = {}): GitChangedFile => ({ path, status: "modified", additions: 1, deletions: 0, binary: false, ...more });

describe("sessionEdits", () => {
  it("lists each file the finished edit calls changed once, not reads or declined edits", () => {
    const items: SessionItem[] = [
      tool({ kind: "read", name: "read", files: [{ path: "r.ts", change: "update", added: 0, removed: 0 }] }),
      tool({ files: [{ path: "src/a.ts", change: "update", added: 1, removed: 0 }] }),
      tool({ status: "declined", files: [{ path: "no.ts", change: "update", added: 1, removed: 0 }] }),
      tool({ files: [{ path: "src\\a.ts", change: "update", added: 1, removed: 0 }, { path: "D:/w/b.md", change: "add", added: 1, removed: 0 }] }),
    ];
    expect(sessionEdits(items, "s")).toEqual(["src/a.ts", "D:/w/b.md"]);
  });

  it("keeps only this session's patches and isolated command observations, including on older records", () => {
    const items = [
      tool({ sessionId: "other", files: [{ path: "other.ts", change: "update", added: 1, removed: 0 }] }),
      tool({ kind: "command", name: "shell", touched: [{ path: "ambiguous.ts", change: "add" }],
        scriptWrites: [{ path: "snapshot.ts", result: "changed" }], files: [{ path: "snapshot.ts", change: "add", added: 1, removed: 0 }] }),
      tool({ kind: "command", name: "shell", touchedIsolated: true, touched: [{ path: "generated.ts", change: "add" }] }),
    ];
    expect(sessionEdits(items, "s")).toEqual(["snapshot.ts", "generated.ts"]);
  });
});

describe("sessionChanged", () => {
  const files = [changed("src/a.ts"), changed("B.md", { status: "added", untracked: true }), changed("new/name.ts", { status: "renamed", oldPath: "old/name.ts" }), changed("other.ts")];

  it("matches relative and absolute paths, any case and slash, and renames by either name", () => {
    expect([...sessionChanged(files, ["src\\a.ts", "D:\\w\\b.md", "old/name.ts"], "D:\\w")].sort()).toEqual(["B.md", "new/name.ts", "src/a.ts"]);
  });

  it("leaves out edits with no change left and paths outside the project", () => {
    expect(sessionChanged(files, ["gone.ts", "E:/elsewhere/other.ts"], "D:/w").size).toBe(0);
  });
});
