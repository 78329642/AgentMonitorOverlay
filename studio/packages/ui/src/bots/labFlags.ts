import { useSyncExternalStore } from "react";
import { readStoredJson, writeStoredJson } from "../lib/stored.js";

export const labNames = [
  "对象定位", "资料分类", "拖文字喂给机器人", "聚光灯", "举手", "推荐搭档", "许愿池", "上下文估算",
  "记忆保险箱", "换模型交接", "平行探索", "对讲", "工作契约", "交通灯", "交付包", "电量", "钱包", "书架",
  "脚印", "放大镜", "施工帽", "盾牌", "冲突红线", "资料餐盘", "打包", "信鸽", "体检", "迷路提醒", "探索地图", "便利贴", "旁听状态", "机器人导览",
  "窗外取材", "网页链接", "贴图取景", "文件引用", "视频选帧",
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
export function setLab(numbers: number[], enabled: boolean) {
  const off = labNames.map((_, i) => i + 62).filter(n => numbers.includes(n) ? !enabled : !check(n));
  writeStoredJson(key, off);
  check = read();
  window.dispatchEvent(new Event(change));
  return numbers.every(n => check(n) === enabled);
}
