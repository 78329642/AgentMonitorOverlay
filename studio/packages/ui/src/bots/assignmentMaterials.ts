import { splitFileRefItems, withFileRefs, type FileRefItem } from "@amo-studio/protocol";
import { baseName } from "../attach/refs.js";
import { inlineFileNote } from "../attach/inlineResources.js";

export type Material = { key: string; name: string } & ({ kind: "图"; id: string } | { kind: "文件"; ref: FileRefItem });
export interface AssignmentDraft { text: string; materials: Material[] }
const marker = /【(图|文件) (\d+)】/gu;
export function label(materials: readonly Material[], index: number) {
  const item = materials[index]!;
  return `【${item.kind} ${materials.slice(0, index + 1).filter(m => m.kind === item.kind).length}】`;
}

export function assignmentDraft(message: { text: string; ids: string[] }): AssignmentDraft {
  const { text, refs } = splitFileRefItems(message.text);
  const materials: Material[] = [];
  const body = text.replace(/【(图片|资源) (\d+)：([^】]*)】/gu, (whole, kind: string, num: string, name: string) => {
    const n = Number(num) - 1;
    const id = message.ids[n];
    const ref = refs[n];
    const item: Material | undefined = kind === "图片" ? id ? { kind: "图", key: id, id, name } : undefined :
      ref ? { kind: "文件", key: "file-" + n, ref, name: baseName(ref.path) } : undefined;
    if (!item) return whole;
    if (!materials.some(m => m.key === item.key)) materials.push(item);
    return label(materials, materials.findIndex(m => m.key === item.key));
  });
  if (new Set(message.ids).size + refs.length !== materials.length) throw new Error("材料与行内标记不一致，请在原输入框重新选择。");
  return { text: body, materials };
}

export function arrange(draft: AssignmentDraft, from: number, to?: number): AssignmentDraft {
  const materials = draft.materials.slice();
  const [moved] = materials.splice(from, 1);
  if (!moved) return draft;
  if (to !== undefined) materials.splice(to, 0, moved);
  const text = draft.text.replace(marker, token => {
    const old = draft.materials.find((_, i) => label(draft.materials, i) === token);
    if (!old) return token;
    const index = materials.indexOf(old);
    return index === -1 ? `【已删除：${old.name}】` : label(materials, index);
  });
  return { materials, text };
}

export function assignmentMessage({ text, materials }: AssignmentDraft) {
  if (text.includes("【已删除：")) throw new Error("正文仍引用已删除的材料，请修改标记所在的文字。");
  const body = text.replace(marker, token => {
    const i = materials.findIndex((_, i) => label(materials, i) === token);
    if (i < 0) throw new Error("找不到 " + token + "，请核对正文。");
    const m = materials[i]!;
    const num = token.match(/\d+/u)![0];
    return `【${m.kind === "图" ? "图片" : "资源"} ${num}：${m.name.replace(/[\r\n【】]/g, " ")}】`;
  });
  const ids: string[] = [];
  const refs: FileRefItem[] = [];
  for (const [i, m] of materials.entries()) {
    if (!text.includes(label(materials, i))) throw new Error(m.name + " 没有正文标记，请插入引用或移除材料。");
    if (m.kind === "图") ids.push(m.id);
    else {
      const note = m.ref.note?.replace(/^文中资源 \d+(?:；)?/u, "");
      refs.push({ ...m.ref, note: inlineFileNote(refs.length + 1) + (note ? "；" + note : "") });
    }
  }
  return { text: withFileRefs(body, refs).trim(), attachments: ids };
}
