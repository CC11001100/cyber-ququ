// 腹侧可读性检查（T9 的可回归断言）：vent 视角下腹部不能再是一块黑。
//
// 拦的是这类静默失效：场景里所有灯都在蛐蛐上方（key/fill/rim 的 Y 分量全为正、
// spot 在头顶、hemi 的地面色近黑），腹面法线朝下，收不到任何一盏的直射。
// 于是 vent 截图里腹侧是纯 0 的黑块，9 条 abd_ring 棱线（0.085mm 细管）
// 在纯黑上完全读不出来 —— 几何断言（check-abdomen）全绿、材质表全对，
// 但玩家从下往上看只见一个黑碗。T9 的解法：
//   a) 给棱线单独的 ridge 材质规则（亮环 shade 1.35 + 亮边自发光），
//      让它比腹面亮一档，不再和被打亮的腹面趋同；
//   b) 在 rig 自身挂一盏罐底反光（PointLight，脚底平面下方），跟蛐蛐走；
//   c) tiger 体色从线性亮度 0.034 提到 0.098，三款明度档差收敛。
//
// 怎么量（三项独立断言，全部走游戏真实材质 realmat=1）：
//
//   1) 腹面非黑占比。A=全模、B=隐藏 body+abd_ring（含描边壳）的差分像素
//      =「可见躯干」；统计其中亮度 ≥32 的比例，要求 ≥ 基线 + 15pp。
//      基线写死在 BASELINE_PCT 里（HEAD 版本实测），改灯/改色后必须能拉开。
//
//   2) 棱线 vs 邻接腹面对比。A=全模、B=隐藏棱线的差分像素 =「可见棱线」；
//      棱线外扩 10px 的环里、B 图中可见的像素 =「邻接腹面」。
//      判据：棱线 p50 ≥ 邻接腹面 p50 × 1.20。基线实测 0.34/0.18/0.15
//      （棱线比腹面**更暗** —— 原来的 shade 0.55 就是这个效果），
//      门限只取 1.20 是因为细管在抗锯齿边缘拉低均值。
//
//   3) 棱线自身的绝对亮度下限。光有对比不够 —— 若整张图都被压黑，
//      对比度可能虚高。要求棱线 p50 ≥ 60。
//
//   4) 不能靠"把整只虫提亮"来达标：腿（femur/tibia/tarsus）p50 必须 ≤ 45，
//      否则就是"从地里发光"，腹面可读性的代价是脚下多了一圈光。
//
// 为什么不用"数连通域 = 9 条"这种断言：棱线是真实几何、一直都在，
// 腿会把中段的棱线盖住，两侧也各有被翅/边缘切断的部分。基线和新版
// 的列投影峰数都是 26~31 个（腿边缘碎块混进来），这个数不区分"看得见"和
// "看不见"。真正的差异在**棱线像素的亮度**和**与腹面的对比**，所以量这两个。
//
// 用法：node scripts/check-abdomen-visibility.mjs（自己起随机端口临时服务，跑完关）
// 调试：CHECK_BASE=http://127.0.0.1:8787 node scripts/check-abdomen-visibility.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';
import { readPng, lumAt, quantile } from './lib/png.mjs';

const VARIANTS = ['tiger', 'assassin', 'ironfrost'];
const VIEW = { view: 'vent', zoom: '1.05', realmat: '1', target: 'abdomen' };
// 洋红背景：腹面暗部亮度与原背景 '#15110d'（亮度 18）撞在一起，分不开；
// 洋红与任何几何亮度都不重叠，用来取纯剪影掩码。只影响截图，不影响游戏。
const BG = 'ff00ff';
// HEAD 版本（T8 后、T9 前）实测的「腹面 ≥32 占比」。验收门槛 = 这里 +15pp。
// 数值重测方法：git stash 掉 public/js/cricket.js 与 src/fighters.mjs，跑本脚本
// 的 --baseline 模式（见文件末尾）。写死在这里是为了回归时能判断"有没有退回去"，
// 只写绝对阈值（如 ≥50%）会让基线不同的品种失去意义。
const BASELINE_PCT = { tiger: 28.5, assassin: 35.3, ironfrost: 23.0 };
const MIN_LIFT_PP = 15;
const MIN_RING_CONTRAST = 1.2;   // 棱线 p50 / 邻接腹面 p50
const MIN_RING_P50 = 60;         // 棱线 p50 绝对下限
const MAX_LEG_P50 = 45;          // 腿不得跟着"从地里发光"
const RING_R = 10;               // 棱线外扩找"邻接腹面"的半径（px）
// 隐藏组：`hide` 是子串正则，abd_ring_ 会顺带匹配 outline_abd_ring_，
// 必须显式列出描边壳，否则差分把描边也算成棱线、亮度口径偏亮。
const HIDE_BODY = 'body,outline_body,abd_ring_.*,outline_abd_ring_.*';
const HIDE_RING = 'abd_ring_.*,outline_abd_ring_.*';
const ONLY_LEGS = '(coxa|femur|knee|tibia|ankle|tarsus|spur|tspur|claw)_.*,outline_(coxa|femur|knee|tibia|ankle|tarsus|spur)_.*';
const OUT_DIR = path.join(os.tmpdir(), 'ququ-abdomen');

const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const BASE = process.env.CHECK_BASE || (await app.listen()).url;

fs.mkdirSync(OUT_DIR, { recursive: true });

const BASELINE_MODE = process.argv.includes('--baseline');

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

// bust 必须每次不同：ES 模块在同一浏览器进程里会被缓存，加载时**一次性**取
// MATERIAL_RULES。不加 bust 的话，调参后重开页面还是旧材质，扫一轮参数
// 得到一模一样的像素（T9 实测踩过）。检视页读 bust 并拼进 import 路径。
let shootSeq = 0;
async function shoot(variant, extra = {}) {
  const q = new URLSearchParams({
    model: `/assets/models/cricket_${variant}.glb`,
    variant,
    bg: BG,
    bust: String(Date.now()) + '-' + ++shootSeq,
    ...VIEW,
    ...extra,
  });
  await page.goto(`${BASE}/__insp?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 25000 });
  const file = path.join(OUT_DIR, `${variant}-${shootSeq}.png`);
  await page.screenshot({ path: file });
  return readPng(fs.readFileSync(file));
}

/** 与背景洋红差 > 60 判"有物体"（可读剪影掩码，不依赖亮度） */
function isObj(img, i) {
  const o = i * 4;
  return Math.abs(img.data[o] - 0xff) + Math.abs(img.data[o + 1]) + Math.abs(img.data[o + 2] - 0xff) > 60;
}

function stats(img, mask) {
  const vals = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) vals.push(lumAt(img, i));
  vals.sort((x, y) => x - y);
  return {
    n: vals.length,
    p50: quantile(vals, 0.5),
    p90: quantile(vals, 0.9),
    ge32: vals.length ? vals.filter((v) => v >= 32).length / vals.length * 100 : 0,
    ge250: vals.length ? vals.filter((v) => v >= 250).length / vals.length * 100 : 0,
  };
}

/** A/B 差分掩码：亮度差 > 4 即"被隐藏组覆盖的地方" */
function diffMask(a, b, W, H) {
  const m = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (Math.abs(lumAt(a, i) - lumAt(b, i)) > 4) m[i] = 1;
  return m;
}

console.log(BASELINE_MODE
  ? '腹侧可读性基线（当前工作区代码，用于重算 BASELINE_PCT）'
  : '腹侧可读性（vent 视角：腹面非黑占比 / 棱线对比 / 腿不发光）');

for (const v of VARIANTS) {
  const A = await shoot(v);                              // 全模
  const Bod = await shoot(v, { hide: HIDE_BODY });        // 去躯干+棱线 → 差分 = 可见躯干
  const R = await shoot(v, { hide: HIDE_RING });          // 去棱线 → 差分 = 可见棱线
  const Leg = await shoot(v, { only: ONLY_LEGS });        // 只看腿
  if (A.w !== Bod.w || A.h !== Bod.h || A.w !== R.w || A.h !== R.h) {
    bad(`${v}：截图尺寸不一致`);
    continue;
  }
  const W = A.w;
  const H = A.h;

  // ---- 1) 腹面非黑占比 ----
  const trunk = diffMask(A, Bod, W, H);
  const t = stats(A, trunk);
  if (t.n < 3000) {
    bad(`${v}：可见躯干只有 ${t.n} 像素（<3000），差分掩码失效`);
    continue;
  }
  const base = BASELINE_PCT[v];
  const need = base + MIN_LIFT_PP;
  if (BASELINE_MODE) {
    console.log(`  · ${v}：基线 ≥32 = ${t.ge32.toFixed(1)}%（p50=${t.p50.toFixed(0)} p90=${t.p90.toFixed(0)}）`);
    continue;
  }
  ok(`${v}：可见躯干 ${t.n}px，≥32 占 ${t.ge32.toFixed(1)}%（p50=${t.p50.toFixed(0)} p90=${t.p90.toFixed(0)}，≥250 ${t.ge250.toFixed(2)}%）`);
  if (t.ge32 < need) bad(`${v}：腹面 ≥32 只有 ${t.ge32.toFixed(1)}%，要求 ≥ ${need.toFixed(1)}%（基线 ${base} + ${MIN_LIFT_PP}pp）`);
  else ok(`${v}：腹面 ≥32 比基线高 ${(t.ge32 - base).toFixed(1)}pp（要求 ≥${MIN_LIFT_PP}pp）`);
  if (t.ge250 > 1) bad(`${v}：腹面过曝（≥250 ${t.ge250.toFixed(2)}% > 1%），补光过头`);

  // ---- 2) 棱线 vs 邻接腹面对比 ----
  const ring = diffMask(A, R, W, H);
  const ringN = Array.from(ring).reduce((s, x) => s + x, 0);
  if (ringN < 800) {
    bad(`${v}：可见棱线只有 ${ringN} 像素（<800），棱线可能整条埋在腹面里`);
    continue;
  }
  // 邻接腹面 = 棱线外扩 RING_R 的环里、R 图中可见（非背景）的像素
  const near = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!ring[y * W + x]) continue;
      for (let dy = -RING_R; dy <= RING_R; dy++) {
        for (let dx = -RING_R; dx <= RING_R; dx++) {
          if (dx * dx + dy * dy > RING_R * RING_R) continue;
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || xx < 0 || yy >= H || xx >= W) continue;
          const k = yy * W + xx;
          if (!ring[k] && isObj(R, k)) near[k] = 1;
        }
      }
    }
  }
  const rs = stats(A, ring);
  const ns = stats(R, near);
  if (ns.n < 500) {
    bad(`${v}：邻接腹面只有 ${ns.n} 像素（<500），对比基准不可靠`);
    continue;
  }
  const contrast = rs.p50 / Math.max(1, ns.p50);
  ok(`${v}：棱线 ${rs.n}px p50=${rs.p50.toFixed(0)} p90=${rs.p90.toFixed(0)} / 邻接腹面 ${ns.n}px p50=${ns.p50.toFixed(0)} / 对比 ${contrast.toFixed(2)}`);
  if (contrast < MIN_RING_CONTRAST) bad(`${v}：棱线对比只有 ${contrast.toFixed(2)}（要求 ≥${MIN_RING_CONTRAST}），棱线读不出`);
  else ok(`${v}：棱线对比 ${contrast.toFixed(2)} ≥ ${MIN_RING_CONTRAST}`);
  if (rs.p50 < MIN_RING_P50) bad(`${v}：棱线 p50 只有 ${rs.p50.toFixed(0)}（要求 ≥${MIN_RING_P50}）`);

  // ---- 3) 腿不得"从地里发光" ----
  const legMask = new Uint8Array(W * H);
  let legN = 0;
  for (let i = 0; i < W * H; i++) if (isObj(Leg, i)) { legMask[i] = 1; legN++; }
  if (legN < 300) {
    bad(`${v}：only-legs 截图只有 ${legN} 像素，腿掩码失效`);
    continue;
  }
  const ls = stats(A, legMask);
  if (ls.p50 > MAX_LEG_P50) bad(`${v}：腿 p50=${ls.p50.toFixed(0)} > ${MAX_LEG_P50}，补光把脚底也照亮了（"从地里发光"）`);
  else ok(`${v}：腿 p50=${ls.p50.toFixed(0)} ≤ ${MAX_LEG_P50}（补光只落在腹侧）`);
}

if (!BASELINE_MODE) {
  if (pageErrors.length) bad(`页面 JS 错误：${pageErrors.slice(0, 2).join(' | ')}`);
  else ok('页面无 JS 错误');
  if (external.length) bad(`出现外部资源请求：${external.slice(0, 3).join(' | ')}`);
  else ok('无外部资源请求');
}

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
if (BASELINE_MODE) {
  console.log(`\n基线重算完成（截图在 ${OUT_DIR}）。把上面 · 行的 ≥32 数值同步回 BASELINE_PCT。`);
  process.exit(0);
}
console.log(fail === 0 ? `\n腹侧可读性检查通过（截图在 ${OUT_DIR}）。` : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
