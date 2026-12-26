// 复眼可读性检查（T8 的可回归断言）：脸在前，眼要"睁开"。
//
// 拦的是这类静默失效：eye 族基色是 #0a0806（近黑），场景又没有 envMap，
// 于是复眼在 ACES 曝光 0.66 下渲染成一块纯黑洞 —— 几何断言全绿、材质表全对、
// 截图回归也"没变"，但玩家看到的是一颗没有眼睛的头。T8 的解法是给复眼加
// 一层角膜壳（cornea_l/cornea_r，走 palette.highlight、roughness 0.08），
// 让方向光在壳面留一个锐利高光。本脚本就是验证"这个高光真的比周围头壳亮 20% 以上"。
//
// 怎么量（关键：不能拿整张脸的亮度去比，头壳自己也有大高光）：
//   1. A 图：face 特写（zoom 0.30、target=head）走游戏真实材质；
//   2. B 图：同机位、同材质，但隐藏 cornea/eye/eye_rim/ocellus 这一簇；
//   3. 眼区 = A 与 B 亮度差 > 4 的像素（即"被眼部几何覆盖的地方"），
//      不看坐标、不放基准点 —— 几何一改（比如角膜位置挪了）自动跟着走；
//   4. 周围头壳 = 眼区外扩 14px 的环里、B 图中可见的像素（亮度 > 8，排除背景）；
//   5. 判据：眼区 p99 ≥ 周围头壳 p99 × 1.20（验收标准里写的就是 20%）。
//
// 为什么用 p99 而不是均值：高光只占眼部几个像素（角膜壳上的一小块镜面反射），
// 均值会被眼珠的暗部拉平；p99 抓的正是"最亮那一档有没有跳出来"。
//
// 反方向也要守：亮必须来自角膜，不是靠把整颗眼珠提亮。所以额外渲染一张
// C 图（只隐藏 cornea、保留 eye/eye_rim/ocellus），要求 C 的 p99 / A 的 p99
// ≤ 0.90 —— 即关掉角膜后亮度明显掉下去，"高光来自角膜"才算有证据。
//
// 用法：node scripts/check-eye.mjs（自己起 127.0.0.1 随机端口临时服务，跑完关掉）
// 调试：CHECK_BASE=http://127.0.0.1:8787 node scripts/check-eye.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';
import { readPng, lumAt, quantile } from './lib/png.mjs';

const VARIANTS = ['tiger', 'assassin', 'ironfrost'];
const VIEW = { view: 'face', zoom: '0.30', realmat: '1', target: 'head' };
// 只显示眼部几何的那一簇（hide 是正则，逗号分隔）
const HIDE_EYE_CLUSTER = 'cornea_.*,eye_.*,eye_rim_.*,ocellus_.*';
const HIDE_CORNEA_ONLY = 'cornea_.*';
// 眼区外扩多少像素找"周围头壳"。14px ≈ 角膜直径的 1/3，够贴够稳：
// 再小会落进眼区自身的抗锯齿过渡，再大会够到翅膀/虫身的高光。
const RING_R = 14;
const MIN_LIFT = 1.2;   // p99 至少比周围头壳亮 20%
const DIMINISH = 0.9;   // 关掉角膜后 p99 至少掉 10%
const OUT_DIR = path.join(os.tmpdir(), 'ququ-eye');

const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const BASE = process.env.CHECK_BASE || (await app.listen()).url;

fs.mkdirSync(OUT_DIR, { recursive: true });

let fail = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.log(`  ✗ ${m}`);
  fail++;
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
const pageErrors = [];
const external = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('request', (r) => {
  const u = r.url();
  if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
});

async function shoot(tag, variant, extra = {}) {
  const q = new URLSearchParams({ model: `/assets/models/cricket_${variant}.glb`, ...VIEW, ...extra });
  await page.goto(`${BASE}/__insp?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 25000 });
  const file = path.join(OUT_DIR, `${variant}-${tag}.png`);
  await page.screenshot({ path: file });
  return readPng(fs.readFileSync(file));
}

/** 眼区掩码 + 外扩环掩码。返回 {mask, ring, W, H}。 */
function buildMasks(a, b) {
  const W = a.w;
  const H = a.h;
  const mask = new Uint8Array(W * H);
  const visible = new Uint8Array(W * H); // B 图里可见的头壳（排除背景）
  for (let i = 0; i < W * H; i++) {
    if (Math.abs(lumAt(a, i) - lumAt(b, i)) > 4) mask[i] = 1;
    if (lumAt(b, i) > 8) visible[i] = 1;
  }
  const ring = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!mask[y * W + x]) continue;
      for (let dy = -RING_R; dy <= RING_R; dy++) {
        for (let dx = -RING_R; dx <= RING_R; dx++) {
          if (dx * dx + dy * dy > RING_R * RING_R) continue;
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || xx < 0 || yy >= H || xx >= W) continue;
          const k = yy * W + xx;
          if (!mask[k] && visible[k]) ring[k] = 1;
        }
      }
    }
  }
  return { mask, ring, W, H };
}

function stats(img, mask) {
  const vals = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) vals.push(lumAt(img, i));
  vals.sort((x, y) => x - y);
  return {
    n: vals.length,
    p50: quantile(vals, 0.5),
    p90: quantile(vals, 0.9),
    p99: quantile(vals, 0.99),
    max: vals.length ? vals[vals.length - 1] : NaN,
  };
}

console.log('复眼可读性（face 特写：眼区 p99 vs 周围头壳 p99）');
for (const v of VARIANTS) {
  const A = await shoot('A', v);                                        // 全脸
  const B = await shoot('B', v, { hide: HIDE_EYE_CLUSTER });            // 去掉眼部几何
  const C = await shoot('C', v, { hide: HIDE_CORNEA_ONLY });            // 只去掉角膜
  if (A.w !== B.w || A.h !== B.h || A.w !== C.w || A.h !== C.h) {
    bad(`${v}：三张截图尺寸不一致（A ${A.w}x${A.h} / B ${B.w}x${B.h} / C ${C.w}x${C.h}）`);
    continue;
  }
  const { mask, ring } = buildMasks(A, B);
  const eye = stats(A, mask);
  const head = stats(B, ring);
  const bare = stats(C, mask);
  if (eye.n < 200) {
    bad(`${v}：眼区只有 ${eye.n} 像素（<200），眼部几何可能整个被头壳埋掉了`);
    continue;
  }
  if (head.n < 200) {
    bad(`${v}：周围头壳只有 ${head.n} 像素，基准不可靠`);
    continue;
  }
  const lift = eye.p99 / Math.max(1, head.p99);
  const drop = bare.p99 / Math.max(1, eye.p99);
  ok(`${v}：眼区 ${eye.n}px（p50=${eye.p50.toFixed(0)} p99=${eye.p99.toFixed(0)} max=${eye.max.toFixed(0)}）/ 头壳 ${head.n}px p99=${head.p99.toFixed(0)}`);
  if (lift < MIN_LIFT) bad(`${v}：眼区 p99 只比周围头壳高 ${(lift * 100).toFixed(0)}%（要求 ≥${MIN_LIFT * 100}%）`);
  else ok(`${v}：眼区最亮一档比周围头壳高 ${(lift * 100 - 100).toFixed(0)}%（要求 ≥20%）`);
  if (drop > DIMINISH) bad(`${v}：关掉角膜后眼区 p99 仍有 ${(drop * 100).toFixed(0)}% —— 高光不是角膜贡献的，亮度来源不明`);
  else ok(`${v}：关掉角膜后眼区 p99 掉到 ${(drop * 100).toFixed(0)}% —— 高光确实来自角膜壳`);
}

// 角膜部件必须在游戏材质路径里被认到（不是 fallback 成 body）。
// material-check 只查"材质参数"，这里查"名字被规则覆盖"这一层：
// 若 ruleFor 漏了 cornea_ 前缀，角膜会静默退回 body 族（粗糙 0.56、无顶点色），
// 上面那张亮高光的图也就不会出现 —— 两条断言互相兜底。
const ruleCoverage = await page.evaluate(async () => {
  const m = await import('/js/cricket.js');
  const out = {};
  for (const v of ['tiger', 'assassin', 'ironfrost']) {
    const rc = m.ruleFor('cornea_l', v);
    const re = m.ruleFor('eye_l', v);
    out[v] = { cornea: { rough: rc.rough, metal: rc.metal, role: rc.role, isCornea: !!rc.isCornea }, eye: { rough: re.rough, metal: re.metal } };
  }
  return out;
});
for (const v of VARIANTS) {
  const c = ruleCoverage[v];
  const distinct = c.cornea.rough !== c.eye.rough || c.cornea.metal !== c.eye.metal;
  if (!c.cornea.isCornea || !distinct) bad(`${v}：cornea_l 没走到角膜规则（${JSON.stringify(c.cornea)}）`);
  else ok(`${v}：cornea_l → 角膜规则（rough ${c.cornea.rough} / metal ${c.cornea.metal}，与 eye 的 ${c.eye.rough}/${c.eye.metal} 不同）`);
}

if (pageErrors.length) bad(`页面 JS 错误：${pageErrors.slice(0, 2).join(' | ')}`);
else ok('页面无 JS 错误');
if (external.length) bad(`出现外部资源请求：${external.slice(0, 3).join(' | ')}`);
else ok('无外部资源请求');

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
console.log(fail === 0 ? `\n复眼可读性检查通过（截图在 ${OUT_DIR}）。` : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
