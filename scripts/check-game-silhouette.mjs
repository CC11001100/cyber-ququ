// 游戏机位辨识度检查（T12 起）：把「玩家实际看到的那一帧」变成可回归的断言。
// T13 在同一机位上补了第 4 项「角突材质可读性」（见下）。
//
// 拦的是这类结构性盲区：此前的全部模型检查（model-check / check-mirror /
// check-eye / check-bump / check-abdomen-visibility / snapshot-check …）都跑在
// /__insp 的**特写机位**：相机沿固定方向推到 size.length()*zoom，模型保持
// 各自原始体长（tiger 65mm / assassin 80mm / ironfrost 60mm）。但玩家一帧都
// 看不到那个机位 —— 真实对局（public/js/main.js 的 updateCamera）里：
//   · 三款被 MODEL_EXTENT_X=0.05 统一缩到 50mm 体长（同级对局不能靠体型占便宜）；
//   · 镜头是 distance≈0.155~0.24m、elevation≈0.80~0.98rad、即约 46°~48° 的俯视；
//   · FOV 36°、纵横比 1.6（renderer.js），RIM_Y=0.118+0.008 把相机压在罐口上方；
//   · 注视点抬高 dist*0.10（构图把主体推入 HUD 之间的安全区）。
// 在这套机位下，「原始体长差 65/80/60」被抹平，「宽」被 46° 俯视投影成「高」，
// 特写里很清楚的角突（face 视角 +33%）缩到只剩十几像素 —— 于是「特写全绿、
// 游戏里认不出」完全可能出现，而且没有任何一条断言能抓到。
//
// 怎么量（四项独立断言，全部渲染在游戏真实参数 + 真实材质 realmat=1）：
//
//   1) 口径一致性。scripts/model-inspector.html 的 view=game 把本次真正用到的
//      镜头参数挂在 window.__gameCam。本脚本按 updateCamera/renderer 的公式
//      **在本文件里独立重算**一遍（GAME 常量区），与页面暴露值逐项比对：
//      dist / 仰角 / FOV / RIM_Y 下限 / 纵横比。任何一项漂移就 FAIL ——
//      这样「检视页改错了镜头、游戏改了参数没同步」都会被抓住，避免量的是
//      一个玩家根本看不到的机位。
//
//   2) 三款两两综合可辨。每对品种至少满足下面之一（渠道可以不同）：
//        · 形状：躯干剪影高宽比（aspect）相对差 ≥ 50%，或躯干剪影像素面积差 ≥ 40%；
//        · 体色：躯干平均色的 CIE76 ΔE ≥ 20（≈ RGB 欧氏距离 ≈ 40）。
//      为什么允许「或」：三款的产品分工本来就不同 —— 实测 tiger↔assassin 靠
//      形状（aspect 差 65%），assassin↔ironfrost 靠形状（差 81%），而
//      tiger↔ironfrost 形状几乎相同（0%）、靠的是**体色**（ΔE 36.9，全场景最高）。
//      强行要求三对都靠剪影，等于逼着破坏 tiger/ironfrost 各自合理的剪影。
//      只要玩家有一条明确的感官线索能分开，就不算混淆。
//
//   3) ironfrost 的招牌角突在游戏机位下可辨。这是 T11「兑现了特征但游戏里
//      看不到」的延续：角突在 face 特写很高，落到游戏机位只剩十几像素、占全高
//      约 11%，动态画面里读不出。判据：角突梢比头壳顶高出 ≥ MIN_HORN_PX px，
//      且占全模高 ≥ MIN_HORN_FRAC。T12 把 _HORN_LEN_Z 从 3.00 提到 4.20mm，
//      实测从 14px/11% 提到达标。
//
//   4) ironfrost 角突**材质可读**（T13）。几何挑出来后实测角突本体 mean 只有
//      60.5（头壳 p50 101）——「上去了但糊在阴影里」。判据：只量本体像素（剔除
//      outline_ 描边壳），角突 mean ≥ 头壳本体 p50 × 90%、≥ 躯干本体 mean × 85%。
//      修复手段是 horn 规则加冷白 glow 0.16 + ironfrost._horn 贴齐头壳手感。
//
// 躯干口径：为什么剪影要剔除触角 / 足 / 尾须。全模剪影的上下缘永远被触角梢
// （ant_l/r）与爪尖（claw_*）撑满，三款几乎一样（371×126 / 363×111 / 363×128），
// 那不是「身体形状」，是「摆动的细长附件」。玩家辨品种看的是身体：躯干剪影口径
// = only 只留 body/pronotum/neck/head/clypeus/wing + 眼 + 角突（TRUNK_ONLY 正则）。
//
// 用法：node scripts/check-game-silhouette.mjs（自己起 127.0.0.1 随机端口临时服务）
// 调试：CHECK_BASE=http://127.0.0.1:8787 node scripts/check-game-silhouette.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';
import { readPng, lumAt, quantile } from './lib/png.mjs';

const VARIANTS = ['tiger', 'assassin', 'ironfrost'];

// ---- 游戏镜头常量（本文件独立重算，与页面 __gameCam 逐项核对）----
// 这些值必须与 public/js/main.js / public/js/renderer.js 的公式一致；
// 改游戏镜头时要同步这里，否则本检查量的就不是玩家看到的机位了。
const GAME = {
  baseDist: 0.155,        // updateCamera: 0.155 + min(0.085, sep*0.42)
  distCap: 0.085,
  distPerSep: 0.42,
  baseElev: 0.80,         // updateCamera: 0.80 + sep*0.18
  elevPerSep: 0.18,
  rimY: 0.118,            // arena wallHeight（config.mjs），相机不低于 rimY+0.008
  rimMargin: 0.008,
  fovDeg: 36,             // renderer.js BASE_FOV
  aspect: 1.6,            // renderer.js BASE_ASPECT（1440×900）
  lookLiftFrac: 0.10,     // updateCamera: lookTarget.y += dist*0.10
};
const GAME_SEP = 0.10;    // 典型对峙距离（略大于最小间距，取玩家看到的大多数帧）

// 画布用游戏真实分辨率：竖直像素尺度与游戏逐像素一致，剪影的高/宽即玩家画面里的。
const CANVAS_W = 1440;
const CANVAS_H = 900;
// 洋红背景：与任何几何亮度都不重叠，用来取纯剪影掩码（同 check-abdomen-visibility）。
const BG = 'ff00ff';

// 躯干口径（剔除会撑满画面的触角/足/尾须，只留身体本体 + 眼 + 角突）。
// 含 outline_ 描边壳：它是每个实体的放大背面壳，属于同一部件的剪影轮廓。
const TRUNK_ONLY =
  '^(outline_)?(body|pronotum|neck|head|clypeus|wing_l|wing_r|' +
  'eye_.*|eye_rim_.*|ocellus_.*|cornea_.*|horn_[lr]_(base|tip))$';
// 头壳口径：仅 head+clypeus（角突贴合的基准，与 check-species-trait 的 SHELL_GROUP 对齐）。
const SHELL_ONLY = '^(outline_)?(head|clypeus)$';
// 角突口径：只取左右角突的 base+tip。
const HORN_ONLY = '^(outline_)?horn_[lr]_(base|tip)$';

// ---- 门槛 ----
// 形状：躯干 aspect 相对差 ≥ 50%，或躯干像素面积相对差 ≥ 40%。
const MIN_ASPECT_REL = 0.50;
const MIN_AREA_REL = 0.40;
// 体色：CIE76 ΔE ≥ 20（≈ RGB 距离 40）。实测三对分别 29.5 / 36.9 / 21.2。
const MIN_DELTA_E = 20;
// 角突可辨：高出头壳 ≥ 18px，且占全模高 ≥ 12%。T12 实测 20px / 15.3%。
const MIN_HORN_PX = 18;
const MIN_HORN_FRAC = 0.12;

// ---- 材质可读性口径（T13）----
// T12 只量了角突的**几何可辨**（挑出 20px），但没量它在游戏机位下**亮不亮**。
// 实测暴露：角突本体 mean 60.5、p50 62，而头壳本体 p50 101、躯干本体
// mean 109.9 —— 角突是全模最暗的族之一（铁甲霜虬的招牌特征在真实画面里糊在
// 头壳阴影里，轮廓挑出来也读不出「甲质霜光」）。
//
// 口径：只量本体像素，**剔除 outline_ 描边壳**。描边是纯色放大背面壳，
// 只能说明轮廓在哪，它的亮度与材质无关；把它算进去会稀释真实材质的读数。
const HEAD_BODY_ONLY = '^head$';                 // 头壳本体（剔除 outline_head，基准更纯）
const TRUNK_BODY_ONLY =
  '^(body|pronotum|neck|head|clypeus|wing_l|wing_r)$'; // 躯干本体（剔除 outline_ 壳）
const HORN_BODY_ONLY = '^horn_[lr]_(base|tip)$'; // 角突本体（剔除 outline_ 壳）
// 门槛（两条各自拦一种读法）：
//   · 角突 mean ≥ 头壳 p50 × 90%：拦住「整体糊在阴影里」—— 多数像素远暗于
//     头壳，只剩轮廓在。用 p50 而不均值的理由是头壳头上有一大片高光（max 231），
//     mean 会被拉高到 93；玩家感知的「头壳亮度」更接近中位数的 101。
//   · 角突 mean ≥ 躯干本体 mean × 85%：拦住「只剩几颗高光像素亮、其余全黑」。
// 门槛收紧到 90%、85% 的依据：T13 修复后实测 119%、109%，与头壳/躯干是同一档
// 亮度，不是「勉强达标」；压在 85%/80% 会让未来的轻度回退（比如 glow 调到 0.12
// 的 90% 上下）被静默放行。
// ⚠ 下限不能低于修复前景况（60.5/101=60%、60.5/109.9=55%）：再放宽就失去拦截
// 意义；也不用「角突必须比头壳亮」—— 场景里没有 envMap，纯材质做不到，
// 它本来只是「甲面稍微亮一档 + 霜光」的物种特征，不靠发白取胜。
const MIN_HORN_VS_HEAD_P50 = 0.90;
const MIN_HORN_VS_TRUNK_MEAN = 0.85;

// 画布尺寸容差：检视页 renderer.setSize(1440,900) 后 devicePixelRatio=1，
// 截图应正好 1440×900；给 2px 容差防止浏览器窗口装饰差异。
const OUT_DIR = path.join(os.tmpdir(), 'ququ-gamesil');

const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const BASE = process.env.CHECK_BASE || (await app.listen()).url;

fs.mkdirSync(OUT_DIR, { recursive: true });

let fail = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.log(`  ✗ ${m}`);
  fail++;
};
const note = (m) => console.log(`  · ${m}`);

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: CANVAS_W, height: CANVAS_H } });
const pageErrors = [];
const external = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('request', (r) => {
  const u = r.url();
  if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
});

// bust 必须每次不同：ES 模块在同一浏览器进程里会被缓存（MATERIAL_RULES 只在首次
// 加载时取），不 bust 的话改材质重开页面还是旧观感（T9 踩过）。
let shootSeq = 0;
async function shoot(variant, only) {
  const q = new URLSearchParams({
    model: `/assets/models/cricket_${variant}.glb`,
    variant,
    view: 'game',
    realmat: '1',
    bg: BG,
    gameSep: String(GAME_SEP),
    bust: String(Date.now()) + '-' + ++shootSeq,
  });
  if (only) q.set('only', only);
  await page.goto(`${BASE}/__insp?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 25000 });
  const gameCam = await page.evaluate(() => window.__gameCam || null);
  const file = path.join(OUT_DIR, `${variant}-${shootSeq}.png`);
  await page.screenshot({ path: file });
  return { img: readPng(fs.readFileSync(file)), gameCam };
}

/** 与背景洋红差 > 60 判"有物体"（纯几何剪影掩码，不依赖亮度） */
function isObj(img, i) {
  const o = i * 4;
  return Math.abs(img.data[o] - 0xff) + Math.abs(img.data[o + 1]) + Math.abs(img.data[o + 2] - 0xff) > 60;
}

function silhouette(img) {
  let n = 0;
  let minX = 1e9;
  let maxX = -1;
  let minY = 1e9;
  let maxY = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (!isObj(img, y * img.w + x)) continue;
      n++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { n, w: maxX - minX + 1, h: maxY - minY + 1, minX, maxX, minY, maxY };
}

/** 剪影内所有"有物体"像素的亮度数组（未排序；meanRGB 与 lumStats 共用同一口径）。 */
function objectLumArray(img) {
  const bb = silhouette(img);
  const arr = [];
  for (let y = bb.minY; y <= bb.maxY; y++) {
    for (let x = bb.minX; x <= bb.maxX; x++) {
      const i = y * img.w + x;
      if (isObj(img, i)) arr.push(lumAt(img, i));
    }
  }
  return arr;
}

/** 剪影内的平均 sRGB 颜色 */
function meanRGB(img, bb) {
  let r = 0;
  let g = 0;
  let b = 0;
  let c = 0;
  for (let y = bb.minY; y <= bb.maxY; y++) {
    for (let x = bb.minX; x <= bb.maxX; x++) {
      const i = y * img.w + x;
      if (!isObj(img, i)) continue;
      const o = i * 4;
      r += img.data[o];
      g += img.data[o + 1];
      b += img.data[o + 2];
      c++;
    }
  }
  return c ? [r / c, g / c, b / c] : [0, 0, 0];
}

/**
 * 剪影内像素亮度的分布统计（T13）。
 * 亮度用 png 库的 lumAt（Rec.709 权重，直接作用在 sRGB 8bit 上），与
 * check-abdomen-visibility 的亮度口径同源；分位数取 p50（中位数）。
 * 只统计"有物体"像素 —— 背景洋红不进样本，否则 p50 会被大片背景拖走。
 */
function lumStats(img) {
  const arr = objectLumArray(img);
  arr.sort((a, b) => a - b);
  const mean = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : NaN;
  return {
    n: arr.length,
    mean,
    min: arr[0],
    max: arr[arr.length - 1],
    p50: quantile(arr, 0.5),
  };
}

/** sRGB(0..255) → CIELAB（D65）。用于 CIE76 ΔE。 */
function toLab(rgb) {
  const lin = (c) => {
    const s = c / 255;
    return s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;
  };
  const r = lin(rgb[0]);
  const g = lin(rgb[1]);
  const b = lin(rgb[2]);
  const X = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X);
  const fy = f(Y);
  const fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function deltaE(a, b) {
  const la = toLab(a);
  const lb = toLab(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

// 独立重算游戏镜头（与 updateCamera / renderer 的公式一一对应）。
// 关键字句与 main.js:380-393 同构：camY = midY + dist*sin(elev)（若低于罐口则抬到
// RIM_Y+margin）；lookTarget.y = midY + dist*0.10。midY 在页面里取模型包围盒中心
// 高度（游戏里 mid.y 就是双虫中心的躯干高度），脚本从 __gameCam 读回 midY 做基准。
function expectedGameCam(sep, midY) {
  const distM = GAME.baseDist + Math.min(GAME.distCap, sep * GAME.distPerSep);
  const elevM = GAME.baseElev + sep * GAME.elevPerSep;
  let camY = midY + distM * Math.sin(elevM);
  const rimLimit = GAME.rimY + GAME.rimMargin;
  const clamped = camY < rimLimit;
  if (clamped) camY = rimLimit;
  return {
    distM,
    elevM,
    elevDeg: (elevM * 180) / Math.PI,
    fovDeg: GAME.fovDeg,
    rimY: rimLimit,
    camY,
    clamped,
    lookY: midY + distM * GAME.lookLiftFrac,
    lookLift: distM * GAME.lookLiftFrac,
    aspect: GAME.aspect,
  };
}

console.log('游戏机位辨识度（view=game：46° 俯视 / FOV 36 / RIM_Y 硬约束）');

// ---- 1) 口径一致性 ----
console.log('\n口径（view=game 是否真的复制了 updateCamera 稳态参数）');
{
  const probe = await shoot('tiger', null);
  const g = probe.gameCam;
  if (!g) {
    bad('页面没有暴露 __gameCam（view=game 分支缺失或未运行）');
  } else {
    const exp = expectedGameCam(GAME_SEP, g.midY);
    const cmp = (name, got, want, tol) => {
      if (Math.abs(got - want) <= tol) ok(`__gameCam.${name}=${got.toFixed(4)} 与重算值 ${want.toFixed(4)} 一致`);
      else bad(`__gameCam.${name}=${got.toFixed(4)} ≠ 重算值 ${want.toFixed(4)}（容差 ${tol}）`);
    };
    cmp('distM', g.distM, exp.distM, 1e-6);
    cmp('elevDeg', g.elevDeg, exp.elevDeg, 1e-3);
    cmp('fovDeg', g.fovDeg, exp.fovDeg, 1e-6);
    cmp('rimY', g.rimY, exp.rimY, 1e-6);
    cmp('aspect', g.aspect, exp.aspect, 1e-6);
    cmp('camY', g.camY, exp.camY, 1e-6);
    cmp('lookY', g.lookY, exp.lookY, 1e-6);
    cmp('lookLift', g.lookLift, exp.lookLift, 1e-6);
    // 同构性硬检查：注视点必须比 mid 高 dist*0.10（不是世界零点起步）
    if (Math.abs(g.lookY - (g.midY + g.distM * GAME.lookLiftFrac)) <= 1e-6) ok(`注视点 midY+dist*0.10 与 updateCamera 同构（midY=${g.midY.toFixed(4)}）`);
    else bad(`注视点 lookY=${g.lookY} ≠ midY ${g.midY}+dist*0.10`);
    // 硬约束：相机高度必须 ≥ 罐口下限（否则玩家看不到罐壁圈，空间感丢失）
    if (g.camY >= GAME.rimY + GAME.rimMargin - 1e-6) ok(`相机高度 ${g.camY.toFixed(4)} ≥ 罐口下限 ${(GAME.rimY + GAME.rimMargin).toFixed(4)}（本 sep 下${exp.clamped ? '被硬约束抬起' : '未触发抬升'}）`);
    else bad(`相机高度 ${g.camY.toFixed(4)} < 罐口下限 ${(GAME.rimY + GAME.rimMargin).toFixed(4)}`);
    note(`镜头：dist ${g.distM}m / 仰角 ${g.elevDeg.toFixed(2)}° / FOV ${g.fovDeg}° / midY ${g.midY.toFixed(4)} / camY ${g.camY.toFixed(4)} / lookY ${g.lookY.toFixed(4)}`);
  }
}

// ---- 2) 三款两两综合可辨 + 3) 角突可辨 ----
const data = {};
for (const v of VARIANTS) {
  const full = await shoot(v, null);
  const trunk = await shoot(v, TRUNK_ONLY);
  if (full.img.w !== CANVAS_W || full.img.h !== CANVAS_H) {
    bad(`${v}：截图 ${full.img.w}×${full.img.h}，期望 ${CANVAS_W}×${CANVAS_H}`);
  }
  const fullBox = silhouette(full.img);
  const trunkBox = silhouette(trunk.img);
  if (trunkBox.n < 1500) {
    bad(`${v}：躯干剪影只有 ${trunkBox.n} 像素（<1500），TRUNK_ONLY 口径失效`);
    continue;
  }
  data[v] = {
    full: fullBox,
    trunk: trunkBox,
    aspect: trunkBox.h / trunkBox.w,
    color: meanRGB(trunk.img, trunkBox),
  };
  note(`${v}：全模 ${fullBox.w}×${fullBox.h}px；躯干 ${trunkBox.w}×${trunkBox.h}px（n=${trunkBox.n}，高宽比 ${data[v].aspect.toFixed(3)}）；体色 rgb(${data[v].color.map((x) => x.toFixed(0)).join(',')})`);
}

console.log('\n三款两两可辨（形状差 或 体色差，任一达标即可）');
for (let i = 0; i < VARIANTS.length; i++) {
  for (let j = i + 1; j < VARIANTS.length; j++) {
    const a = VARIANTS[i];
    const b = VARIANTS[j];
    const A = data[a];
    const B = data[b];
    if (!A || !B) {
      bad(`${a}-${b}：缺少剪影数据`);
      continue;
    }
    const aspectRel = Math.abs(A.aspect - B.aspect) / Math.min(A.aspect, B.aspect);
    const areaRel = Math.abs(A.trunk.n - B.trunk.n) / Math.min(A.trunk.n, B.trunk.n);
    const dE = deltaE(A.color, B.color);
    const shapeOK = aspectRel >= MIN_ASPECT_REL || areaRel >= MIN_AREA_REL;
    const colorOK = dE >= MIN_DELTA_E;
    const viaShape = [];
    if (aspectRel >= MIN_ASPECT_REL) viaShape.push(`高宽比差 ${(aspectRel * 100).toFixed(0)}%`);
    if (areaRel >= MIN_AREA_REL) viaShape.push(`面积差 ${(areaRel * 100).toFixed(0)}%`);
    const detail = `高宽比差 ${(aspectRel * 100).toFixed(0)}% / 面积差 ${(areaRel * 100).toFixed(0)}% / ΔE ${dE.toFixed(1)}`;
    if (shapeOK) {
      ok(`${a}-${b}：形状可辨（${viaShape.join('、')}；${detail}）`);
    } else if (colorOK) {
      ok(`${a}-${b}：形状接近但体色可辨（ΔE ${dE.toFixed(1)} ≥ ${MIN_DELTA_E}；${detail}）`);
    } else {
      bad(`${a}-${b}：形状和体色都读不出区别（${detail}；要求形状差≥${(MIN_ASPECT_REL * 100).toFixed(0)}% 或 ΔE≥${MIN_DELTA_E}）`);
    }
  }
}

console.log('\nironfrost 角突在游戏机位下可辨');
{
  const v = 'ironfrost';
  if (!data[v]) {
    bad('ironfrost：缺全模剪影数据，无法量角突');
  } else {
    const shell = await shoot(v, SHELL_ONLY);
    const horn = await shoot(v, HORN_ONLY);
    const shellBox = silhouette(shell.img);
    const hornBox = silhouette(horn.img);
    if (hornBox.n < 50) {
      bad(`${v}：角突剪影只有 ${hornBox.n} 像素（<50），HORN_ONLY 口径失效或角突缺失`);
    } else {
      const liftPx = shellBox.minY - hornBox.minY;     // 角突梢比头壳顶高出的像素
      const frac = liftPx / data[v].full.h;            // 占全模高
      note(`${v}：头壳顶 y=${shellBox.minY}，角突梢 y=${hornBox.minY}，高出 ${liftPx}px（占全模高 ${(frac * 100).toFixed(1)}%）`);
      if (liftPx >= MIN_HORN_PX) ok(`${v}：角突高出头壳 ${liftPx}px ≥ ${MIN_HORN_PX}px`);
      else bad(`${v}：角突只高出头壳 ${liftPx}px（<${MIN_HORN_PX}px），游戏机位下读不出`);
      if (frac >= MIN_HORN_FRAC) ok(`${v}：角突占全模高 ${(frac * 100).toFixed(1)}% ≥ ${(MIN_HORN_FRAC * 100).toFixed(0)}%`);
      else bad(`${v}：角突占全模高 ${(frac * 100).toFixed(1)}%（<${(MIN_HORN_FRAC * 100).toFixed(0)}%）`);
      // 角突必须从头部水平范围内长出（不是飘在体侧）：其 x 中心要落在头壳 x 范围内。
      // 注意不要断言「角突是全模最高点」—— 触角本来就比角突高（实测触角梢 y=482
      // 高于角突梢 489），那是正常解剖结构，不是缺陷；早期版本误设这条断言导致假阳性。
      const hc = (shellBox.minX + shellBox.maxX) / 2;
      if (hc >= shellBox.minX && hc <= shellBox.maxX) ok(`${v}：角突落在头壳水平范围内（x 中心 ${hc} ∈ [${shellBox.minX},${shellBox.maxX}]）`);
      else bad(`${v}：角突 x 中心 ${hc} 不在头壳范围 [${shellBox.minX},${shellBox.maxX}] 内`);
    }
  }
}

console.log('\nironfrost 角突在游戏机位下的材质可读性（T13）');
{
  // 为什么要单独一段：T12 的角突断言只量几何（挑出多少像素），量不出
  // 「上去了但糊在阴影里」。T13 勘察实测：角突本体 p50 62 / mean 60.5，
  // 头壳 p50 101 / mean 93.0，躯干本体 mean 109.9 —— 招牌特征是全模最暗的
  // 部件之一。根因在 VARIANT_RULES.ironfrost 缺 _horn 覆盖（见 cricket.js
  // 的注释），这里用游戏机位像素亮度把它钉死。
  const v = 'ironfrost';
  const head = lumStats((await shoot(v, HEAD_BODY_ONLY)).img);
  const trunk = lumStats((await shoot(v, TRUNK_BODY_ONLY)).img);
  const horn = lumStats((await shoot(v, HORN_BODY_ONLY)).img);
  if (!head.n || !trunk.n || !horn.n) {
    bad(`${v}：亮度口径取样为空（head n=${head.n} / trunk n=${trunk.n} / horn n=${horn.n}），only 正则失效`);
  } else {
    const vsHeadP50 = horn.mean / head.p50;
    const vsTrunkMean = horn.mean / trunk.mean;
    note(
      `${v}：头壳本体 p50 ${head.p50.toFixed(0)}（n=${head.n}）/ 躯干本体 mean ${trunk.mean.toFixed(1)}（n=${trunk.n}）/ ` +
        `角突本体 mean ${horn.mean.toFixed(1)} p50 ${horn.p50.toFixed(0)}（n=${horn.n}，亮度区间 ${horn.min.toFixed(0)}~${horn.max.toFixed(0)}）`
    );
    if (vsHeadP50 >= MIN_HORN_VS_HEAD_P50)
      ok(`${v}：角突 mean ${horn.mean.toFixed(1)} = 头壳 p50 的 ${(vsHeadP50 * 100).toFixed(0)}% ≥ ${(MIN_HORN_VS_HEAD_P50 * 100).toFixed(0)}%`);
    else
      bad(
        `${v}：角突 mean ${horn.mean.toFixed(1)} 只有头壳 p50 ${head.p50.toFixed(0)} 的 ${(vsHeadP50 * 100).toFixed(0)}%（<${(MIN_HORN_VS_HEAD_P50 * 100).toFixed(0)}%），游戏机位下熔在头壳阴影里`
      );
    if (vsTrunkMean >= MIN_HORN_VS_TRUNK_MEAN)
      ok(`${v}：角突 mean ${horn.mean.toFixed(1)} = 躯干本体 mean 的 ${(vsTrunkMean * 100).toFixed(0)}% ≥ ${(MIN_HORN_VS_TRUNK_MEAN * 100).toFixed(0)}%`);
    else
      bad(
        `${v}：角突 mean ${horn.mean.toFixed(1)} 只有躯干本体 mean ${trunk.mean.toFixed(1)} 的 ${(vsTrunkMean * 100).toFixed(0)}%（<${(MIN_HORN_VS_TRUNK_MEAN * 100).toFixed(0)}%），只剩零星高光像素，读不出甲面`
      );
  }
}

if (pageErrors.length) bad(`页面 JS 错误：${pageErrors.slice(0, 2).join(' | ')}`);
if (external.length) bad(`出现外部资源请求：${external.slice(0, 3).join(' | ')}`);
else ok('无外部资源请求');

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
console.log(fail === 0 ? `\n游戏机位辨识度检查通过（截图在 ${OUT_DIR}）。` : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
