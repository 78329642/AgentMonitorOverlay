import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HostError } from "../../core/shared.js";

const exportScene = "import bpy,sys; bpy.ops.export_scene.gltf(filepath=sys.argv[-1], export_format='GLB', use_visible=True, export_animations=False, export_apply=True)";

export async function blendPreview(path: string) {
  const dir = await mkdtemp(join(tmpdir(), "amo-blend-"));
  const output = join(dir, "preview.glb");
  try {
    await promisify(execFile)(process.env.BLENDER_PATH || "blender", [
      "--background", "--factory-startup", "--disable-autoexec", path, "--python-exit-code", "1", "--python-expr", exportScene, "--", output,
    ], { cwd: dir, windowsHide: true, timeout: 90000 });
    if ((await stat(output)).size > 256 * 1024 * 1024) throw new HostError("bad_request", "转换后的模型超过 256 MB，无法预览。");
    return await readFile(output);
  } catch (error) {
    if (error instanceof HostError) throw error;
    const { code, syscall } = error as NodeJS.ErrnoException;
    const missing = code === "ENOENT" && syscall?.startsWith("spawn");
    throw new HostError("bad_request", missing ? "找不到 Blender，请将它加入 PATH 或设置 BLENDER_PATH 指向可执行文件。" : "Blender 转换失败，请检查文件和 Blender 版本。");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
