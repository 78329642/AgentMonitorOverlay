import { encode, type Output } from "./wire.js";

// Provider -> Runtime only. A command, approval answer or tool write is never replayed.
// Stop reading the native sockets at high water, never truncate a streamed reply.
export class RelayJournal {
  private readonly frames = new Map<number, Buffer>();
  private bytes = 0;
  private paused = false;
  private sink?: (bytes: Buffer) => void;
  private next = 0;
  private cursor = 0;

  constructor(private readonly flow: (paused: boolean) => void, private readonly highWater = 8 * 1024 * 1024) {}
  get through() { return this.cursor; }
  get last() { return this.next; }
  get backpressured() { return this.paused; }

  append(event: Output) {
    const seq = this.next + 1;
    const bytes = encode({ seq, event });
    this.next = seq;
    this.frames.set(seq, bytes);
    this.bytes += bytes.length;
    if (!this.paused && this.bytes >= this.highWater) this.flow(this.paused = true);
    this.sink?.(bytes);
  }

  acknowledge(through: number) {
    if (!Number.isSafeInteger(through) || through < this.cursor || through > this.next) throw new Error("无效的会话接收位置。");
    while (this.cursor < through) {
      const seq = ++this.cursor;
      this.bytes -= this.frames.get(seq)!.length;
      this.frames.delete(seq);
    }
    if (this.paused && this.bytes < this.highWater / 2) this.flow(this.paused = false);
  }

  detach() { this.sink = undefined; }

  attach(send: (bytes: Buffer) => void) {
    if (this.sink) throw new Error("已有执行服务接收消息。");
    for (const bytes of this.frames.values()) send(bytes);
    this.sink = send;
  }
}
