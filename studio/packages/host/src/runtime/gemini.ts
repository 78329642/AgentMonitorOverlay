import { existsSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { ModelProfile, ProfileChoices } from "@amo-studio/protocol";
import type { CredentialReader } from "./credentials.js";
import { AcpConnection } from "./acp/connection.js";
import { resolveNode } from "./dsh/install.js";

export const GEMINI_MISSING = "未找到 Gemini CLI，请安装支持 ACP 网关的 Gemini CLI，并把 gemini 加到 PATH";

export function findGemini(env: NodeJS.ProcessEnv = process.env) {
  const paths = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  if (env.APPDATA) paths.push(join(env.APPDATA, "npm"));
  for (const dir of paths) {
    const binary = join(dir, process.platform === "win32" ? "gemini.exe" : "gemini");
    if (existsSync(binary)) return { command: binary, args: [] };
    const cli = join(dir, "node_modules", "@google", "gemini-cli", "bundle", "gemini.js");
    if (existsSync(cli)) {
      const node = resolveNode(env);
      if (node) return { command: node, args: [cli] };
    }
  }
  return null;
}

export class GeminiAgent {
  constructor(
    private readonly dir: string,
    private readonly providers: Record<string, { baseUrl: string; revision: number }>,
    private readonly credentials: CredentialReader,
    private readonly agent?: { command: string; args: readonly string[] },
  ) {}

  choices(profile: ModelProfile): ProfileChoices {
    return {
      profileId: profile.id, source: "builtin", defaultPermission: "default",
      models: profile.model ? [{ id: profile.model, label: profile.model, efforts: [], isDefault: true }] : [],
      permissions: [
        { id: "default", label: "按需询问", description: "由 Gemini CLI 按默认规则请求批准" },
        { id: "read-only", label: "计划模式", description: "Gemini CLI 以计划模式启动，只分析和规划" },
      ],
    };
  }

  route(profile: ModelProfile | undefined, model: string | undefined): string {
    return JSON.stringify([profile && this.providers[profile.id]?.revision, model ?? profile?.model]);
  }

  private access(profile: ModelProfile) {
    const provider = this.providers[profile.id];
    const key = profile.credentialId && this.credentials.read(profile.credentialId);
    if (!provider || !key) throw Object.assign(new Error(`请在设置 → 模型与渠道 →「${profile.label}」中填写 Gemini 地址和 API Key`), { code: "bad_request" });
    return { baseUrl: provider.baseUrl, key };
  }

  spawn(profile: ModelProfile, cwd: string, env: NodeJS.ProcessEnv, permission: "read-only" | "default", selected: string | undefined, onRequest: ConstructorParameters<typeof AcpConnection>[1]): AcpConnection {
    const launch = this.agent ?? findGemini(env);
    if (!launch) throw Object.assign(new Error(GEMINI_MISSING), { code: "bad_request" });
    const { baseUrl, key } = this.access(profile);
    const home = join(this.dir, profile.id);
    mkdirSync(home, { recursive: true });
    for (const name of Object.keys(env)) if (/^(GEMINI_|GOOGLE_(GEMINI_|API_KEY|GENAI_|VERTEX_))/i.test(name)) delete env[name];
    Object.assign(env, { GEMINI_CLI_HOME: home, GOOGLE_GEMINI_BASE_URL: baseUrl, NO_BROWSER: "true" });
    const model = selected ?? profile.model;
    const args = [...launch.args, "--acp", "--approval-mode", permission === "read-only" ? "plan" : "default"];
    if (model) args.push("--model", model.replace(/^models\//, ""));
    return new AcpConnection({ cwd, env, command: launch.command, args, name: "Gemini CLI", redact: key }, onRequest);
  }

  async authenticate(conn: AcpConnection, profile: ModelProfile): Promise<void> {
    const { baseUrl, key } = this.access(profile);
    await conn.request("authenticate", { methodId: "gateway", _meta: { "api-key": key, gateway: { baseUrl } } });
  }

  async explainFile(profile: ModelProfile, selected: string | null, input: string, instructions: string): Promise<string> {
    const { baseUrl, key } = this.access(profile);
    const model = selected ?? profile.model;
    if (!model) throw new Error("请先选择 Gemini 文件简介的型号");
    const response = await fetch(`${baseUrl}/v1beta/models/${encodeURIComponent(model.replace(/^models\//, ""))}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, redirect: "error", signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: input }] }] }),
    });
    if (!response.ok) throw new Error(`Gemini 文件简介请求失败（HTTP ${response.status}）`);
    const reply = await response.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
    return reply.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text).join("") ?? "";
  }
}
