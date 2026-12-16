import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Store } from "../../packages/host/dist/store/store.js";
import { launchStudio, screenshot } from "../support/studio.js";

test("筛选并批量归档已完成的子会话，再整批撤销", async () => {
  const root = mkdtempSync(join(tmpdir(), "amo-studio-e2e-archive-children-"));
  const project = join(root, "sample");
  mkdirSync(project);
  const store = new Store(join(root, "data", "studio.db"));
  const workspaceId = store.addWorkspace({ path: project, name: "工作台" }).id;
  const task = store.createTask({ title: "核对版本更新", workspaceId, column: "doing" });
  const common = { taskId: task.id, topicId: null, runtime: "codex", profileId: "codex-mock", workspaceId, writer: "workbench", runtimeRef: null } as const;
  const parent = store.createSession({ ...common, parentId: null, kind: "main", title: "汇总更新", status: "idle" });
  for (const title of ["检查更新清单", "核对文件完整性"]) store.createSession({ ...common, parentId: parent.id, kind: "sub", title, status: "completed" });
  store.createSession({ ...common, parentId: parent.id, kind: "sub", title: "暂停检查", status: "interrupted" });
  store.close();
  const studio = await launchStudio({ root });
  try {
    const { page, app } = studio;
    await page.getByTestId("task-card").filter({ hasText: task.title }).click();
    await page.getByRole("button", { name: "批量归档子会话" }).click();
    const dialog = page.getByRole("dialog", { name: "批量归档子会话" });
    await expect(dialog).toContainText("没有符合条件");
    await dialog.getByLabel("闲置时间").selectOption("0");
    await dialog.getByLabel("全选（2）").check();
    await screenshot(app, "studio", "archive-children", page);
    await dialog.getByRole("button", { name: "归档所选（2）" }).click();
    await expect(dialog).toContainText("已归档 2 个子会话");
    await dialog.getByRole("button", { name: "撤销本次归档" }).click();
    await expect(dialog).toContainText("已恢复 2 个子会话");
    await dialog.getByRole("button", { name: "关闭" }).click();
    await expect(page.getByTestId("archived-toggle")).toHaveCount(0);
  } finally { await studio.close(); }
});
