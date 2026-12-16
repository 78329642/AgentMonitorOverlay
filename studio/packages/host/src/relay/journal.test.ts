import { describe, expect, it, vi } from "vitest";
import { RelayJournal } from "./journal.js";
import { decode, encode, matches, proof, type FromDaemon, type Output } from "./wire.js";
import { CodexRpcClient } from "../runtime/codex/rpc-client.js";

const output = (delta: string): Output => ({ type: "rpc", profile: "p", generation: 1, rpc: { method: "item/agentMessage/delta", params: { delta } } });
const event = (seq: number, delta: string) => ({ seq, event: output(delta) });

describe("native session relay", () => {
  it("retains the unacknowledged suffix across two cuts, then delivers live in order", () => {
    const journal = new RelayJournal(vi.fn());
    const capture = () => {
      const messages: FromDaemon[] = [];
      journal.attach(bytes => messages.push(decode<FromDaemon>(bytes)));
      return messages;
    };
    const old = capture();
    journal.append(output("旧"));
    journal.acknowledge(1);
    journal.append(output("未确认"));
    journal.detach();
    journal.append(output("断开期间"));
    expect(old).toEqual([event(1, "旧"), event(2, "未确认")]);
    const next = capture();
    expect(() => capture()).toThrow();
    journal.append(output("新"));
    expect(next).toEqual([event(2, "未确认"), event(3, "断开期间"), event(4, "新")]);
    journal.acknowledge(4);
    journal.detach();
    expect(capture()).toEqual([]);
    for (const seq of [3, 5, NaN, 4.5]) expect(() => journal.acknowledge(seq)).toThrow();
    expect(journal.through).toBe(4);
  });

  it("applies backpressure without truncating and resumes only after acknowledgement", () => {
    const flow = vi.fn();
    const bytes = encode(event(1, "a")).length;
    const journal = new RelayJournal(flow, bytes * 2);
    journal.append(output("a"));
    journal.append(output("b"));
    expect(flow.mock.calls).toEqual([[true]]);
    const received: FromDaemon[] = [];
    journal.attach(b => received.push(decode<FromDaemon>(b)));
    journal.acknowledge(1);
    expect(journal.backpressured).toBe(true);
    journal.acknowledge(2);
    expect(flow.mock.calls).toEqual([[true], [false]]);
    expect(received).toEqual([event(1, "a"), event(2, "b")]);
  });

  it("does not accept a reflected handshake, a different instance or the MCP key", () => {
    const client = proof("desktop", "a", "client", "nonce");
    expect(matches(client, proof("desktop", "a", "client", "nonce"))).toBe(true);
    for (const bad of [proof("desktop", "a", "server", "nonce"), proof("desktop", "b", "client", "nonce"), proof("mcp", "a", "client", "nonce"), ""]) {
      expect(matches(client, bad)).toBe(false);
    }
  });

  it("does not initialize twice or retain thread history and rejects a write on disconnect", async () => {
    const send = vi.fn();
    const client = CodexRpcClient.relayed(send);
    const result = client.request("thread/resume", { threadId: "t" });
    expect(client.pendingRequests).toBe(1);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: "thread/resume" }));
    client.receiveRelay({ id: 1, result: { thread: { id: "t", turns: ["large"] }, model: "test" } });
    await result;
    expect(client.relaySettings.get("t")).toMatchObject({ model: "test" });
    expect(client.relaySettings.get("t")).not.toHaveProperty("thread");
    const write = client.request("thread/name/set", { threadId: "t", name: "once" });
    client.close();
    await expect(write).rejects.toThrow("closed");
    expect(send).toHaveBeenCalledTimes(2);
    expect(client.pendingRequests).toBe(0);
  });
});
