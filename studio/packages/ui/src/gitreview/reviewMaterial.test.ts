import { expect, it, vi } from "vitest";
import type { GitChangedFile } from "@amo-studio/protocol";
import { reviewContent, reviewHint, type ReviewSnapshot } from "./reviewMaterial.js";

function scene() {
  const files: GitChangedFile[] = [
    { path: "src/A.cs", status: "modified", additions: 2, deletions: 1, binary: false },
    { path: "art/B.cs", oldPath: "art/C.cs", status: "renamed", additions: 1, deletions: 0, binary: false },
    { path: "art/B.png", status: "added", additions: 0, deletions: 0, binary: true },
  ];
  const diff = vi.fn((file: GitChangedFile) => "+ " + file.path + " 的内容");
  return { workspace: { name: "游戏", path: "E:\\tree" }, scope: "提交 abcdef01", selected: files[0]!.path, files, diff } satisfies ReviewSnapshot;
}

it("keeps a non-selected file's path, rename and own patch separate from the selected diff", async () => {
  const data = scene();
  const file = await reviewContent(data, { kind: "file", path: "art/B.cs" });
  expect(file).toMatchObject({ kind: "file", title: "文件 · B.cs", hint: "松手检查文件 · B.cs" });
  expect(file?.text).toContain("E:\\tree\\art\\B.cs\nGit Review · 游戏 · 提交 abcdef01");
  expect(file?.text).toContain("art/C.cs → art/B.cs");
  expect(file?.text).toContain("+ art/B.cs 的内容");
  expect(file?.text).not.toContain("A.cs");
  const diff = await reviewContent(data, { kind: "diff", path: "src/A.cs" });
  expect(diff?.hint).toContain("检查差异");
  expect(diff?.text).toContain("+ src/A.cs 的内容");
  expect(diff?.text).not.toContain("B.cs");
  expect(await reviewContent(data, { kind: "diff", path: "art/B.cs" })).toBeNull();
  expect(await reviewContent(data, { kind: "file", path: "missing" })).toBeNull();
  expect(data.diff).toHaveBeenCalledTimes(2);
});

it("lists the review scope and available files without fetching patches or scraping rendered controls", async () => {
  const data = scene();
  const all = await reviewContent({ ...data, truncated: true }, { kind: "review" });
  expect(all?.hint).toBe(reviewHint({ kind: "review" }, 3));
  expect(all?.text).toContain("仅列出 Review 已加载的部分");
  expect(all?.text).toContain("修改 · src/A.cs · +2 −1");
  expect(all?.text).toContain("新增 · art/B.png · 二进制文件");
  const image = await reviewContent(data, { kind: "file", path: "art/B.png" });
  expect(image?.text).toContain("二进制文件");
  expect(data.diff).not.toHaveBeenCalled();
});

it("retains absolute session paths and reserves space in the 20k preview on large or unavailable diffs", async () => {
  const data = scene();
  const path = "D:\\session\\Scripts\\A.cs";
  data.files[0]!.path = path;
  data.selected = path;
  data.diff.mockReturnValueOnce("+内容".repeat(8000));
  const material = await reviewContent(data, { kind: "diff", path });
  expect(material?.text.split("\n")[0]).toBe(path);
  expect(material?.text.length).toBeLessThanOrEqual(16000);
  expect(material?.text).toMatch(/已截断）$/);
  data.diff.mockImplementation(() => { throw new Error("不可见的错误详情"); });
  const fallback = await reviewContent(data, { kind: "file", path });
  expect(fallback?.text).toContain("仅引用文件路径和改动统计");
  expect(fallback?.text).not.toContain("不可见的错误详情");
});
