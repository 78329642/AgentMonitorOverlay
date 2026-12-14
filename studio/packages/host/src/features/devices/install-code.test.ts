import {createHash} from "node:crypto";
import {expect,it,vi} from "vitest";
import {startOffer} from "./install-code.js";

it("shares only the opted-in APK and page until expiry and never exposes Host routes",async()=>{
  const apk=Buffer.from("signed package fixture");
  const sha=createHash("sha256").update(apk).digest("hex");
  const offer=await startOffer("127.0.0.1",apk,"0.2.0",sha);
  try {
    const {link,expires}=offer.state()!;
    expect((await (await fetch(link)).text())).toContain(sha);
    expect((await fetch(new URL("/api/state",link))).status).toBe(404);
    expect((await fetch(new URL("/api/devices",link),{method:"POST"})).status).toBe(404);
    expect((await fetch(new URL("/Studio-Remote-0.2.0.apk",link))).status).toBe(404);
    const url=link+"Studio-Remote-0.2.0.apk";
    const head=await fetch(url,{method:"HEAD"});
    expect(head.headers.get("content-length")).toBe(String(apk.length));
    expect(offer.state()?.downloads).toBe(0);
    const got=await fetch(url);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(apk);
    expect(offer.state()?.downloads).toBe(1);
    const clock=vi.spyOn(Date,"now").mockReturnValue(expires+1);
    try {expect(offer.state()).toBeUndefined();} finally {clock.mockRestore();}
    await expect(fetch(url)).rejects.toThrow();
  } finally {offer.close();}
});
