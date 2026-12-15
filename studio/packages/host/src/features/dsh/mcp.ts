import { fail, type AmoTool, type ToolContext } from "../../mcp/tool-kit.js";
import { visionToolDescription, visionToolSchema } from "../../runtime/deepseek/vision-files.js";

export function dshTools({ caller, service, discoveringVision }: ToolContext): AmoTool[] {
  const runtime = service.options.dsh;
  const session = caller && service.store.getSession(caller.sessionId);
  if (!runtime || (!discoveringVision && session?.runtime !== "dsh")) return [];
  return [{
    name: "view_image", title: "查看图片", description: visionToolDescription, inputSchema: visionToolSchema.shape,
    readOnly: true, autoApprove: true,
    async run(args) {
      if (!caller || session?.runtime !== "dsh") return fail("尚未绑定 DSH 会话，无法查看图片。");
      try { return { content: [{ type: "text", text: await runtime.viewImage(caller.sessionId, args) }] }; }
      catch (error) { return fail(error instanceof Error && "code" in error && error.code === "bad_request" ? error.message : "无法查看图片，请检查图片引用或工作目录内的文件。"); }
    },
  }];
}
