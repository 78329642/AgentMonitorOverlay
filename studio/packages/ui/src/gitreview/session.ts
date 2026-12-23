import type { GitChangedFile, SessionItem } from "@amo-studio/protocol";
import { turnChanges } from "../files/changes.js";
import { findChangedFile } from "../viewer/logic.js";

// 本会话 (2026-12-11, the user: 只显示本对话修改的文件): Review opened from a conversation lists the files that
// conversation's edit calls and commands changed (commands' files as the Host saw them, ToolFields.touched, 2026-12-14).
// Conversations from before that have no record of their commands' files; 全部 shows them.

/** The paths (as the session wrote them: absolute, or relative to the project) its edit calls and commands changed. */
export function sessionEdits(items: readonly SessionItem[], sessionId: string): string[] {
  return turnChanges(items.filter(item => item.sessionId === sessionId)).map((f) => f.path);
}

/** The changed files (their git paths) among the session's edits. */
export function sessionChanged(files: readonly GitChangedFile[], edits: readonly string[], projectPath: string): Set<string> {
  const hit = new Set<string>();
  for (const p of edits) {
    const f = findChangedFile(files, p, projectPath);
    if (f) hit.add(f.path);
  }
  return hit;
}
