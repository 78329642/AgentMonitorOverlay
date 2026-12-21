import { it, expect, vi, afterEach } from "vitest";
import { call } from "../host/client.js";
import { sendBotRequests } from "./useBotRecipients.js";
vi.mock("../host/client.js",()=>({call:vi.fn()}));
afterEach(()=>{vi.unstubAllGlobals();vi.resetAllMocks();});
it("keeps individual receipts after a partial send, retrying only unconfirmed recipients",async()=>{
  const storage=new Map<string,string>();
  vi.stubGlobal("localStorage",{setItem:(k:string,v:string)=>storage.set(k,v),getItem:(k:string)=>storage.get(k),removeItem:(k:string)=>storage.delete(k)});
  const post=vi.mocked(call);
  const recipients=[{botId:"a",destination:"home" as const},{botId:"b",destination:"home" as const}];
  post.mockResolvedValueOnce({id:"batch-0",botId:"a",status:"queued"} as never).mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce({id:"batch-1",botId:"b",status:"running"} as never);
  const send=()=>sendBotRequests({} as never,"batch",recipients,"test","source");
  await expect(send()).rejects.toThrow("1/2");
  await send();
  expect(post.mock.calls.map(c=>c[2])).toEqual([{id:"a"},{id:"b"},{id:"b"}]);
  expect(storage.size).toBe(0);
});
