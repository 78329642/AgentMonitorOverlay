import { useEffect, useState } from "react";
import type { SessionItem } from "@amo-studio/protocol";
import { formatDuration } from "./turns.js";

const infinity = "M12 8C9 4 7 2.9 5.5 2.9a5.1 5.1 0 0 0 0 10.2C7 13.1 9 12 12 8s5-5.1 6.5-5.1a5.1 5.1 0 0 1 0 10.2C17 13.1 15 12 12 8Z";

export function PersistentTimer({ items, effort }: { items: readonly SessionItem[]; effort?: string }) {
  const turn = items.findLast(item => item.type === "turn");
  // Older hosts only expose the session's current effort.
  if (turn?.state !== "running" || !(turn.persistent ?? (effort === "persistent"))) return null;
  const latest = items.findLast(item => item.type === "turn" || item.raw?.turnId === turn.turnId);
  const sleep = latest?.type === "tool" && latest.name === "sleep" && latest.status === "running" ? latest : undefined;
  // A new sleep needs a fresh clock sample before the next interval tick.
  return <Timer key={sleep?.id ?? turn.id} startedAt={Date.parse(turn.startedAt)} sleep={sleep} />;
}

function Timer({ startedAt, sleep }: { startedAt: number; sleep?: Extract<SessionItem, { type: "tool" }> }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = sleep
    ? Math.ceil((Date.parse(sleep.createdAt) + (sleep.durationMs ?? NaN) - now) / 1000)
    : Math.floor((now - startedAt) / 1000);
  return <div className="persistent-timer-row">
    <div className="persistent-timer" data-testid="persistent-timer" role="timer">
      <svg width="16" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d={infinity} />
        {!sleep && <path className="persistent-trace" pathLength="100" d={infinity} />}
      </svg>
      {sleep ? "休眠中" : "处理中"}
      {Number.isFinite(seconds) && <span>{seconds > 0 ? formatDuration(seconds * 1000) : "0秒"}</span>}
    </div>
  </div>;
}
