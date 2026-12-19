import { expect, it } from "vitest";
import { materialOptions } from "./labFlags.js";

it("keeps saved material option numbers stable without reusing retired slots", () => {
  expect(materialOptions.map(([id]) => id)).toEqual([62, 63, 64, 69, 70, 74, 76, 85, 94, 95, 96, 97, 98]);
  expect(Object.fromEntries(materialOptions)).toMatchObject({ 70: "存入记忆", 94: "窗外取材", 96: "贴图取景", 98: "视频选帧" });
});
