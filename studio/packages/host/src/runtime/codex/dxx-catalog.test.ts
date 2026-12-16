import { expect, it } from "vitest";
import { dxxCatalog } from "./dxx-catalog.js";

it("combines per-model overrides with Dxx compatibility without changing other channels", () => {
  const raw = JSON.stringify({ models: [
    { slug: "gpt-a", use_responses_lite: true, tool_mode: "original", service_tiers: [{ id: "priority" }] },
    { slug: "gpt-b", use_responses_lite: true, default_reasoning_level: "low" },
  ] });
  const rules = [
    { model: "gpt-a", efforts: ["medium", "xhigh"], defaultEffort: "medium", fast: false },
    { model: "alias", efforts: ["high"], defaultEffort: "high", fast: true },
  ];
  const ordinary = JSON.parse(dxxCatalog(raw, rules, false)!).models;
  expect(ordinary[0]).toMatchObject({ tool_mode: "original", use_responses_lite: true, service_tiers: [], default_reasoning_level: "medium" });
  expect(ordinary[1]).toEqual(JSON.parse(raw).models[1]);
  expect(ordinary[2]).toMatchObject({ slug: "alias", use_responses_lite: false, service_tiers: [{ id: "priority" }] });
  const dxx = JSON.parse(dxxCatalog(raw, rules, true)!).models;
  expect(dxx.map((m: { use_responses_lite: boolean }) => m.use_responses_lite)).toEqual([false, false, false]);
  expect(dxx[0].supported_reasoning_levels).toMatchObject([{ effort: "medium" }, { effort: "xhigh" }]);
});
