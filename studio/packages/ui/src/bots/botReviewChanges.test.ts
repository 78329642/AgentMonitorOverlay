import { describe, expect, it } from "vitest";
import type { SessionItem, Workspace } from "@amo-studio/protocol";
import { buildBotReviewSummary, formatTurnLabel, miniDiffPreview } from "./botReviewChanges.js";

const base = { sessionId: "bot-s1", createdAt: "2026-12-15T06:00:00Z" };
let seq = 0;

const userMsg = (text: string, turnId: string): SessionItem => ({
  ...base,
  id: `u${++seq}`,
  seq,
  type: "user",
  text,
  raw: { runtime: "codex", method: "user", turnId },
});

const editTool = (
  files: NonNullable<Extract<SessionItem, { type: "tool" }>["files"]>,
  turnId: string,
): SessionItem => ({
  ...base,
  id: `t${++seq}`,
  seq,
  type: "tool",
  name: "edit",
  kind: "edit",
  summary: "",
  status: "completed",
  files,
  raw: { runtime: "codex", method: "tool", turnId },
});

const agentMsg = (markdown: string, turnId: string): SessionItem => ({
  ...base,
  id: `a${++seq}`,
  seq,
  type: "agent",
  markdown,
  streaming: false,
  raw: { runtime: "codex", method: "agent", turnId },
});

const workspaces: Workspace[] = [
  { id: "ws-common", name: "公共", path: "C:/Users/me/.amo/common", builtin: "common", createdAt: "2026-01-01T00:00:00Z" },
  { id: "ws-unity", name: "JellybeanUnity", path: "E:/Projects/JellybeanUnity", createdAt: "2026-01-01T00:00:00Z" },
  { id: "ws-tools", name: "AmoStudio", path: "E:/Projects/AmoStudio", createdAt: "2026-01-01T00:00:00Z" },
];

describe("buildBotReviewSummary", () => {
  it("separates latest, unreviewed, and all turns and groups files by project workspace", () => {
    seq = 0;
    const t1User = userMsg("先修体力礼包", "turn-1");
    const t1Edit = editTool([{ path: "E:\\Projects\\JellybeanUnity\\Assets\\Shop.cs", change: "update", added: 10, removed: 2 }], "turn-1");
    const t2User = userMsg("再改合并玩法", "turn-2");
    const t3User = userMsg("补一下笔记和预制体", "turn-3");
    const t3Edit = editTool([
      { path: "E:/Projects/JellybeanUnity/Assets/MergeView.prefab", change: "update", added: 8, removed: 1 },
      { path: "C:/Users/me/.amo/bots/ceo/projects/unity.md", change: "add", added: 4, removed: 0, diff: "+note" },
    ], "turn-3");
    const items: SessionItem[] = [
      t1User,
      t1Edit,
      agentMsg("好了", "turn-1"),
      t2User,
      editTool([{ path: "E:/Projects/JellybeanUnity/Assets/MergeView.cs", change: "update", added: 20, removed: 5 }], "turn-2"),
      agentMsg("改完了", "turn-2"),
      t3User,
      t3Edit,
      agentMsg("都弄好了", "turn-3"),
    ];

    // Before any review mark: unreviewed defaults to latest turn only (does not flood old turns).
    const initial = buildBotReviewSummary(items, workspaces, { sessionWorkspaceId: "ws-common" });
    expect(initial.totalTurns).toBe(3);
    expect(initial.latest.fileCount).toBe(2);
    expect(initial.latest.turnItemId).toBe(t3Edit.id);
    expect(initial.unreviewed.fileCount).toBe(2);
    expect(initial.hasUnreviewed).toBe(true);
    expect(initial.all.fileCount).toBe(4);
    expect(initial.all.added).toBe(42);
    expect(initial.all.removed).toBe(8);

    // Project workspace groups come before "其他文件", and displayPath strips rootPath.
    expect(initial.latest.groups.map((g) => g.label)).toEqual(["JellybeanUnity", "其他文件"]);
    expect(initial.latest.groups[0]!.files[0]!.displayPath).toBe("Assets/MergeView.prefab");
    expect(initial.candidateWorkspaces.map((w) => w.id)).toEqual(["ws-unity"]);

    // After marking turn 1 as reviewed, turns 2 and 3 are unreviewed.
    const afterT1 = buildBotReviewSummary(items, workspaces, { sessionWorkspaceId: "ws-common", lastReviewedTurnId: t1Edit.id });
    expect(afterT1.unreviewed.turnCount).toBe(2);
    expect(afterT1.unreviewed.fileCount).toBe(3);
    expect(afterT1.hasUnreviewed).toBe(true);

    // After marking turn 3 as reviewed, unreviewed is empty.
    const afterT3 = buildBotReviewSummary(items, workspaces, { sessionWorkspaceId: "ws-common", lastReviewedTurnId: t3Edit.id });
    expect(afterT3.unreviewed.fileCount).toBe(0);
    expect(afterT3.hasUnreviewed).toBe(false);
  });

  it("maps relative paths to fallback workspace and excludes common workspace from candidates", () => {
    seq = 0;
    const items: SessionItem[] = [
      userMsg("改个文件", "turn-1"),
      editTool([{ path: "src/index.ts", change: "update", added: 3, removed: 1 }], "turn-1"),
      agentMsg("完成", "turn-1"),
    ];
    const summary = buildBotReviewSummary(items, workspaces, { sessionWorkspaceId: "ws-common", botWorkspaceId: "ws-tools" });
    expect(summary.latest.groups).toHaveLength(1);
    expect(summary.latest.groups[0]!.workspaceId).toBe("ws-tools");
    expect(summary.latest.groups[0]!.files[0]!.displayPath).toBe("src/index.ts");
    expect(summary.candidateWorkspaces.map((w) => w.id)).toEqual(["ws-tools"]);
  });

  it("formats turn labels and extracts compact miniDiffPreview around the first edit", () => {
    expect(formatTurnLabel([53])).toBe("第 53 轮");
    expect(formatTurnLabel([51, 53])).toBe("第 51, 53 轮");
    expect(formatTurnLabel([1, 2, 3])).toBe("3 轮");

    const preview = miniDiffPreview(
      {
        change: "update",
        patches: [
          {
            path: "a.ts",
            change: "update",
            added: 2,
            removed: 1,
            diff: "@@ -1,6 +1,7 @@\n line1\n line2\n line3\n-oldLine\n+newLine1\n+newLine2\n tail",
          },
        ],
      },
      4,
    );
    expect(preview.map((r) => `${r.kind}:${r.text}`)).toEqual([
      "ctx:line3",
      "del:oldLine",
      "add:newLine1",
      "add:newLine2",
    ]);
  });
});
