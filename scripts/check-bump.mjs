// 表面细节检查（T10）：UV/TANGENT 真的落盘、bumpMap 真的挂上、画面上真的看得见。
//
// 这个脚本拦的是三类静默失效：
//
//   A. **UV 没落盘**：MATERIAL_RULES 每个主力族都写了 `bump: 'scale'`，tint() 也
//      老实 `mat.bumpMap = surfaceMap(...)`，但 GLB 的部件没有 TEXCOORD_0 时，
//      Three.js 采样 bumpMap 用的是全零 UV —— 整张贴图塌成一个点：代码全在跑、
//      材质检查全绿、bumpScale 写了值，画面**一点变化都没有**。T7 时期就是这样，
//      MATERIAL_RULES 里那一行等于注释。所以第一层断言直接读 GLB 二进制，
//      不经过浏览器，也不相信页面里"看起来有 UV"。
//
//   B. **bumpMap 挂错对象**：只断言"有 UV 的挂了"不够 —— 还得断言"没 UV 的
//      没挂"，否则某天 unwrap 名单一改，腿/触角上会挂一张永远采样到 UV(0,0)
//      的死贴图：多花显存、多一次采样、零效果。
//
//   C. **bumpScale 是占位量级**：0.0009 在 65mm 体长上位移不到 1μm，等于没挂。
//      这一层必须走像素：同一机位渲染两次，一次带 bump、一次把 bumpMap 全置
//      null 再重画，量差异像素占比。T7 的 0.0009 实测只有 0.10~0.20%，
//      T10 的 0.03 实测 1.70~2.22%（门槛定 1%）。
//
// 像素层怎么"摘" bumpMap：检视页没有"摘材质通道"的 URL 参数，而这条断言要动的
// 正是材质，所以用 page.evaluate 遍历 render tree 把 `material.bumpMap` 置 null +
// `needsUpdate`，再调 `window.__rerender()` 重画。改动是**测试局部**的（每个机位
// 都重新 goto 一次检视页，材质从零重建），不影响任何截图基线。
//
// 判体积增长用的是写死的 HEAD 字节数、不是从 `git show` 读 —— 本脚本要能在工作区
// 任一处独立跑（"基线版本还在不在 git 里"不是它该关心的事），而且 git show 拉
// 60 万字节进上下文/进程也没必要。来历见 BASE 常量的注释。
//
// 用法：node scripts/check-bump.mjs（自己起 127.0.0.1 随机端口临时服务，跑完关掉）
// 调试：CHECK_BASE=http://127.0.0.1:8787 node scripts/check-bump.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';
import { readPng, diffRatioOf } from './lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VARIANTS = ['tiger', 'assassin', 'ironfrost'];
// 主力外壳：屏幕面积最大、unwrap 收益最高的 6 类。与 gen_cricket.py 的
// _UNWRAP_PARTS 必须一致 —— 不一致说明"生成器以为 unwrap 了、检查以为没查"，
// 这条断言就是两边的对账。
// T11 追加角突 4 段（horn_l/r_base + horn_l/r_tip）：贴在额冠最高处的甲质块，
// 正对摄像机、大到能看出平直感。但**只有 ironfrost 有** —— 无条件列进去会让
// tiger/assassin 报"契约部件不存在"，所以按品种门控。
const MAIN_PARTS_BASE = ['body', 'pronotum', 'head', 'neck', 'wing_l', 'wing_r'];
const MAIN_PARTS_BY_VARIANT = {
  tiger: MAIN_PARTS_BASE,
  assassin: MAIN_PARTS_BASE,
  ironfrost: [...MAIN_PARTS_BASE, 'horn_l_base', 'horn_l_tip', 'horn_r_base', 'horn_r_tip'],
};
const MAIN_PARTS = MAIN_PARTS_BASE; // 兼容旧引用（主检查用 MAIN_PARTS_BY_VARIANT[v]）
// 验收标准写的体积预算。
const MAX_SIZE_GROW = 0.25;
// 5μm：0.0009 那种占位值在 65mm 模型上位移不到 1μm，0.005 是"肉眼看不出但也
// 不再是噪声"的下限。真正的可见性交给像素层判。
const MIN_BUMP_SCALE = 0.005;
const SHOTS = [
  { v: 'tiger', view: 'iso', zoom: '1.05' },
  { v: 'tiger', view: 'vent', zoom: '1.05', target: 'abdomen' },
  { v: 'ironfrost', view: 'side', zoom: '1.05' },
];
// T7 时期实测 0.10~0.20%，T10 的 0.03 实测 1.70~2.22%。门槛 1% 卡在两者之间。
const MIN_PIXEL_DIFF = 0.01;
const OUT_DIR = path.join(os.tmpdir(), 'ququ-bump');

// T10 前（HEAD 78fea7e）三款 GLB：字节数 / 三角面数 / mesh 数。
// 字节数用 `git show HEAD:assets/models/cricket_<v>.glb | wc -c` 取；
// 三角面与 mesh 数用解析 GLB JSON accessor.count 得到。unwrap 只加属性、
// 不改拓扑，所以这两项必须一模一样。
//
// ⚠ ironfrost 的 tris/meshes 是**T11 之后**的数：角突是有意的几何新增
// （4 段 × 56 三角面 = +224、4 个 mesh），不是 unwrap 引起的拓扑漂移。
// 字节上限仍按 T10 前 611828B 算 —— 角突带来的体积增长要一起被 25% 预算覆盖，
// 不能借「新几何」把预算单独放宽。
const BASE = {
  tiger:     { bytes: 608884, tris: 13396, meshes: 128 },
  assassin:  { bytes: 605860, tris: 13460, meshes: 130 },
  ironfrost: { bytes: 611828, tris: 13684, meshes: 134 },
};

fs.mkdirSync(OUT_DIR, { recursive: true });

let fail = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.log(`  ✗ ${m}`);
  fail++;
};

console.log('表面细节（UV+TANGENT 落盘 / bumpMap 挂载 / 像素可见 / 体积预算）');

// ---------- A) 几何层：直接读 GLB 二进制 ----------
function readGltf(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('不是 GLB 容器');
  const jsonLen = buf.readUInt32LE(12);
  return { buf, json: JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) };
}

for (const v of VARIANTS) {
  let buf;
  let json;
  try {
    ({ buf, json } = readGltf(path.join(ROOT, 'assets', 'models', `cricket_${v}.glb`)));
  } catch (e) {
    bad(`${v}：读 GLB 失败（${e.message}）`);
    continue;
  }
  const acc = json.accessors || [];
  const attrs = {};
  let tris = 0;
  for (const m of json.meshes || []) {
    for (const p of m.primitives || []) {
      attrs[m.name] = Object.keys(p.attributes || {});
      tris += p.indices != null ? acc[p.indices].count / 3 : acc[p.attributes.POSITION].count / 3;
    }
  }
  const mainParts = MAIN_PARTS_BY_VARIANT[v];
  const missing = mainParts.filter((n) => {
    const a = attrs[n] || [];
    return !a.includes('TEXCOORD_0') || !a.includes('TANGENT') || !a.includes('COLOR_0');
  });
  if (missing.length) bad(`${v}：主力部件缺 TEXCOORD_0/TANGENT/COLOR_0：${missing.join(',')}`);
  else ok(`${v}：${mainParts.length} 类主力部件都带 TEXCOORD_0 + TANGENT + COLOR_0`);

  // 反向：不在名单里的部件**不该**有 TEXCOORD_0（全量 unwrap 实测体积
  // +111%，远超 25% 预算）。这条防止"顺手把全模型 unwrap 了"被上面那三条
  // 正面断言漏过去 —— 正面断言只看名单，多了它也不报。
  const extraUV = Object.keys(attrs)
    .filter((n) => !mainParts.includes(n) && attrs[n].includes('TEXCOORD_0'))
    .map((n) => n);
  if (extraUV.length) bad(`${v}：${extraUV.length} 个非主力部件也被 unwrap（体积预算会爆）：${extraUV.slice(0, 4).join(',')}…`);
  else ok(`${v}：没有多余部件被 unwrap（只 unwrap 了 ${mainParts.length} 类）`);

  const noColor = Object.keys(attrs).filter((n) => !attrs[n].includes('COLOR_0'));
  if (noColor.length) bad(`${v}：${noColor.length} 个部件丢了 COLOR_0（${noColor.slice(0, 3).join(',')}…）`);
  else ok(`${v}：全部 ${Object.keys(attrs).length} 个 mesh 都保留 COLOR_0`);

  const grow = buf.length / BASE[v].bytes - 1;
  if (grow > MAX_SIZE_GROW) bad(`${v}：体积 ${buf.length}B 增长 ${(grow * 100).toFixed(2)}%（上限 ${MAX_SIZE_GROW * 100}%）`);
  else ok(`${v}：体积 ${(buf.length / 1024).toFixed(1)}KiB，比 T10 前 ${(BASE[v].bytes / 1024).toFixed(1)}KiB 增长 ${(grow * 100).toFixed(2)}%（≤25%）`);

  // 三角面/mesh 数的对账口径：T11 起 ironfrost 多了角突 4 段（有意的几何新增），
  // 所以「和 T10 前一致」对 tiger/assassin 成立，对 ironfrost 则是「与含角突的
  // 新基线一致」。真正的意图不变：**unwrap 本身不许改拓扑**，新几何必须显式登记。
  if (tris !== BASE[v].tris) bad(`${v}：三角面 ${tris} ≠ 基线 ${BASE[v].tris}（unwrap 只加属性，拓扑不该变）`);
  else if ((json.meshes || []).length !== BASE[v].meshes) bad(`${v}：mesh 数 ${(json.meshes || []).length} ≠ ${BASE[v].meshes}`);
  else ok(`${v}：三角面 ${tris}、mesh ${BASE[v].meshes} 与基线一致（unwrap 没改拓扑）`);
}

// ---------- B/C) 材质层与像素层：走真实游戏渲染路径 ----------
const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const BASE_URL = process.env.CHECK_BASE || (await app.listen()).url;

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
  if (!u.startsWith(BASE_URL) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
});

// 在游戏真实路径里重建三款 rig：按几何的 uv 属性把材质分两桶，两向断言。
await page.goto(BASE_URL, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__dbg, null, { timeout: 15000 });
const matLayer = await page.evaluate(async () => {
  const { loadCricketTemplate, createCricketRig } = await import('/js/cricket.js');
  const meta = await (await fetch('/api/v1/meta')).json();
  const out = {};
  for (const v of ['tiger', 'assassin', 'ironfrost']) {
    const pal = meta.fighters.find((f) => f.id === v)?.palette;
    if (!pal) throw new Error('meta 里没有 ' + v);
    const tpl = await loadCricketTemplate(v);
    const rig = createCricketRig(tpl, pal, tpl.lengthM);
    const seen = new Set();
    const rec = { uvBump: [], uvNoBump: [], noUvBump: [], noUvNoBump: [] };
    for (const [name, mesh] of Object.entries(rig.meshes)) {
      const mat = mesh.material;
      if (!mat || seen.has(mat.uuid)) continue;
      seen.add(mat.uuid);
      const hasUV = !!mesh.geometry.attributes.uv;
      const hasBump = !!mat.bumpMap;
      const item = { name, scale: mat.bumpScale };
      if (hasUV && hasBump) rec.uvBump.push(item);
      else if (hasUV) rec.uvNoBump.push(item);
      else if (hasBump) rec.noUvBump.push(item);
      else rec.noUvNoBump.push(item);
    }
    out[v] = rec;
  }
  return out;
});

for (const v of VARIANTS) {
  const r = matLayer[v];
  // 有 UV 的材质必须全部挂 bumpMap：6 类主力部件的规则里都写了 bump，带 UV
  // 却不挂说明 tint() 的 hasUV 分支被谁断了。
  if (r.uvBump.length === 0) bad(`${v}：没有任何带 UV 的材质挂上 bumpMap`);
  else ok(`${v}：${r.uvBump.length} 个带 UV 的材质挂上 bumpMap`);
  if (r.uvNoBump.length) bad(`${v}：${r.uvNoBump.length} 个带 UV 的材质却没挂 bumpMap：${r.uvNoBump.map((x) => x.name).join(',')}`);
  else ok(`${v}：没有「有 UV 却不挂 bump」的材质`);
  if (r.noUvBump.length) bad(`${v}：${r.noUvBump.length} 个无 UV 的材质挂了死贴图：${r.noUvBump.map((x) => x.name).join(',')}`);
  else ok(`${v}：没有材质在无 UV 部件上挂死贴图（${r.noUvNoBump.length} 个无 UV 材质正确地没挂）`);
  const small = r.uvBump.filter((x) => x.scale < MIN_BUMP_SCALE);
  if (small.length) bad(`${v}：bumpScale 占位量级：${small.map((x) => `${x.name}=${x.scale}`).join(',')}`);
  else if (r.uvBump.length) ok(`${v}：bumpScale 都 ≥${MIN_BUMP_SCALE}（${r.uvBump.map((x) => `${x.name}=${x.scale}`).join(',')}）`);
}

// 像素层：每张图前重新打开检视页 → 材质从零重建（bust 每次唯一避开 ES 模块
// 缓存；否则改了 cricket.js 的 bumpScale 页面还拿旧模块，扫描全是同一个值）。
let seq = 0;
async function shootPair(s) {
  const q = new URLSearchParams({
    model: `/assets/models/cricket_${s.v}.glb`,
    variant: s.v,
    realmat: '1',
    bg: 'ff00ff', // 洋红背景与任何几何色都不撞，出问题时便于人工定位
    bust: `${Date.now()}p${++seq}`,
    view: s.view,
    zoom: s.zoom,
    ...(s.target ? { target: s.target } : {}),
  });
  await page.goto(`${BASE_URL}/__insp?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 25000 });
  const a = path.join(OUT_DIR, `${s.v}-${s.view}-${seq}-with.png`);
  await page.screenshot({ path: a });
  // 摘 bump：遍历 render tree，把每个带 bumpMap 的材质置 null 再重画。
  // 材质被多个 mesh 共享，用 uuid 去重，否则计数虚高。
  const removed = await page.evaluate(() => {
    const seen = new Set();
    let n = 0;
    window.__dbg.root.traverse((o) => {
      const m = o.isMesh ? o.material : null;
      if (!m || Array.isArray(m) || seen.has(m.uuid)) return;
      seen.add(m.uuid);
      if (m.bumpMap) {
        m.bumpMap = null;
        m.needsUpdate = true;
        n++;
      }
    });
    window.__rerender();
    return n;
  });
  const b = path.join(OUT_DIR, `${s.v}-${s.view}-${seq}-without.png`);
  await page.screenshot({ path: b });
  const A = readPng(fs.readFileSync(a));
  const B = readPng(fs.readFileSync(b));
  return { A, B, removed };
}

for (const s of SHOTS) {
  const { A, B, removed } = await shootPair(s);
  if (removed === 0) {
    bad(`${s.v}/${s.view}：页面上找不到任何带 bumpMap 的材质，「摘掉」等于没摘`);
    continue;
  }
  if (A.w !== B.w || A.h !== B.h) {
    bad(`${s.v}/${s.view}：两次截图尺寸不一致`);
    continue;
  }
  const d = diffRatioOf(A, B);
  if (d < MIN_PIXEL_DIFF) bad(`${s.v}/${s.view}：带/摘 bump 差异 ${(d * 100).toFixed(3)}%（< ${MIN_PIXEL_DIFF * 100}%，贴图看不出来）`);
  else ok(`${s.v}/${s.view}：带/摘 bump 差异 ${(d * 100).toFixed(2)}%（≥${MIN_PIXEL_DIFF * 100}%，摘掉 ${removed} 个材质）`);
}

if (pageErrors.length) bad(`页面 JS 错误：${pageErrors.slice(0, 2).join(' | ')}`);
else ok('页面无 JS 错误');
if (external.length) bad(`出现外部资源请求：${external.slice(0, 3).join(' | ')}`);
else ok('无外部资源请求（零外部依赖）');

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
console.log(fail === 0 ? `\n表面细节检查全部通过（A/B 对照图留存在 ${OUT_DIR}）。` : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
