import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { utils, write } from "@e965/xlsx";
import { expect, test } from "@playwright/test";
import type { Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("viewer previews worksheets and quoted CSV", async () => {
  const studio = await launchStudio({ mockModel: false });
  try {
    const { app, page } = studio;
    const dir = studio.workspace("sheets");
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet([["编号", "名称", "库存"], ["001", "铅笔", 12], ["002", "笔记本", 36]]), "库存");
    utils.book_append_sheet(book, utils.aoa_to_sheet(Array.from({ length: 101 }, (_, i) => ["记录" + i])), "明细");
    writeFileSync(join(dir, "stock.xlsx"), write(book, { type: "buffer", bookType: "xlsx" }));
    writeFileSync(join(dir, "stock.csv"), '0012,"中文,内容"');
    execFileSync("git", ["-C", dir, "init", "-q"], { windowsHide: true });
    const workspace = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
    const newWindow = app.waitForEvent("window");
    const open = (path: string) => page.evaluate(target => (window as unknown as { amo: { openViewer(t: unknown): Promise<void> } }).amo.openViewer(target), { path, workspaceId: workspace.id });
    await open("stock.xlsx");
    const viewer = await newWindow;
    await expect(viewer.getByRole("cell", { name: "铅笔" })).toBeVisible();
    await screenshot(app, "studio", "viewer-sheet", viewer, "viewer");
    await viewer.getByLabel("工作表", { exact: true }).selectOption("1");
    await viewer.getByText("下一页", { exact: true }).click();
    await expect(viewer.getByText("记录100")).toBeVisible();
    await open("stock.csv");
    await expect(viewer.getByText("0012")).toBeVisible();
    await expect(viewer.getByText("中文,内容")).toBeVisible();
  } finally {
    await studio.close();
  }
});
