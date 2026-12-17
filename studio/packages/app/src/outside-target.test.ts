import { expect, it, vi } from "vitest";
import { inspectOutside, outsideResult } from "./outside-target.js";

vi.mock("electron", () => ({ screen: {} }));

it("keeps browser origin and path without credentials, query values, fragments or search text", () => {
  const web = (url: string) => outsideResult({ app: "msedge", title: "示例", url });
  expect(web("https://example.com/a?q=hidden#private")).toEqual({ kind: "web", title: "示例", url: "https://example.com/a" });
  expect(web("example.com/b#state").url).toBe("example.com/b");
  for (const input of ["http://user:secret@example.com", "搜索关键字", "javascript:alert(1)", "file:///C:/secret", "edge://settings", "//example.com"]) {
    expect(web(input).url).toBeUndefined();
  }
  expect(outsideResult({ app: "chrome", title: "https://me:secret@site.test/a?token=hidden" }).title).not.toMatch(/secret|hidden/);
  expect(outsideResult({ app: "notepad", url: "https://site.test" }).url).toBeUndefined();
});

it("requires a local Explorer path and never derives one from a player title", () => {
  const explorer = (path: string) => outsideResult({ app: "Explorer", path });
  expect(explorer("D:\\资料\\项目说明.md")).toEqual({ kind: "file", title: "项目说明.md", path: "D:\\资料\\项目说明.md" });
  expect(explorer("C:\\Sample.MP4").kind).toBe("video");
  expect(explorer("C:\\Sample.JpEg").kind).toBe("image");
  for (const bad of ["file.md", "D:\\a\\..\\b", "\\\\server\\share\\file", "C:\\a:secret", "::{virtual}"]) {
    expect(explorer(bad).path).toBeUndefined();
  }
  expect(outsideResult({ app: "vlc", title: "C:\\movie.mp4", path: "C:\\movie.mp4" })).toEqual({ kind: "video", title: "C:\\movie.mp4" });
  expect(outsideResult({ app: "PixPin", title: "贴图" })).toEqual({ kind: "image", title: "贴图" });
});

it("returns a neutral window instead of running a probe for malformed screen coordinates", async () => {
  await expect(inspectOutside({ x: NaN, y: 0 })).resolves.toEqual({ kind: "window", title: "外部窗口" });
});
