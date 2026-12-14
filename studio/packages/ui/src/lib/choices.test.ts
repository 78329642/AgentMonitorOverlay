import { afterEach, expect, it, vi } from "vitest";
import type { HostLink } from "../host/client.js";
import { loadChoices, reloadProfileChoices } from "./choices.js";

const call = vi.hoisted(() => vi.fn());
vi.mock("../host/client.js", () => ({ call }));
const link = {} as HostLink;
const pending = { effortsPending: true, models: [{ id: "gpt-6.3-astra", efforts: ["none"] }] };
const ready = { models: [{ id: "gpt-6.3-astra", efforts: ["low", "high"] }] };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("refreshes open pickers after a slow GPT catalog without persisting provisional efforts", async () => {
  vi.useFakeTimers();
  const dispatchEvent = vi.fn(), setItem = vi.fn();
  vi.stubGlobal("window", { dispatchEvent });
  vi.stubGlobal("localStorage", { setItem });
  call.mockResolvedValueOnce(pending).mockResolvedValueOnce(ready);
  expect(await loadChoices(link, "relay")).toEqual(pending);
  expect(setItem).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(dispatchEvent).toHaveBeenCalledOnce();
  expect(await loadChoices(link, "relay")).toEqual(ready);
  expect(setItem).toHaveBeenCalledWith("amo.choices.relay", JSON.stringify(ready));
  expect(call).toHaveBeenCalledTimes(2);
});

it("ignores a late retry after a channel refresh", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  let finish!: () => void;
  const late = new Promise(resolve => { finish = () => resolve({ models: [] }); });
  call.mockResolvedValueOnce(pending).mockReturnValueOnce(late).mockResolvedValueOnce(ready);
  await loadChoices(link, "changed");
  await vi.advanceTimersByTimeAsync(1000);
  reloadProfileChoices("changed");
  await loadChoices(link, "changed");
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadChoices(link, "changed")).toEqual(ready);
});
