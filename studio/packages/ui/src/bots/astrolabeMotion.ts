// 原型的角速度为弧度/毫秒。整圈周期也供设置里的缩略图换算负延迟。
const turn = Math.PI * 2;
export const orbitPeriods = {
  eclipse: { inner: turn / 0.00018, outer: turn / 0.00010 },
  prism: { inner: turn / 0.00014, outer: turn / 0.00009 },
};
export const floatPeriod = turn / 0.0014;

export function phase(ms: number, period: number) {
  return (ms % period) / period * turn;
}
