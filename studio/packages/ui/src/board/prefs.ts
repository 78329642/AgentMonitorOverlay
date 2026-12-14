import { useEffect, useState } from "react";
import { readStored, writeStored } from "../lib/stored.js";

// 按专题分组 (2026-10-19): the board's columns hold their cards under their topics, the ones in none last. On unless
// turned off on the board; stored per install.

const GROUP_KEY = "amo.boardGroupTopics";
const GROUP_EVENT = "amo:board-group-topics";
// 收拢主控下辖卡 (2026-12-14): managed sub-leads and execution cards fold under their root lead card by default.
const FOLD_LEADS_KEY = "amo.boardFoldLeadTrees";
const FOLD_LEADS_EVENT = "amo:board-fold-lead-trees";
// 指挥舱二级视图偏好 (2026-12-14): v3 (分组网格) | v8 (状态泳道).
const LEAD_VIEW_KEY = "amo.leadCommandViewMode";

export type LeadCommandViewMode = "v3" | "v8";

export const groupByTopic = (): boolean => readStored(GROUP_KEY) !== "off";

export function setGroupByTopic(on: boolean): void {
  writeStored(GROUP_KEY, on ? "on" : "off");
  window.dispatchEvent(new CustomEvent(GROUP_EVENT, { detail: on }));
}

export const foldLeadTrees = (): boolean => readStored(FOLD_LEADS_KEY) !== "off";

export function setFoldLeadTrees(on: boolean): void {
  writeStored(FOLD_LEADS_KEY, on ? "on" : "off");
  window.dispatchEvent(new CustomEvent(FOLD_LEADS_EVENT, { detail: on }));
}

export const leadCommandViewMode = (): LeadCommandViewMode => (readStored(LEAD_VIEW_KEY) === "v8" ? "v8" : "v3");

export function setLeadCommandViewMode(mode: LeadCommandViewMode): void {
  writeStored(LEAD_VIEW_KEY, mode);
}

/** Whether the board groups by topic, following changes made in this window or another (storage event). */
export function useGroupByTopic(): boolean {
  const [on, setOn] = useState(groupByTopic);
  useEffect(() => {
    const local = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    const other = (e: StorageEvent) => e.key === GROUP_KEY && setOn(groupByTopic());
    window.addEventListener(GROUP_EVENT, local);
    window.addEventListener("storage", other);
    return () => {
      window.removeEventListener(GROUP_EVENT, local);
      window.removeEventListener("storage", other);
    };
  }, []);
  return on;
}

/** Whether managed cards fold under their root lead card on the board. */
export function useFoldLeadTrees(): boolean {
  const [on, setOn] = useState(foldLeadTrees);
  useEffect(() => {
    const local = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    const other = (e: StorageEvent) => e.key === FOLD_LEADS_KEY && setOn(foldLeadTrees());
    window.addEventListener(FOLD_LEADS_EVENT, local);
    window.addEventListener("storage", other);
    return () => {
      window.removeEventListener(FOLD_LEADS_EVENT, local);
      window.removeEventListener("storage", other);
    };
  }, []);
  return on;
}
