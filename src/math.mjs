// 共享数学工具：服务端仿真与前端渲染共用（纯函数，无副作用）

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInOutCubic = (t) => {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** 归一化角度到 [-PI, PI) */
export function wrapRad(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}
export function wrapDeg(a) {
  a = (a % 360 + 360) % 360;
  return a;
}
export function signedDegDiff(a, b) {
  return wrapDeg(a - b + 180) - 180;
}

/**
 * 本项目的朝向约定：
 *   headingDeg = 0   面向 +X
 *   heading 增大为俯视顺时针? 不：heading 增大时方向从 +X 转向 -Z（俯视逆时针）
 *   方向向量 = [cos(h), -sin(h)]  (x, z) 平面
 */
export function vecFromHeading(rad) {
  return [Math.cos(rad), -Math.sin(rad)];
}
export function headingFromVec(x, z) {
  return Math.atan2(-z, x);
}
export function headingDegFromVec(x, z) {
  return wrapDeg(headingFromVec(x, z) * RAD);
}
/** 从 heading 指向右侧的单位向量（俯视看为顺时针 90°） */
export function rightFromHeading(rad) {
  return [Math.sin(rad), Math.cos(rad)];
}

/** mulberry32：确定性伪随机，同一 seed 在服务端与测试中完全可复现 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dist2D(ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.hypot(dx, dz);
}

export function normalize2D(x, z) {
  const l = Math.hypot(x, z);
  if (l < 1e-9) return [0, 0];
  return [x / l, z / l];
}

export function round1(v) {
  return Math.round(v * 10) / 10;
}
export function round3(v) {
  return Math.round(v * 1000) / 1000;
}
export function round4(v) {
  return Math.round(v * 10000) / 10000;
}
