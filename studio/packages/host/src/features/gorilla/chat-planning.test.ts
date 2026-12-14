import { expect, it } from "vitest";
import type { GorillaChatPolicy, Workspace } from "@amo-studio/protocol";
import { defaultPlanPath, planningIntent, planningProject } from "./chat-planning.js";

it("requires a current instruction and a document context for an elliptical sample request", () => {
  for (const text of ["你随便写一个。", "可以编辑文档了吗？", "你的文档保存在哪？", "请不要写文档", "如果定稿就生成开工总文档", "帮我把方案发给大家", "他说：生成开工总文档", "只是举例，写一份活动方案", "就这么定了"]) {
    expect(planningIntent(text)).toBeUndefined();
  }
  expect(planningIntent("你随便写一个。", "你的文档保存在哪？")).toMatchObject({ example: true });
  expect(planningIntent("帮我写一个活动方案")).toMatchObject({ final: false });
  expect(planningIntent("把刚才讨论的内容整理成文档")).toMatchObject({ final: false });
  expect(planningIntent("修改一下之前的文档")).toMatchObject({ edit: true });
  expect(planningIntent("就这样定了，帮我出一份开工总文档")).toMatchObject({ final: true });
  expect(planningIntent("在项目「甲」更新文档「Docs/需求.md」：补齐验收标准")).toMatchObject({ edit: true, path: "Docs/需求.md" });
  expect(planningIntent("更新文档 Docs/需求.md")).toHaveProperty("refusal");
  expect(planningIntent("更新文档「甲.md」和「乙.md」")).toHaveProperty("refusal");
});

it("does not redirect a named unavailable project or guess between writable projects and directories", () => {
  const workspaces = ["甲", "乙", "丙"].map((name) => ({ id: "id-" + name, name })) as Workspace[];
  const projects = workspaces.slice(0, 2).map(({ id }) => ({ workspaceId: id, read: ["markdown-read"], write: { "markdown-write": "allow" } }));
  const policy = { projects } as GorillaChatPolicy;
  expect(planningProject(policy, workspaces, "写文档")).toHaveProperty("refusal");
  expect(planningProject(policy, workspaces, "在项目「乙」写文档")).toMatchObject({ project: workspaces[1] });
  const one = { ...policy, projects: policy.projects.slice(0, 1) };
  expect(planningProject(one, workspaces, "写文档")).toMatchObject({ project: workspaces[0] });
  expect(planningProject(one, workspaces, "在项目「不存在」写文档")).toHaveProperty("refusal");
  expect(planningProject(one, workspaces, "写一份丙的方案")).toHaveProperty("refusal");
  expect(defaultPlanPath(["Docs", "Plans"], "群", "话题")).toBeUndefined();
  expect(defaultPlanPath(["Docs"], "群", "话题")).toMatch(/^Docs\/方案-\w+\.md$/u);
  expect(defaultPlanPath([], "群", "话题")).not.toEqual(defaultPlanPath([], "群", "另一话题"));
  expect(defaultPlanPath([], "群", "话题")).not.toEqual(defaultPlanPath([], "另一群", "话题"));
});
