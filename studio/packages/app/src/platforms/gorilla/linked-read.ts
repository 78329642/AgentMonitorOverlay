import { GORILLA_FILE_ID_PATTERN, GORILLA_ITEM_ID_PATTERN, GORILLA_PROJECT_ID_PATTERN, MAX_ATTACHMENT_BYTES, type GorillaDesktopRead } from "@amo-studio/protocol";
import type { HostConnection } from "../../host-link.js";

// The window passes an opaque request id only. The Host resolves it to the task's current card
// or a file just verified on that card. Authentication stays in Electron's board partition.
export async function answerLinkedRead(link: HostConnection, id: string, profile: Electron.Session, origin: string) {
  const endpoint = `${link.url}/api/team-board/gorilla/reads/${id}`;
  const local = { headers: { authorization: `Bearer ${link.token}` }, redirect: "error" as const, signal: AbortSignal.timeout(15_000) };
  const pending = await fetch(endpoint, local);
  if (!pending.ok) return;
  const target = await pending.json() as GorillaDesktopRead | null;
  if (!target || !GORILLA_ITEM_ID_PATTERN.test(target.itemId) || !GORILLA_PROJECT_ID_PATTERN.test(target.projectId)) return;
  const { file, itemId } = target;
  if (file && (!GORILLA_FILE_ID_PATTERN.test(file.id) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_ATTACHMENT_BYTES)) return;
  const path = file ? `files/${file.id}?download=1` : `cards/${itemId}`;
  const fail = (message: string) => fetch(endpoint + "?failed=1", { ...local, method: "POST", body: message });
  try {
    const response = await profile.fetch(`${origin}/ai/api/board/${path}`, {
      credentials: "include", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok || !response.body) {
      await fail(response.status === 401 ? "请在团队任务中重新登录猩球办公。" : `无法读取猩球原单或附件（HTTP ${response.status}），请核对原单和查看权限。`);
      return;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > (file?.size ?? MAX_ATTACHMENT_BYTES)) {
        await reader.cancel();
        await fail(file ? "附件大小与原单记录不一致，请重试。" : "原单资料超过 20 MB，请打开猩球原单查看。");
        return;
      }
      chunks.push(value);
    }
    await fetch(endpoint, { ...local, method: "POST", body: Buffer.concat(chunks, size) });
  } catch {
    await fail("猩球原单读取失败，请确认网络和团队任务登录状态后重试。");
  }
}
