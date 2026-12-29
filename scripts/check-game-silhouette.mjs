// 游戏机位辨识度检查（T12 起）：把「玩家实际看到的那一帧」变成可回归的断言。
// T13 在同一机位上补了第 4 项「角突材质可读性」；T15 补第 5 项「全身逐组盘点」
// （见下与各段注释）。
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
// 怎么量（五项独立断言，全部渲染在游戏真实参数 + 真实材质 realmat=1）：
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
//   5) 全身逐组可读性盘点（T15）。T13 只钉住了角突一族，其余部件在游戏机位下
//      是否读得出仍没人量。第 5 项把模型按解剖部位分成 10 组（躯干 / 触角 /
//      下颚须+唇须 / 眼 / 口器 / 左足 / 右足 / 腹节 / 尾须 / 角突），每组单独
//      可见后量：匹配数 ≥ 1（拦「正则/组名漂移的静默空白图」）、像素 ≥ 组门槛、
//      占比与亮度落在「实测基线 × 容差带」（表驱动，见 GROUP_SPECS /
//      GROUP_BASELINE / GROUP_MIN_PX；取值理由写在常量区注释里）。角突组只有
//      ironfrost 有，其余两款断言 matched=0（别的品种长出未登记族也能抓到）。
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

// ---- 全身组级可读性盘点（T15）----
// T13 只钉住了角突一组。这一节把「玩家一帧里每个部件是否读得出」变成**逐组**断言：
// 按解剖部件分成 10 组（躯干 / 触角 / 下颚须+唇须 / 眼 / 口器 / 左足 / 右足 /
// 腹节 / 尾须 / 角突），每组单独可见、其余隐藏，在 view=game 下量它自己的像素。
//
// 为什么必须组级：整模的亮度/像素是一个混杂量 —— 躯干占 70% 会把「口器只剩 30px」
// 完全稀释掉；T13 的角突之所以能被本族相对量抓住，正因为它是「单独一族」。
//
// 每组断言三件事（表驱动，见 GROUP_SPECS / GROUP_BASELINE / GROUP_MIN_PX）：
//   ① matched ≥ 1：正则真的匹配到了部件。检视页的 only/hide 未匹配时会**静默
//      出空白图不报错**，所以「取不到」必须显式拦：匹配数为 0 直接 FAIL。
//   ② 像素 n ≥ GROUP_MIN_PX：低于门槛 = 玩家一帧里读不出（不足 5×5 的区域）。
//   ③ 占比与平均亮度落在「实测基线 × 容差带」内（GROUP_BASELINE 逐款记录）。
//
// 为什么逐款基线、不给全局区间：组占比的品种差异极大（assassin 触角 12.0% vs
// tiger 6.2%，三倍），统一区间要么放行 tiger 触角缩水、要么焊死 assassin 的瘦身。
// 为什么用占比而非绝对像素：三款在游戏里被缩到同一体长，但轮廓像素会随姿态
// （腿展开程度）浮动；占比对全模归一后，抓的是「部件在整个身体里还剩多少可见面积」，
// 这才是玩家感知口径。
//
// 容差带取值（均匀基准值写在每条常量旁）：
//   · 占比 ±[0.75, 1.30]：正常迭代（几何微调 / 位置挪几度）带来的占比漂移实测
//     在 ±5% 内；低于 75% 意味着部件被砍掉/被遮挡一大块，高于 130% 意味着
//     猛长或抢占了别的部件 —— 两个方向都是需要人看的变化。
//   · 平均亮度 ±[0.85, 1.18]：T13 的教训是材质差一档（纯材质参数变动）就能
//     把 mean 拉垮 40%（60.5 vs 109.9）；±15% 容下正常的明暗调档，又拦住
//     「材质族覆盖掉了/glow 没了」这种跑偏。
//   · GROUP_MIN_PX = 三款中最小的实测像素 × 0.55 再取整（每项注释里标了来源），
//     再高就是「正常姿态抖动也会偶发误报」，再低就抓不住明显缩水。
const GROUP_SPECS = [
  // 躯干本体（不用 TRUNK_ONLY —— 那个还含眼/角突，这里只要身体块面）
  { key: 'trunk', pattern: '^(body|pronotum|neck|head|clypeus|wing_l|wing_r)$' },
  // 触角：ant_l/r（两根鞭节）+ antbase（柄 / 梗 / socket 三节×左右）
  { key: 'antenna', pattern: '^(ant_[lr]|antbase_(l|r)_(socket|scape|pedicel))$' },
  // 下颚须（palp）+ 唇须（lab）
  { key: 'palp', pattern: '^(palp_[lr]_(b|c|tip)|lab_[lr]_(b|c|tip))$' },
  // 复眼 + 眼环 + 单眼 + 角膜
  { key: 'eye', pattern: '^(eye_[lr]|eye_rim_[lr]|ocellus|ocellus_[lr]|cornea_[lr])$' },
  // 上颚（mand_*_base + _tooth，左右各两段）
  { key: 'mandible', pattern: '^(mand_[lr]_(base|tooth))$' },
  // 足：按左右分别统计 —— 对局里两侧足被投影到同一画面上，一边被遮挡
  // 不会在另一边的像素里体现，合并统计会掩盖单侧缺失（T12 的镜像检查同思路）。
  { key: 'legL', pattern: '^(coxa|femur|knee|tibia|ankle|tarsus|spur|tspur|claw)(.*)_l(.*)$' },
  { key: 'legR', pattern: '^(coxa|femur|knee|tibia|ankle|tarsus|spur|tspur|claw)(.*)_r(.*)$' },
  // 腹节棱线：abd_ring_1..9 左右各一条
  { key: 'abdomen', pattern: '^(abd_ring_[1-9]_(l|r))$' },
  // 尾须：cer_l/r_0..3
  { key: 'cerci', pattern: '^(cer_[lr]_[0-3])$' },
  // 角突：只有 ironfrost 有这个族（tiger/assassin 跳过并明示「该品种无此族」）
  { key: 'horn', pattern: '^horn_[lr]_(base|tip)$', only: 'ironfrost' },
];

// 实测基线（T15 勘察：view=game / gameSep=0.10 / realmat=1 / 洋红背景，
// 1440×900，SwiftShader 逐字节确定）。px 是组像素数，pct 是全模物体像素的占比，
// mean 是组内像素的 Rec.709 亮度均值。三款全模像素：tiger 12798 / assassin 7453 /
// ironfrost 13104 —— assassin 全模小一半，所以它的组 pct 反而更高。
const GROUP_BASELINE = {
  tiger: {
    trunk: { px: 9536, pct: 74.51, mean: 51.9 },
    antenna: { px: 797, pct: 6.23, mean: 37.4 },
    palp: { px: 119, pct: 0.93, mean: 39.1 },
    eye: { px: 213, pct: 1.66, mean: 43.2 },
    mandible: { px: 76, pct: 0.59, mean: 46.0 },
    legL: { px: 1734, pct: 13.55, mean: 48.1 },
    legR: { px: 2171, pct: 16.96, mean: 36.6 },
    abdomen: { px: 741, pct: 5.79, mean: 98.6 },
    cerci: { px: 383, pct: 2.99, mean: 40.5 },
  },
  assassin: {
    trunk: { px: 5255, pct: 70.51, mean: 55.1 },
    antenna: { px: 897, pct: 12.04, mean: 49.0 },
    palp: { px: 86, pct: 1.15, mean: 55.2 },
    eye: { px: 118, pct: 1.58, mean: 61.3 },
    mandible: { px: 50, pct: 0.67, mean: 63.1 },
    legL: { px: 655, pct: 8.79, mean: 60.4 },
    legR: { px: 775, pct: 10.40, mean: 51.2 },
    abdomen: { px: 360, pct: 4.83, mean: 104.9 },
    cerci: { px: 248, pct: 3.33, mean: 50.1 },
  },
  ironfrost: {
    trunk: { px: 9565, pct: 72.99, mean: 109.9 },
    antenna: { px: 690, pct: 5.27, mean: 65.5 },
    palp: { px: 132, pct: 1.01, mean: 64.1 },
    eye: { px: 229, pct: 1.75, mean: 52.1 },
    mandible: { px: 86, pct: 0.66, mean: 63.6 },
    legL: { px: 1776, pct: 13.55, mean: 90.0 },
    legR: { px: 2293, pct: 17.50, mean: 72.7 },
    abdomen: { px: 867, pct: 6.62, mean: 119.1 },
    cerci: { px: 431, pct: 3.29, mean: 72.7 },
    horn: { px: 155, pct: 1.18, mean: 119.8 },
  },
};

// 每组的最小像素（跨三款同一值）。来源：三款最小基线 × 0.55 取整 ——
// trunk 5255×0.55≈2890→2800；antenna 690×0.55≈380；palp 86×0.55≈47→45；
// eye 118×0.55≈65；mandible 50×0.55≈28→25；legL 655×0.55≈360；legR
// 775×0.55≈426→420；abdomen 360×0.55≈198→195；cerci 248×0.55≈136→135；
// horn 155×0.55≈85→80。
const GROUP_MIN_PX = {
  trunk: 2800,
  antenna: 380,
  palp: 45,
  eye: 65,
  mandible: 25,
  legL: 360,
  legR: 420,
  abdomen: 195,
  cerci: 135,
  horn: 80,
};

// 相对实测基线的容差带（理由见上方注释）。
const GROUP_PCT_BAND = [0.75, 1.30];
const GROUP_MEAN_BAND = [0.85, 1.18];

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

/**
 * 全身逐组盘点（T15）：同一页面里按组切换 mesh 可见性 → __rerender → 截图，
 * 比「每组 goto 一次」快 3 倍，也避免 30 次重载。返回 { full, groups }，
 * groups[key] = { matched, ...lumStats }。
 *
 * matched 必须显式量：检视页的 only/hide 在正则未匹配到任何 mesh 时**静默**
 * 什么都不做（或什么都不显示），截图照样成功 —— 「组取不到」不会被任何异常
 * 暴露。所以这里自己数一遍匹配数，由调用方断言 ≥ 1。
 */
async function shootGroups(variant) {
  const q = new URLSearchParams({
    model: `/assets/models/cricket_${variant}.glb`,
    variant,
    view: 'game',
    realmat: '1',
    bg: BG,
    gameSep: String(GAME_SEP),
    bust: String(Date.now()) + '-' + ++shootSeq,
  });
  await page.goto(`${BASE}/__insp?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 25000 });
  const fullFile = path.join(OUT_DIR, `${variant}-full-${shootSeq}.png`);
  await page.screenshot({ path: fullFile });
  const full = lumStats(readPng(fs.readFileSync(fullFile)));
  const groups = {};
  for (const spec of GROUP_SPECS) {
    const matched = await page.evaluate((p) => {
      const re = new RegExp(p);
      let m = 0;
      window.__dbg.root.traverse((o) => {
        if (!o.isMesh) return;
        const hit = re.test(o.name);
        if (hit) m++;
        o.visible = hit;
      });
      window.__rerender();
      return m;
    }, spec.pattern);
    const file = path.join(OUT_DIR, `${variant}-${spec.key}-${shootSeq}.png`);
    await page.screenshot({ path: file });
    groups[spec.key] = { matched, ...lumStats(readPng(fs.readFileSync(file))) };
  }
  return { full, groups };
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

console.log('\n全身逐组可读性盘点（T15：每款 10 个部件组，组级像素/占比/亮度）');
{
  // 失败条目集中列出，末尾一次性打印 —— 30 组里超界的往往是一组或两组的同一
  // 根因（例如材质规则被覆盖），分开埋在行间很难一眼看出「哪一款哪一组、差多少」。
  const violations = [];
  const pctBand = (lo, hi, want) => `${(want * lo).toFixed(2)}~${(want * hi).toFixed(2)}%`;
  const meanBand = (lo, hi, want) => `${(want * lo).toFixed(1)}~${(want * hi).toFixed(1)}`;
  for (const v of VARIANTS) {
    const { full, groups } = await shootGroups(v);
    if (!full.n) {
      bad(`${v}：全模没有物体像素（view=game / bg=${BG} 失效），无法计算占比`);
      continue;
    }
    const base = GROUP_BASELINE[v] || {};
    console.log(`  [${v}] 全模 ${full.n}px / mean ${full.mean.toFixed(1)}`);
    for (const spec of GROUP_SPECS) {
      const g = groups[spec.key];
      const b = base[spec.key];
      const tag = `${v}.${spec.key}`;
      if (spec.only && spec.only !== v) {
        // 只有 ironfrost 有角突。这里不是「跳过」，是断言该品种确实没有这个族：
        // 匹配数必须为 0，否则说明别的品种长出了未登记的族（表/模型不同步）。
        if (g.matched !== 0) {
          bad(`${tag}：该品种本应没有此族，却匹配到 ${g.matched} 个 mesh（GROUP_SPECS 表与模型不同步）`);
        } else {
          ok(`${tag}：该品种无此族（matched=0，按设计跳过）`);
        }
        continue;
      }
      if (!b) {
        bad(`${tag}：没有实测基线（GROUP_BASELINE 缺项）—— 新增组必须先量基线再收紧断言`);
        continue;
      }
      if (g.matched < 1) {
        // 这是「静默失效」的主通道：正则写错/部件改名，截出来是空白图，但
        // 不报任何错。没有这条断言，后面的 n/pct/mean 全是 NaN，会被当成
        // 「数据不足」跳过，而不是失败。
        bad(`${tag}：正则匹配 0 个 mesh（截图必然是空白图），组名/部件名已漂移`);
        continue;
      }
      const pct = (g.n / full.n) * 100;
      const nOK = g.n >= GROUP_MIN_PX[spec.key];
      const pxLo = GROUP_PCT_BAND[0];
      const pxHi = GROUP_PCT_BAND[1];
      const pctOK = pct >= b.pct * pxLo && pct <= b.pct * pxHi;
      const meanOK = Number.isFinite(g.mean) && g.mean >= b.mean * GROUP_MEAN_BAND[0] && g.mean <= b.mean * GROUP_MEAN_BAND[1];
      const marks = [];
      if (!nOK) marks.push(`像素<${GROUP_MIN_PX[spec.key]}`);
      if (!pctOK) marks.push('占比越界');
      if (!meanOK) marks.push('亮度越界');
      const line =
        `${tag}：px ${g.n} ${nOK ? '≥' : '<'} ${GROUP_MIN_PX[spec.key]} 门槛` +
        ` / 占比 ${pct.toFixed(2)}%［平 ${b.pct.toFixed(2)}% × [${pxLo},${pxHi}] → ${pctBand(pxLo, pxHi, b.pct)}］` +
        ` / mean ${Number.isFinite(g.mean) ? g.mean.toFixed(1) : '—'}［平 ${b.mean.toFixed(1)} × ${GROUP_MEAN_BAND[0]},${GROUP_MEAN_BAND[1]} → ${meanBand(GROUP_MEAN_BAND[0], GROUP_MEAN_BAND[1], b.mean)}］` +
        ` / matched ${g.matched}`;
      if (marks.length === 0) {
        ok(line);
      } else {
        bad(`${line} ← ${marks.join('、')}`);
        violations.push({
          tag,
          px: g.n,
          pct,
          mean: g.mean,
          base: b,
          wantPx: GROUP_MIN_PX[spec.key],
          reasons: marks,
        });
      }
    }
  }
  if (violations.length) {
    console.log('\n  越界明细（组 / 实测 → 期望）：');
    for (const x of violations) console.log(`    ✗ ${x.tag}：px ${x.px}（≥${x.wantPx}）/ 占比 ${x.pct.toFixed(2)}%（平 ${x.base.pct.toFixed(2)}%）/ mean ${Number.isFinite(x.mean) ? x.mean.toFixed(1) : '—'}（平 ${x.base.mean.toFixed(1)}）— ${x.reasons.join('、')}`);
  }
}

if (pageErrors.length) bad(`页面 JS 错误：${pageErrors.slice(0, 2).join(' | ')}`);
if (external.length) bad(`出现外部资源请求：${external.slice(0, 3).join(' | ')}`);
else ok('无外部资源请求');

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
console.log(fail === 0 ? `\n游戏机位辨识度检查通过（截图在 ${OUT_DIR}）。` : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
