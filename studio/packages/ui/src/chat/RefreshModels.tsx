import { useState } from "react";
import type { HostLink } from "../host/client.js";
import { refreshProfileChoices } from "../lib/choices.js";

export function RefreshModels({ link, profileId }: { link: HostLink; profileId: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function pull() {
    setPending(true);
    setError("");
    try {
      await refreshProfileChoices(link, profileId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button type="button" className="btn-ghost small" disabled={pending} onClick={() => void pull()}>{pending ? "正在拉取…" : "拉取型号"}</button>
      {error && <span className="form-error" role="alert">{error}</span>}
    </>
  );
}
