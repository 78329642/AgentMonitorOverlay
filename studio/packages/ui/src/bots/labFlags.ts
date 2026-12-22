import { useSyncExternalStore } from "react";
import { readStoredJson, writeStoredJson } from "../lib/stored.js";

// 编号写入了旧版的本机设置。只列出仍可用的操作，不重排也不复用停用的编号。
export const materialOptions = [
  [62, "对象定位"], [63, "资料分类"], [64, "拖文字喂给机器人"], [69, "上下文估算"], [70, "存入记忆"],
  [74, "工作契约"], [76, "交付包"], [85, "资料餐盘"],
  [94, "窗外取材"], [95, "网页链接"], [96, "贴图取景"], [97, "文件引用"], [98, "视频选帧"],
] as const;
const key = "amo.bots.lab.hidden.v1";
const change = "amo:lab-settings";
function read() {
  const values = readStoredJson(key);
  const hidden = new Set<number>(Array.isArray(values) ? values.filter(n => Number.isInteger(n)) : []);
  return (n: number) => !hidden.has(n);
}
let check = read();
export function labEnabled(n: number) { return check(n); }
function listen(fn: () => void) {
  const sync = (e: StorageEvent) => { if (!e.key || e.key === key) { check = read(); fn(); } };
  window.addEventListener(change, fn);
  window.addEventListener("storage", sync);
  return () => { window.removeEventListener(change, fn); window.removeEventListener("storage", sync); };
}
export function useLab() { return useSyncExternalStore(listen, () => check); }
export function setLab(number: number, enabled: boolean) {
  const values = readStoredJson(key);
  const off = new Set<number>(Array.isArray(values) ? values.filter(n => Number.isInteger(n)) : []);
  if (enabled) off.delete(number); else off.add(number);
  writeStoredJson(key, [...off]);
  check = read();
  window.dispatchEvent(new Event(change));
  return check(number) === enabled;
}
