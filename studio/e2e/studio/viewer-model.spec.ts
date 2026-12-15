import { execFileSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Workspace } from "@amo-studio/protocol";
import { launchStudio, screenshot } from "../support/studio.js";

test("viewer rotates, zooms and resets local models", async () => {
  const studio = await launchStudio({ mockModel: false });
  try {
    const { app, page } = studio;
    const dir = studio.workspace("models");
    const names = ["模型 #1.OBJ"];
    writeFileSync(join(dir, names[0]!), "v 0 0 0\nv 2 0 0\nv 0 2 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n");
    if (process.env.BLENDER_PATH) {
      execFileSync(process.env.BLENDER_PATH, ["-b", "--factory-startup", "--python-expr",
        "import bpy,os; bpy.ops.mesh.primitive_monkey_add(location=(2,0,0)); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('test.blend'),compress=True); bpy.ops.export_scene.fbx(filepath=os.path.abspath('test.fbx'), object_types={'MESH'}); bpy.context.object.modifiers.new('Smooth','SUBSURF'); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('modified.blend'))"],
        { cwd: dir, windowsHide: true });
      names.push("test.fbx", "test.blend");
    }
    execFileSync("git", ["-C", dir, "init", "-q"], { windowsHide: true });
    const workspace = await studio.api<Workspace>("POST", "/api/workspaces", { path: dir });
    const newWindow = app.waitForEvent("window");
    for (const path of names) {
      await page.evaluate((target) => (window as unknown as { amo: { openViewer(t: unknown): Promise<void> } }).amo.openViewer(target), { path, workspaceId: workspace.id });
      const viewer = await newWindow;
      await expect(viewer.getByText(path, { exact: true }).first()).toBeVisible();
      const canvas = viewer.locator('canvas[aria-label="三维模型"]');
      await expect(canvas).toBeVisible({ timeout: 15000 });
      await screenshot(app, "studio", "viewer-model-" + path.split(".").pop(), viewer, "viewer");
      const start = await canvas.screenshot();
      await canvas.hover();
      const rect = (await canvas.boundingBox())!;
      await viewer.mouse.down();
      await viewer.mouse.move(rect.x + rect.width * 0.7, rect.y + rect.height * 0.6, { steps: 5 });
      await viewer.mouse.up();
      const rotated = await canvas.screenshot();
      expect(rotated.equals(start)).toBe(false);
      await viewer.mouse.wheel(0, -250);
      await expect.poll(async () => (await canvas.screenshot()).equals(rotated)).toBe(false);
      await canvas.dblclick();
      await expect.poll(async () => (await canvas.screenshot()).equals(start)).toBe(true);
      if (path.endsWith(".blend")) {
        await expect(canvas).toHaveAttribute("data-blend", "worker");
        await viewer.getByTestId("viewer-reload").click();
        await expect(canvas).toHaveAttribute("data-blend", "cache");
        expect((await canvas.screenshot()).equals(start)).toBe(true);
        copyFileSync(join(dir, "modified.blend"), join(dir, path));
        await viewer.getByTestId("viewer-reload").click();
        await expect(canvas).toHaveAttribute("data-blend", "blender", { timeout: 15000 });
        expect((await canvas.screenshot()).equals(start)).toBe(false);
      }
    }
  } finally {
    await studio.close();
  }
});
