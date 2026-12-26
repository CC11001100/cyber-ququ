// 模型截图回归：把每款模型在固定视角下的渲染图与上一次的基线逐像素对比，
// 差异超过阈值就报出来。这一项补的是「几何体检看不见的东西」——
// 几何断言只查尺寸/位置/连通，查不出材质、法线、贴图、光照下观感的变化：
// 比如把翅盖染成体色、把高光调暗、把某部件的 smooth 角度改掉，几何全绿、
// 数值全绿，但画面已经不对了。
//
// 截图必须走 realmat=1（游戏真实材质 + palette + 描边），否则只比裸 GLB 的
// 基础材质，cricket.js 里的材质规则改动一点都看不出来。
//
// 为什么可以做精确到像素的比对：headless Chromium + SwiftShader 走纯软件光栅化，
// 同一张 GLB、同一视角、同一相机参数渲染出来的 PNG 是**逐字节一致**的
// （实测 md5 相同）。所以不需要容差模糊匹配，直接比像素即可。
//
// 基线放在 assets/models/.snapshots/ 下（入 git，随模型一起演进）：
//   - 首次运行或加 --update 时：写基线，不做判定；
//   - 之后：与基线比对，任一视角差异像素超过 diffRatio 就 FAIL。
// 改模型是预期内的，改完必须显式 `--update` 复核新图——把「画面变了」变成一个
// 需要人点头的动作，而不是悄悄发生。
//
// 用法：
//   npm start                                          # 另开终端（需要服务端跑 /__insp）
//   node scripts/snapshot-check.mjs                    # 比对（基线不存在则写基线）
//   node scripts/snapshot-check.mjs --update           # 重新生成基线
//   node scripts/snapshot-check.mjs ironfrost          # 只查一款
//   node scripts/snapshot-check.mjs --update --strict  # 写基线且基线不全时报错
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'node:os';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_DIR = path.join(ROOT, 'assets/models');
// 基线入 git（随模型一起演进）；本次截图只是中间产物，写到临时目录，
// 免得每跑一次就在工作区多出 12 张改动过的 PNG。
const SNAP_DIR = process.env.SNAP_DIR || path.join(MODELS_DIR, '.snapshots');
const CUR_DIR = process.env.SNAP_CUR_DIR || path.join(os.tmpdir(), 'ququ-snapshots');
const base = process.env.INSPECT_BASE || 'http://127.0.0.1:8787';

const argv = process.argv.slice(2);
const update = argv.includes('--update');
const strict = argv.includes('--strict');
const only = argv.filter((a) => !a.startsWith('--'));

// 只取最能体现观感差异的四个视角：整体 / 背面 / 俯视 / 腹侧。
// head/face 这类特写对 1px 的相机微扰太敏感，不适合做严格像素比对。
const VIEWS = ['iso', 'side', 'top', 'vent'];
const ZOOM = { iso: 1.25, side: 1.25, top: 1.25, vent: 1.05 };
const TARGET = { vent: 'abdomen' };

// 允许的差异像素比例。0 表示逐字节一致才通过——实测同输入确实一致，
// 留一点余量只为了让将来 SwiftShader 版本更新时不必立刻全红。
const diffRatio = 0.002;

const all = fs
  .readdirSync(MODELS_DIR)
  .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
  .map((f) => f.replace(/^cricket_|\.glb$/g, ''))
  .sort();
const species = only.length ? all.filter((s) => only.includes(s)) : all;
if (species.length === 0) {
  console.error(`没有匹配的模型（可选：${all.join(', ')}）`);
  process.exit(2);
}

/** 读出 PNG 的像素（RGBA），返回 {w,h,data}。只支持 8bit RGB/RGBA 非隔行。 */
function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let p = 8;
  let w = 0;
  let h = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`不支持的 PNG（depth=${bitDepth} interlace=${interlace}）`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`不支持的 colorType=${colorType}`);

  // 用 zlib 解压再逐行反滤（PNG 的 5 种滤波器）
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += Math.floor((a + b) / 2);
      else if (ft === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const si = x * channels;
      const di = (y * w + x) * 4;
      out[di] = cur[si];
      out[di + 1] = channels >= 3 ? cur[si + 1] : cur[si];
      out[di + 2] = channels >= 3 ? cur[si + 2] : cur[si];
      out[di + 3] = channels === 4 ? cur[si + 3] : 255;
    }
    prev = cur;
  }
  return { w, h, data: out };
}

function diffRatioOf(a, b) {
  if (a.w !== b.w || a.h !== b.h) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) n++;
  }
  return n / (a.w * a.h);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

fs.mkdirSync(SNAP_DIR, { recursive: true });
fs.rmSync(CUR_DIR, { recursive: true, force: true });
fs.mkdirSync(CUR_DIR, { recursive: true });
let anyFail = false;
let wrote = 0;
for (const sp of species) {
  const model = `/assets/models/cricket_${sp}.glb`;
  const shots = [];
  for (const v of VIEWS) {
    const q = new URLSearchParams({ model, view: v, zoom: String(ZOOM[v]), realmat: '1' });
    if (TARGET[v]) q.set('target', TARGET[v]);
    await page.goto(`${base}/__insp?${q}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready, null, { timeout: 20000 });
    const png = `${CUR_DIR}/${sp}-${v}.png`;
    await page.screenshot({ path: png });
    shots.push({ v, png });
  }

  const lines = [];
  let fail = false;
  for (const { v, png } of shots) {
    const basePng = `${SNAP_DIR}/.base/${sp}-${v}.png`;
    if (update || !fs.existsSync(basePng)) {
      fs.mkdirSync(path.dirname(basePng), { recursive: true });
      fs.copyFileSync(png, basePng);
      wrote++;
      lines.push(`  ${v}: 基线已写入`);
      continue;
    }
    const a = readPng(fs.readFileSync(basePng));
    const b = readPng(fs.readFileSync(png));
    const d = diffRatioOf(a, b);
    const ok = d <= diffRatio;
    if (!ok) fail = true;
    lines.push(`  ${v}: 差异 ${(d * 100).toFixed(3)}%${ok ? '' : '  ✗ 超过阈值 ' + (diffRatio * 100).toFixed(2) + '%'}`);
  }
  if (fail) anyFail = true;
  console.log(`[${sp}] ${update || wrote ? '已更新/写入基线' : fail ? 'FAIL' : 'PASS'}`);
  console.log(lines.join('\n'));
}
console.log(`基线目录：${SNAP_DIR}`);
if (errors.length) {
  console.log(`页面错误：${errors.join(' | ')}`);
  anyFail = true;
}
await browser.close();

if (anyFail) {
  console.log('\n截图回归有差异。确认是新模型的预期变化后，跑 `node scripts/snapshot-check.mjs --update` 更新基线。');
  if (strict || !update) process.exitCode = 1;
}
