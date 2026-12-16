import { mentionSpans } from "./mentions.js";

/** Only split addressed instructions. Ordinary prose mentioning bots keeps its existing routing. */
export function botDispatch(text: string, picked: readonly { name: string; id: string }[]) {
  if (picked.length < 2) return;
  const byName = new Map(picked.map(bot => [bot.name, bot.id]));
  const messages = new Map<string, string>();
  const group = new Set<string>();
  let body = "";
  let sections = 0;
  function flush() {
    for (const id of group) messages.set(id, [messages.get(id), body.trim()].filter(Boolean).join("\n\n"));
    sections++;
    group.clear();
    body = "";
  }
  for (const part of mentionSpans(text, [...byName.keys()])) {
    if (!part.mention) { body += part.text; continue; }
    body = body.replace(/(^|\n)[ \t]*\d+[.、．][ \t]*$/u, "$1");
    if (body.trim()) {
      if (!group.size) return;
      flush();
    }
    group.add(byName.get(part.text.slice(1))!);
  }
  if (!sections) return;
  if (!body.trim()) return { error: "请在最后一个机器人标签后写下要交给它的事。" };
  flush();
  return { messages };
}
