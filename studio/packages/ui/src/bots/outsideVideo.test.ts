import { expect, it } from "vitest";
import { outsideLink } from "./OutsideVideo.js";

it("only carries the web origin and path, omitting credentials, signed queries and fragments", () => {
  expect(outsideLink(" https://demo:pass@Example.test:8443/review/1?signature=secret#token ")).toBe("https://example.test:8443/review/1");
  expect(outsideLink("HTTP://example.test/path%20name")).toBe("http://example.test/path%20name");
});

it("rejects relative paths, invalid ports, multi-line drags and non-web schemes", () => {
  for (const value of ["", "https://", "file:///local", "javascript:void(0)", "blob:https://demo.test/id", "https:///foo", "http://test:999999", "https://a.test/\nhttps://b.test", "https://a.test/\\foo"]) {
    expect(outsideLink(value)).toBe("");
  }
});
