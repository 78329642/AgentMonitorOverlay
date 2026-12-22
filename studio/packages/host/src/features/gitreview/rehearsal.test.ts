import { it, expect } from "vitest";
import { classify, type Evidence } from "./rehearsal.js";

const patch = (line: number, old: string, added: string) => "@@ -" + line + " +"+ line + " @@\n-" + old + "\n+" + added + "\n";
const git = (text: string) => "diff --git a/main.ts b/main.ts\n--- a/main.ts\n+++ b/main.ts\n" + text;
const record = (id: string, diff?: string): Evidence => ({ file: { path: "main.ts", diff, change: "update", added: 1, removed: 1 },
  source: { taskId: id, title: id, sessionId: "session-" + id, itemId: id + "-tool" } });

it("separates independent patches, competing edits and a pre-staged human edit in the same file", () => {
  const staged = patch(2, "x", "human");
  const edits = [record("A", patch(5, "a", "first")), record("B", patch(7, "b", "second")),
    record("A", patch(12, "old", "middle")), record("B", patch(12, "middle", "both")), record("B"), record("A", patch(24, "old", "absent"))];
  const changes = "@@ -5,3 +5,3 @@\n-a\n+first\n gap\n-b\n+second\n" + patch(12, "old", "both");
  for (const task of ["A", "B"]) {
    const parts = classify(task, edits, git(staged + changes), git(staged), git(changes), ["local.tmp"]);
    const lines = (status: string) => parts.filter(p => p.status === status).map(p => p.line);
    expect(lines("mine")).toEqual([task === "A" ? 5 : 7]);
    expect(lines("other")).toEqual([task === "A" ? 7 : 5]);
    expect(lines("overlap")).toEqual([12]);
    expect(lines("unknown")).toEqual([2, 0]);
    expect(lines("staged")).toEqual([2]);
    expect(lines("unstaged")).toEqual([5, 7, 12]);
    expect(lines("stale")).toContain(24);
    expect(lines("missing")).toEqual([0]);
  }
});

it("never assigns an insertion from the file name, line alone, a truncated record or changed surrounding text", () => {
  const line = "@@ -3,2 +3,3 @@\n first\n+new\n end\n";
  for (const text of ["@@ -3,0 +4 @@\n+new\n", line.replace("first", "wrong"), line.slice(0, -5), "no patch"]) {
    const parts = classify("A", [record("A", text)], git(line), "", git(line), []);
    expect(parts.find(p => p.status === "unknown")).toBeTruthy();
    expect(parts.some(p => p.status === "mine")).toBe(false);
  }
  expect(classify("A", [record("A", line)], git(line), "", git(line), []).some(p => p.status === "mine")).toBe(true);
});
