import { describe, expect, it, vi } from "vitest";
import { openBotAction, readSurface } from "../bots/botSurface.js";
import { changeSetMaterial, changeSurface, imageSurface, linkedCommit, linkMaterial, mentionSurface } from "./materials.js";

describe("conversation material drops", () => {
  function material(props: ReturnType<typeof imageSurface> | ReturnType<typeof changeSurface>) {
    // The drop registry only uses object identity for these targets, no DOM layout needed.
    const element = {} as Element;
    const dispose = "ref" in props && props.ref?.(element);
    const item = readSurface(element, element);
    if (dispose) dispose();
    expect(readSurface(element, element)).toBeUndefined();
    return item;
  }

  it("passes an attachment id, never a preview URL or local data folder, and respects channel restrictions", () => {
    const image = { id: "img-1", path: "C:/private/attachments/img-1.png" };
    const attached = material(imageSurface(image, "截图.png"));
    expect(attached).toMatchObject({ kind: "image", title: "截图.png", attachmentId: "img-1", text: "截图.png" });
    expect(JSON.stringify(attached)).not.toContain("private");
    expect(material(imageSurface({ ...image, visionOrigin: "same-channel" }))).toBeUndefined();
    const local = material(imageSurface({ ...image, id: null }));
    expect(local).toMatchObject({ kind: "file", text: image.path, hint: "松手引用图片路径" });
    expect(local?.attachmentId).toBeUndefined();
  });

  it("keeps GitHub and GitLab commit references without credentials, queries or anchors", () => {
    expect(linkedCommit("https://tester:example@git.example/team/project/commit/AB24CD8?auth=test#diff-A")?.text).toBe("https://git.example/team/project\nGit 提交 ab24cd8");
    expect(linkedCommit("https://git.example/team/project/-/commit/23ab42d/")?.text).toBe("https://git.example/team/project\nGit 提交 23ab42d");
    expect(linkedCommit("https://git.example/team/project/commit/1234")).toBeNull();
    expect(linkedCommit("file:///team/project/commit/12345678")).toBeNull();
    expect(linkedCommit("invalid")).toBeNull();
  });

  it("keeps recorded differences even for a deleted file", () => {
    const item = material(changeSurface({ path: "lib/old.ts", change: "delete", added: 0, removed: 1, diff: "-const value = 0;" }));
    expect(item?.text).toBe("lib/old.ts\n删除 · +0 −1\n-const value = 0;");
  });

  it("quotes a document, an AMO reference and a bare link without URL credentials, queries or fragments", () => {
    const raw = "https://someone:private@docs.example/protocol?signature=private#private";
    const doc = linkMaterial(raw, "猩球办公机器人协议");
    expect(doc).toMatchObject({ kind: "text", title: "文档 · 猩球办公机器人协议", text: "猩球办公机器人协议\nhttps://docs.example/protocol" });
    expect(JSON.stringify(linkMaterial(raw, raw))).not.toContain("private");
    expect(linkMaterial("amo://task/task-42?key=private#private", "需求")?.text).toBe("需求\namo://task/task-42");
    expect(linkMaterial("https://git.example/repo/commit/a91bcde?key=private", "提交")?.kind).toBe("commit");
    expect(linkMaterial("docs/protocol.md#L2-L6", "协议")?.text).toBe("docs/protocol.md:2-6");
    expect(linkMaterial("docs/protocol.md", "协议", false)).toBeNull();
    expect(linkMaterial("javascript:alert(1)", "链接")).toBeNull();
    expect(linkMaterial("https://", "异常地址")).toBeNull();
    expect(material(mentionSurface("会话", "@讨论", "s-42"))?.text).toBe("@讨论\nAMO 会话 s-42");
  });

  it("also strips signed URLs from the explicit selection and whole-reply preview paths", () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });
    try {
      const url = "https://me:private@docs.example/a?token=private#private";
      openBotAction({ ids: ["bot"], number: "14", items: [
        { kind: "text", title: "选中文字", text: url, hint: "" },
        { kind: "reply", title: "AI 回复", text: `[协议](${url})、[主页](https://docs.example/)`, hint: "" },
      ] });
      const items = dispatchEvent.mock.calls[0]![0].detail.items;
      expect(items[0].text).toBe("https://docs.example/a");
      expect(items[1].text).toBe("[协议](https://docs.example/a)、[主页](https://docs.example/)");
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps every path, counts and later patches when one diff exceeds the message limit", () => {
    const first = { path: "src/a.ts", change: "update", added: 8, removed: 28, diff: "+abc".repeat(10_000) } as const;
    const group = changeSetMaterial([first, { path: "old.md", change: "delete", added: 0, removed: 1, diff: "-old" }], "本轮改动", "turn:1");
    expect(group.title).toBe("本轮改动 · 2 个文件 · +8 −29");
    expect(group.text).toContain("src/a.ts");
    expect(group.text).toContain("old.md · 删除");
    expect(group.text).toContain("已截断");
    expect(group.text).toContain("-old");
    expect(group.text.length).toBeLessThanOrEqual(16_000);
    expect(material(changeSurface(first))?.text.length).toBeLessThanOrEqual(16_000);
    const many = changeSetMaterial(Array.from({ length: 900 }, (_, i) => ({ ...first, path: i + "/a.ts" })), "会话改动", "changes:1");
    expect(many.text.length).toBeLessThanOrEqual(16_000);
    expect(many.text).toContain("个文件未列出");
  });
});
