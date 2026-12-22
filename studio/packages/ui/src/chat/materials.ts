import { isCommitRef, type FileDiff, type MessageImage } from "@amo-studio/protocol";
import { botSurface, type BotMaterial } from "../bots/botSurface.js";
import { fileName, parseLinkTarget } from "../files/paths.js";

/** Only the visible attachment reference may leave this conversation. Never use a signed preview URL. */
export function imageSurface(image: MessageImage, label?: string) {
  if (image.visionOrigin) return {};
  const name = fileName(label || image.path);
  const id = image.id;
  return id ? botSurface(() => ({ kind: "image", title: name, text: name, attachmentId: id, hint: "松手请我看图" }))
    : botSurface(() => ({ kind: "file", title: name, text: image.path, hint: "松手引用图片路径" }));
}

// Leave space for the user's instructions and the optional delivery fields in a 20,000-character message.
const CHANGE_LIMIT = 16_000;
const changeStat = (file: FileDiff) => `${file.change === "add" ? "新增" : file.change === "delete" ? "删除" : "修改"} · +${file.added} −${file.removed}`;
export function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  const suffix = "…（已截断）";
  return text.slice(0, Math.max(0, limit - suffix.length)).replace(/[\uD800-\uDBFF]$/, "") + suffix;
}

export function changeSurface(file: FileDiff, path = file.path) {
  return botSurface(() => ({
    kind: "file", title: `本轮改动 · ${fileName(path)}`, hint: "松手检查这处改动",
    text: excerpt([path, changeStat(file), (file.diff || "本轮没有记录具体差异。").slice(0, CHANGE_LIMIT)].join("\n"), CHANGE_LIMIT),
  }));
}

/** Reserve space for the file list first. A large first patch must not swallow all later changes. */
export function changeSetMaterial(files: readonly FileDiff[], scope: string, key: string, cwd?: string): BotMaterial {
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const summary = `${scope} · ${files.length} 个文件 · +${added} −${removed}`;
  const lines = [cwd || ".", summary];
  let count = 0;
  let available = CHANGE_LIMIT - lines.join("\n").length - 80;
  for (const [i, file] of files.entries()) {
    const line = `[${i + 1}] ${file.path} · ${changeStat(file)}${file.diff ? "" : " · 未记录具体差异"}`;
    if (line.length + 1 > available) {
      lines.push(`另有 ${files.length - i} 个文件未列出，请在 Review 中查看完整改动。`);
      break;
    }
    lines.push(line);
    available -= line.length + 1;
    count++;
  }
  const listed = files.slice(0, count);
  let remaining = listed.filter(file => file.diff).length;
  for (const [i, file] of listed.entries()) {
    if (!file.diff) continue;
    const budget = Math.floor(available / remaining--);
    if (budget < 32) { lines.push("其余差异已省略，请在 Review 中查看。"); break; }
    const part = `\n[${i + 1}]\n` + excerpt(file.diff, budget - 16);
    lines.push(part);
    available -= part.length + 1;
  }
  return { kind: "file", key, title: summary, hint: `松手检查${scope} · ${files.length} 个文件`, text: lines.join("\n") };
}

/** An inline Git reference is a more precise target than the surrounding reply. */
export function commitMaterial(sha: string, repo?: string, subject?: string): BotMaterial {
  return { kind: "commit", title: `提交 ${sha.slice(0, 10)}`, text: [repo, `Git 提交 ${sha}`, subject].filter(Boolean).join("\n"), hint: "松手审查这次提交" };
}

/** A permalink may include credentials or a one-time query. Keep only the repository path and commit. */
export function linkedCommit(href?: string | null) {
  if (!href) return null;
  try {
    const url = new URL(href);
    const match = /^(.+?)(?:\/-)?\/commit\/([a-f0-9]+)\/?$/i.exec(url.pathname);
    const sha = match?.[2]?.toLowerCase();
    return /^https?:$/.test(url.protocol) && match && isCommitRef(sha) ? commitMaterial(sha, url.origin + match[1]) : null;
  } catch { return null; }
}

/** Treat model-authored URLs as references only. Neither the raw URL nor its label may carry a signed query. */
export function linkMaterial(href: string, label: string, local = true): BotMaterial | null {
  const commit = linkedCommit(href);
  if (commit) return commit;
  const name = /[:/?#&@=]/.test(label) ? "" : excerpt(label.trim(), 100);
  if (/^(?:https?|amo|amo-studio):\/\//i.test(href)) {
    let url: URL;
    try { url = new URL(href); } catch { return null; }
    if (!url.hostname) return null;
    const internal = url.protocol === "amo:" || url.protocol === "amo-studio:";
    const target = (internal ? url.protocol + "//" + url.host : url.origin) + url.pathname;
    const type = internal ? "AMO 引用" : /协议|文档/.test(name) || /\.(?:pdf|docx?|md)$/i.test(url.pathname) ? "文档" : "网页";
    const title = name || url.hostname;
    return { kind: "text", title: `${type} · ${title}`, text: title + "\n" + target, hint: `松手引用${type} · ${excerpt(title, 22)}` };
  }
  // A not-yet-resolved local Markdown document can still be quoted as a path. Do not claim it exists.
  const file = local && parseLinkTarget(href);
  if (!file || /[?#]/.test(file.path)) return null;
  const line = file.line ? `:${file.line}${file.endLine ? "-" + file.endLine : file.column ? ":" + file.column : ""}` : "";
  return { kind: "file", title: name || fileName(file.path), text: file.path + line, hint: "松手仅引用文档路径" };
}

export function mentionSurface(type: string, label: string, id?: string) {
  const target = id && /^[\w-]+$/.test(id) ? `AMO ${type} ${id}` : `AMO ${type}`;
  return botSurface(() => ({ kind: "text", title: type + " · " + label, text: label + "\n" + target, hint: `松手引用${type} · ${excerpt(label, 22)}` }));
}

// Markdown renders anchors itself. Register the anchors at mount so the flight frame follows the link, not the paragraph.
export function replySurface(id: string, markdown: string, local: boolean) {
  const link = (anchor: Element) => linkMaterial(anchor.getAttribute("href") ?? anchor.getAttribute("title") ?? "", anchor.textContent ?? "", local);
  const parent = botSurface(hit => {
    const anchor = hit.closest("a.md-link");
    if (anchor) return anchor.hasAttribute("data-file-link") ? null : link(anchor);
    return { kind: "reply", key: id, title: "AI 回复", text: markdown, hint: "松手请我点评回复" };
  });
  return { ...parent, ref(element: Element | null) {
    if (!element) return;
    const release = parent.ref(element);
    const children = Array.from(element.querySelectorAll("a.md-link:not([data-file-link]):not([data-bot-surface])"), anchor => {
      const remove = botSurface(() => link(anchor)).ref(anchor);
      anchor.setAttribute("data-bot-surface", "");
      return () => { remove?.(); anchor.removeAttribute("data-bot-surface"); };
    });
    return () => { release?.(); children.forEach(remove => remove()); };
  } };
}
