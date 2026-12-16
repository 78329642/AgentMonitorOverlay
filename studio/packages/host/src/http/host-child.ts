import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HostError } from "../core/shared.js";
import { HostPortInUseError, type DesktopApi } from "../desktop/server.js";
import { EncodedJsonReply, FileReply, JsonReply } from "./route.js";
import { HOST_BRIDGE_VERSION, type ApiReply, type ApiRequest, type Binding, type ToHost, type ToRuntime } from "./runtime-bridge.js";

async function dispatch(api: DesktopApi, request: ApiRequest): Promise<ApiReply> {
  try {
    if (request.kind === "ui") return { kind: "ui", dir: await api.devUiDir() };
    const target = api.routes[request.route];
    if (!target || target.method !== request.ctx.method) throw new HostError("bad_request", "未知的工作台请求。");
    const result = await api.invoke(target, { ...request.ctx, query: new URLSearchParams(request.ctx.query) });
    if (result instanceof FileReply) return { kind: "file", file: result };
    if (result instanceof EncodedJsonReply) return { kind: "encoded", data: result.body };
    if (result instanceof JsonReply) return { kind: "json", value: result.body, status: result.status };
    return { kind: "json", value: result, status: 200 };
  } catch (error) {
    if (error instanceof HostError) return { kind: "error", code: error.code, message: error.message, details: error.details };
    return { kind: "error", code: "internal", message: error instanceof Error ? error.message : String(error) };
  }
}

/** Each incarnation has its own IPC pipe and token-free message ids. An old response can
 * never arrive at a replacement Host, and a lost write is never automatically repeated. */
export class HostChild {
  private readonly child: ChildProcess;
  private readonly listeners = new Map<number, () => void>();
  private waiting?: (event: ToRuntime | Error) => void;
  private retiring = false;
  readonly ready: Promise<void>;
  readonly exited: Promise<unknown>;
  get pid() { return this.child.pid!; }
  get alive() { return this.child.connected && !this.retiring; }

  constructor(private readonly api: DesktopApi, onCrash: (host: HostChild) => void) {
    this.child = fork(fileURLToPath(new URL("../desktop/host.js", import.meta.url)), [], {
      execArgv: [], serialization: "advanced", stdio: ["ignore", "inherit", "inherit", "ipc"], windowsHide: true,
    });
    this.ready = this.waitFor("ready").then(() => undefined);
    // 'error' can be a failed IPC write while the process is still alive. Never treat
    // that as proof that another process may take the port.
    this.exited = new Promise<void>((resolve) => this.child.once("close", () => resolve()));
    this.child.on("message", (event: ToRuntime) => this.receive(event));
    this.child.on("error", (error) => this.waiting?.(error));
    void this.exited.then(() => {
      this.waiting?.(new Error("工作台 Host 已退出。"));
      this.clearSubscriptions();
      if (!this.retiring) onCrash(this);
    });
  }

  private clearSubscriptions() {
    for (const unsubscribe of this.listeners.values()) unsubscribe();
    this.listeners.clear();
  }

  private send(message: ToHost) {
    if (!this.alive) return;
    try {
      this.child.send(message, (error) => { if (error) this.waiting?.(error); });
    } catch (error) {
      this.waiting?.(error as Error);
      // Never let a disappearing window break a model's event loop.
      if (message.type === "reply" && this.alive) {
        this.child.send({ type: "reply", id: message.id, reply: { kind: "error", code: "internal", message: "无法传递后台响应。" } } satisfies ToHost, () => {});
      }
    }
  }

  private receive(event: ToRuntime) {
    if (this.retiring) return;
    switch (event.type) {
      case "request":
        void dispatch(this.api, event.request).then((reply) => this.send({ type: "reply", id: event.id, reply }));
        break;
      case "subscribe":
        this.listeners.set(event.id, this.api.subscribe!(event.since, (item) => this.send({ type: "event", id: event.id, event: item })));
        break;
      case "unsubscribe":
        this.listeners.get(event.id)?.();
        this.listeners.delete(event.id);
        break;
      default:
        this.waiting?.(event);
    }
  }

  private waitFor(type: "ready" | "bound" | "paused", message?: ToHost): Promise<number> {
    return new Promise((resolve, reject) => {
      if (this.waiting || !this.alive) return reject(new Error("Host 当前不能切换。"));
      const timeout = setTimeout(() => this.waiting?.(new Error("等待工作台 Host 超时。")), 10000);
      this.waiting = (event) => {
        this.waiting = undefined;
        clearTimeout(timeout);
        if (event instanceof Error) return reject(event);
        if (event.type === "busy") return reject(new HostError("conflict", "工作台正在处理写请求，未重启。"));
        if (event.type === "failed") return reject(event.occupied && message?.type === "bind"
          ? new HostPortInUseError(message.binding.port!, new Error(event.message)) : new Error(event.message));
        if (event.type !== type || (event.type === "ready" && event.version !== HOST_BRIDGE_VERSION)) return reject(new Error("Host 与执行服务的协议不兼容。"));
        resolve(event.type === "bound" ? event.port : 0);
      };
      if (message) this.send(message);
    });
  }

  async bind(binding: Binding) {
    await this.ready;
    return this.waitFor("bound", { type: "bind", binding });
  }

  async pause() {
    await this.waitFor("paused", { type: "pause" });
    this.clearSubscriptions();
  }

  async close() {
    this.retiring = true;
    this.clearSubscriptions();
    // Only the disposable HTTP child is ended here. It owns no tools, database or agents.
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
    await this.exited;
  }
}
