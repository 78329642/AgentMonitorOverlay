import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { REMOTE_TASK_FOLDER, type StateSnapshot, type Workspace } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { onHostEvent } from "../host/events.js";

/** A Reviewer window on a remote task. */
export interface RemoteReview {
  taskId: string;
  /** The computer the task runs on, as last heard. */
  device: string;
  /** This Host itself (the window's own link goes through it to that computer). */
  host: HostLink;
  key: string | null;
}

const Ctx = createContext<RemoteReview | null>(null);

/** The remote task a Reviewer window shows, or null for this computer's own projects. */
export const useRemoteReview = () => useContext(Ctx);

/** Says which remote task a part of a window is about (the viewer's own remote file, whose comments are this computer's). */
export const RemoteReviewProvider = Ctx.Provider;

/** The task's project as this computer shows it: that computer's id, named by the device; paths start at 任务文件夹. */
export function remoteWorkspace(workspaceId: string, device: string): Workspace {
  return { id: workspaceId, name: `${device} · ${REMOTE_TASK_FOLDER}`, path: REMOTE_TASK_FOLDER, createdAt: "" };
}

/** A path of the task's project (relative, forward slashes) as that computer's files are named here. */
export const remoteProjectPath = (rel: string): string => (rel === REMOTE_TASK_FOLDER || rel.startsWith(`${REMOTE_TASK_FOLDER}/`) ? rel : `${REMOTE_TASK_FOLDER}/${rel.replace(/\\/g, "/").replace(/^\.?\//, "")}`);

/** A stored remote reference must never be resolved against the local filesystem. */
export function RemoteReviewScope({ link, taskId, gone, children }: { link: HostLink; state: StateSnapshot; taskId: string | null | undefined; gone: ReactNode; children(link: HostLink, remote: RemoteReview | null): ReactNode }) {
  return <>{taskId ? gone : children(link, null)}</>;
}

export function RemoteStaleBar({ taskId }: { taskId: string }) {
  return <div className="vw-stale" role="status">历史副本 · {taskId}</div>;
}
