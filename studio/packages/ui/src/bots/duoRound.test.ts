import { expect, it } from "vitest";
import type { BotRequest } from "@amo-studio/protocol";
import { pending } from "./duoRound.js";

it("keeps in-flight collaboration requests distinguishable from completed replies", () => {
  const request = (status: BotRequest["status"]) => ({ status } as BotRequest);
  expect(["running", "queued", "waiting"].map(status => pending(request(status as BotRequest["status"])))).toEqual([true, true, true]);
  expect(pending(request("completed"))).toBe(false);
});
