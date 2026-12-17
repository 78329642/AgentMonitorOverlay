import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { windowHitTest } from "./review-hit.js";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("electron", () => ({
  screen: { dipToScreenPoint: ({ x, y }: { x: number; y: number }) => ({ x: 2 * x, y: 2 * y }) },
}));

function probe() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  spawn.mockReset().mockReturnValue(child);
  const test = windowHitTest();
  return { child, test };
}
afterEach(() => { vi.useRealTimers(); });

it("reuses a hidden probe for hover and release, passing physical coordinates and keeping responses in order", async () => {
  vi.useFakeTimers();
  const { child, test } = probe();
  const hover = test.read({ x: -540, y: 74 });
  const drop = test.read({ x: -455, y: 200 });
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn.mock.calls[0]![2]).toMatchObject({ windowsHide: true });
  expect(child.stdin.read().toString()).toBe("-1080,148\r\n-910,400\r\n");
  child.stdout.write("123\r\n4294967290\r\n");
  await expect(hover).resolves.toBe(123);
  await expect(drop).resolves.toBe(4294967290);
  vi.advanceTimersByTime(10001);
  expect(child.kill).toHaveBeenCalledOnce();
  test.close();
});

it("settles pending hits and backs off rather than spawning per frame after a timeout", async () => {
  vi.useFakeTimers();
  const { child, test } = probe();
  const point = { x: 42, y: 20 };
  const pending = test.read(point);
  vi.advanceTimersByTime(2300);
  await expect(pending).resolves.toBeUndefined();
  expect(child.kill).toHaveBeenCalledOnce();
  for (let i = 0; i < 20; i++) await expect(test.read(point)).resolves.toBeUndefined();
  expect(spawn).toHaveBeenCalledTimes(1);
  test.close();
});
