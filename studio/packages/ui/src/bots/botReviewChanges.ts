import { isCommon, projectWorkspaces, type FileDiff, type SessionItem, type Workspace } from "@amo-studio/protocol";
import { buildTranscript, segmentMembers } from "../chat/turns.js";
import { diffRows, recordedChanges, type ChangedFile, type DiffRow } from "../files/changes.js";
import { readStored, writeStored } from "../lib/stored.js";

export type BotReviewScope = "latest" | "unreviewed" | "all";

export interface BotChangeTurn {
  turnNumber: number;
  turnItemId: string;
  items: SessionItem[];
  files: Array<ChangedFile & { patches: FileDiff[] }>;
}

export interface BotChangeFile extends ChangedFile {
  patches: FileDiff[];
  turns: number[];
  workspaceId: string | null;
  displayPath: string;
}

export interface BotChangeGroup {
  key: string;
  label: string;
  workspaceId: string | null;
  files: BotChangeFile[];
}

export interface BotScopeView {
  scope: BotReviewScope;
  turnCount: number;
  fileCount: number;
  added: number;
  removed: number;
  turnItemId: string | null;
  groups: BotChangeGroup[];
}

export interface BotReviewSummary {
  totalTurns: number;
  turnsWithChanges: BotChangeTurn[];
  latestTurn: BotChangeTurn | null;
  unreviewedCount: number;
  hasUnreviewed: boolean;
  latest: BotScopeView;
  unreviewed: BotScopeView;
  all: BotScopeView;
  /** Non-common project workspaces touched by this session or bound to the session/Bot. */
  candidateWorkspaces: Workspace[];
}

const SEEN_EVENT = "amo:bot-review-seen";
const seenKey = (sessionId: string) => `amo.botReview.lastTurn.${sessionId}`;

export function readLastReviewedTurn(sessionId: string | null | undefined): string | null {
  return sessionId ? readStored(seenKey(sessionId)) : null;
}

export function markBotReviewSeen(sessionId: string | null | undefined, turnItemId: string | null | undefined): void {
  if (!sessionId || !turnItemId) return;
  writeStored(seenKey(sessionId), turnItemId);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SEEN_EVENT, { detail: { sessionId, turnItemId } }));
  }
}

export function onBotReviewSeen(listener: (detail: { sessionId: string; turnItemId: string }) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ sessionId: string; turnItemId: string }>).detail;
    if (detail?.sessionId) listener(detail);
  };
  window.addEventListener(SEEN_EVENT, handler);
  return () => window.removeEventListener(SEEN_EVENT, handler);
}

const normalizePath = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
const pathKey = (value: string) => normalizePath(value).replace(/^\.\//, "").toLowerCase();
const isAbsolutePath = (value: string) => /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/") || value.startsWith("\\\\");

function matchWorkspace(
  filePath: string,
  projectsByLength: readonly { workspace: Workspace; root: string; rootLower: string }[],
  fallback: Workspace | null,
): { workspace: Workspace | null; displayPath: string } {
  const normalized = normalizePath(filePath);
  if (isAbsolutePath(filePath)) {
    const lower = normalized.toLowerCase();
    for (const entry of projectsByLength) {
      if (lower === entry.rootLower || lower.startsWith(`${entry.rootLower}/`)) {
        const rel = normalized.slice(entry.root.length).replace(/^\/+/, "");
        return { workspace: entry.workspace, displayPath: rel || normalized };
      }
    }
    return { workspace: null, displayPath: normalized };
  }
  return { workspace: fallback, displayPath: normalized.replace(/^\.\//, "") };
}

function formatTurnLabel(turns: readonly number[]): string {
  if (!turns.length) return "";
  if (turns.length === 1) return `第 ${turns[0]} 轮`;
  if (turns.length <= 2) return `第 ${turns.join(", ")} 轮`;
  return `${turns.length} 轮`;
}

export { formatTurnLabel };

function buildScopeView(
  scope: BotReviewScope,
  turns: readonly BotChangeTurn[],
  projectsByLength: readonly { workspace: Workspace; root: string; rootLower: string }[],
  fallback: Workspace | null,
): BotScopeView {
  const allItems = turns.flatMap((turn) => turn.items);
  const merged = recordedChanges(allItems);
  const turnsByFile = new Map<string, number[]>();
  for (const turn of turns) {
    for (const file of turn.files) {
      const key = pathKey(file.path);
      const list = turnsByFile.get(key) ?? [];
      if (!list.includes(turn.turnNumber)) list.push(turn.turnNumber);
      turnsByFile.set(key, list);
    }
  }

  const groupMap = new Map<string, BotChangeGroup>();
  let added = 0;
  let removed = 0;
  for (const file of merged) {
    added += file.added;
    removed += file.removed;
    const matched = matchWorkspace(file.path, projectsByLength, fallback);
    const groupKey = matched.workspace ? `ws:${matched.workspace.id}` : "other";
    const groupLabel = matched.workspace ? matched.workspace.name : "其他文件";
    let group = groupMap.get(groupKey);
    if (!group) {
      group = { key: groupKey, label: groupLabel, workspaceId: matched.workspace?.id ?? null, files: [] };
      groupMap.set(groupKey, group);
    }
    group.files.push({
      ...file,
      turns: turnsByFile.get(pathKey(file.path)) ?? [],
      workspaceId: matched.workspace?.id ?? null,
      displayPath: matched.displayPath,
    });
  }

  // Put project workspace groups before "其他文件".
  const groups = [...groupMap.values()].sort((a, b) => {
    if (a.workspaceId && !b.workspaceId) return -1;
    if (!a.workspaceId && b.workspaceId) return 1;
    return 0;
  });

  return {
    scope,
    turnCount: turns.length,
    fileCount: merged.length,
    added,
    removed,
    turnItemId: turns.length === 1 ? turns[0]!.turnItemId : null,
    groups,
  };
}

export function buildBotReviewSummary(
  items: readonly SessionItem[],
  workspaces: readonly Workspace[],
  options: {
    sessionWorkspaceId?: string | null;
    botWorkspaceId?: string | null;
    lastReviewedTurnId?: string | null;
  } = {},
): BotReviewSummary {
  const segments = buildTranscript(items, false);
  const turnsWithChanges: BotChangeTurn[] = [];
  let turnNumber = 0;
  for (const seg of segments) {
    turnNumber++;
    const members = segmentMembers(seg);
    const files = recordedChanges(members);
    if (files.length && members[0]) {
      turnsWithChanges.push({ turnNumber, turnItemId: members[0].id, items: members, files });
    }
  }

  const projects = projectWorkspaces(workspaces);
  const projectsByLength = projects
    .filter((ws) => !!ws.path)
    .map((workspace) => {
      const root = normalizePath(workspace.path);
      return { workspace, root, rootLower: root.toLowerCase() };
    })
    .sort((a, b) => b.root.length - a.root.length);

  const nonCommon = (id: string | null | undefined): Workspace | null => {
    if (!id) return null;
    const found = workspaces.find((ws) => ws.id === id);
    return found && !isCommon(found) ? found : null;
  };
  const fallback = nonCommon(options.sessionWorkspaceId) ?? nonCommon(options.botWorkspaceId);

  const latestTurn = turnsWithChanges.at(-1) ?? null;
  let unreviewedTurns: BotChangeTurn[] = [];
  if (latestTurn) {
    if (options.lastReviewedTurnId) {
      const seenIndex = turnsWithChanges.findIndex((turn) => turn.turnItemId === options.lastReviewedTurnId);
      unreviewedTurns = seenIndex >= 0 ? turnsWithChanges.slice(seenIndex + 1) : [latestTurn];
    } else {
      // First time viewing an existing long chat: treat the latest changed turn as unread without flooding old history.
      unreviewedTurns = [latestTurn];
    }
  }

  const latest = buildScopeView("latest", latestTurn ? [latestTurn] : [], projectsByLength, fallback);
  const unreviewed = buildScopeView("unreviewed", unreviewedTurns, projectsByLength, fallback);
  const all = buildScopeView("all", turnsWithChanges, projectsByLength, fallback);

  // Collect unique candidate project workspaces: touched projects first, then session/bot bound project.
  const seenWs = new Set<string>();
  const candidateWorkspaces: Workspace[] = [];
  const pushWs = (ws: Workspace | null | undefined) => {
    if (!ws || isCommon(ws) || seenWs.has(ws.id)) return;
    seenWs.add(ws.id);
    candidateWorkspaces.push(ws);
  };
  for (const group of all.groups) {
    if (group.workspaceId) pushWs(workspaces.find((ws) => ws.id === group.workspaceId));
  }
  pushWs(nonCommon(options.sessionWorkspaceId));
  pushWs(nonCommon(options.botWorkspaceId));

  return {
    totalTurns: turnNumber,
    turnsWithChanges,
    latestTurn,
    unreviewedCount: unreviewed.fileCount,
    hasUnreviewed: unreviewedTurns.length > 0,
    latest,
    unreviewed,
    all,
    candidateWorkspaces,
  };
}

/** Picks up to `maxLines` representative diff rows for inline quick preview. */
export function miniDiffPreview(file: Pick<BotChangeFile, "change" | "patches">, maxLines = 6): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const patch of file.patches) {
    for (const row of diffRows(patch)) {
      if (row.kind === "hunk") continue;
      rows.push(row);
    }
  }
  if (!rows.length) return [];
  const firstChange = rows.findIndex((r) => r.kind === "add" || r.kind === "del");
  if (firstChange <= 0) return rows.slice(0, maxLines);
  const start = Math.max(0, firstChange - 1);
  return rows.slice(start, start + maxLines);
}
