import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { discover } from "./discovery.js";

const fake=vi.hoisted(()=>({socket:vi.fn()}));
vi.mock("node:dgram",()=>({createSocket:fake.socket}));
vi.mock("node:os",async importOriginal=>({...await importOriginal<typeof import("node:os")>(),
  networkInterfaces:()=>({wifi:[{address:"192.168.1.10",netmask:"255.255.255.0"}]})}));

it("answers a discovery nonce only on the selected LAN, limits replies and stops with the listener",()=>{
  const socket=Object.assign(new EventEmitter(),{
    send:vi.fn(),close:vi.fn(),addMembership:vi.fn(),
    bind:vi.fn((_port:number,_address:string,ready:()=>void)=>ready()),
  });
  fake.socket.mockReturnValue(socket);
  const pin="f".repeat(64),nonce="1".repeat(32);
  const stop=discover("192.168.1.10",pin);
  expect(socket.addMembership).toHaveBeenCalledWith("239.255.47.86","192.168.1.10");
  const receive=(address:string,code=nonce)=>socket.emit("message",Buffer.from("AMO-DISCOVER-050 "+code),{address,port:54812});
  receive("192.168.2.10");
  receive("192.168.1.11","z".repeat(32));
  expect(socket.send).not.toHaveBeenCalled();
  for(let i=0;i<18;i++)receive("192.168.1.11");
  expect(socket.send).toHaveBeenCalledTimes(16);
  expect(socket.send).toHaveBeenCalledWith("AMO-DIRECT-050 "+nonce+" "+pin,54812,"192.168.1.11");
  stop();stop();
  expect(socket.close).toHaveBeenCalledTimes(1);
});
