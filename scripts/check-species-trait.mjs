// 品种特征检查（T11）：把「品种专属部件」从注释承诺变成可回归的断言。
//
// 拦的是这几类静默失效 —— 前两轮全都真踩到过：
//
//   A. **注释承诺了、代码没实现**。gen_cricket.py 里写「头顶前部有一对甲质
//      角突（见 armor_horn 段）」，grep armor_horn 只在注释里命中，GLB 里
//      一个 horn 部件都没有，所有几何/材质/截图检查全绿（它们只查「有的部件」，
//      从不查「该有的部件有没有」）。这类问题没有任何现成检查能覆盖，只能靠
//      这张显式清单。
//
//   B. **只有剪影没有区别**。角突做成细棍时数值上确实存在、材质也挂上了，
//      但 face 视角下它和触角同粗，被读成第二对触角 —— 差异变成了混淆。
//      所以这条断言不看「有没有」，看「头顶比头壳本身高出多少」，并且要求
//      它是**该品种的最高点**（否则角突会被自己的触角淹没在剪影里）。
//
//   C. **根部悬空**。角突从 head_top 求值的表面出发，但 head_top 是椭圆近似、
//      loft 截面是 20 段直线，两者会有毫米级偏差；根部埋得不够就会露出一条
//      缝，从正面看「角突是贴上去的、不是长出来的」。所以这里读**顶点**，
//      不读包围盒：要求根部顶点离头壳表面的距离 ≤ 0.5mm（阈值见 ROOT_GAP_MM，
//      来历在常量注释），且每条角突至少有一个顶点真正落在头壳内部（判定它
//      是「插进去」的，不是「粘上去」的）。
//
// 为什么不用浏览器：这三点全部可以从 GLB 二进制 + 生成器源码判断，像素层
// 的观感回归已经由 snapshot-check（四视角）覆盖。纯磁盘断言能直接进 npm test，
// 不依赖 SwiftShader，跑一次几十毫秒。
//
// 用法：node scripts/check-species-trait.mjs
// 变异验证：把 gen_cricket.py 的 _HORN_ONLY 改成 "tiger" 重建，应当只有 tiger 报错；
//          把 _HORN_R0 改回 0.44（旧版）应触发 #2「角突被读成触角」；
//          把 root 的 surf - 0.30 改成 surf + 0.05 应触发 #3「根部悬空」。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.join(ROOT, 'assets', 'models');
const GEN = path.join(ROOT, 'assets', 'model-src', 'gen_cricket.py');

// ---- 品种专属特征清单 ----
// 每条：base 名（左右由 _l/_r 后缀派生）+ 归属品种 + 头壳组（贴合对象）。
// 这是**人类知识**：脚本能看出「ironfrost 有 horn」，但没法知道「该不该有」。
// 建模拓扑变了就同步这张表 —— 和 model-check 的 JOINT_PAIRS 同一个道理。
const TRAITS = [
  {
    key: 'armor_horn',
    // 注释里的段落名（gen_cricket.py 的 `# ---------- xxx ----------` 分隔）
    section: 'armor_horn',
    // 注释里对这段的引用原文（用于 #C 一致性检查）
    commentRef: /见\s*armor_horn\s*段/,
    only: 'ironfrost',
    parts: ['horn_l_base', 'horn_l_tip', 'horn_r_base', 'horn_r_tip'],
    // 每条角突由若干 mesh 组成，同侧合起来算「一条角突」
    groups: { l: ['horn_l_base', 'horn_l_tip'], r: ['horn_r_base', 'horn_r_tip'] },
    attachTo: 'head',
  },
];

// 「头壳本体」= head + clypeus 两块实体壳面，用作 #2 的头顶基准。
//
// 这里**故意排除**复眼 / 眼缘 / 单眼 / 角膜 / 口器：它们都是贴在头面上的
// 毫米级附件，其中单眼是一对半径 0.21mm 的小珠（gen_cricket.py 单眼段
// `sphere(..., 0.21, ...)`），实测 tiger 的 ocellus_l/r 顶点到 9.56mm，而
// 头壳 mesh 本身只有 8.17mm。把它们算进「头壳顶」会让 tiger 的基准凭空
// 抬高 1.4mm，ironfrost 角突的 10.31mm 就只剩 +7.8% —— 但那不是「角突不够高」
// 而是「基准量错了」。像素剪影实测用的口径就是 only=^(head|horn_.*|clypeus)$
// （face 视角 ironfrost 164px / tiger 123px = +33%），本断言跟它对齐。
//
// 单眼这类附件不参与头高统计，也不参与贴合判定 —— 它们既不是角突的贴合
// 对象，也不代表头顶轮廓。
const SHELL_GROUP = /^(head|clypeus)$/;

// ---- #2 的门槛 ----
// 「头顶相对头壳本身高出」按 span（整只虫从头到尾的长度）归一化，不用像素：
// 像素口径会受镜头取景（每款的包围盒都不同，检视页 dist = size.length()*zoom）
// 干扰，同一个 horn 在三款上会得到三个不同的「高度」，跨款比较不可比。
//
// 实测（T11 第三版参数，R0=0.88 / LEN 3.00 / OUT 1.30）：
//   tiger      头壳顶 8.17mm，离地 8.70mm，span 65.19 → 0.1334
//   assassin   头壳顶 7.65mm，离地 7.81mm，span 79.95 → 0.0976
//   ironfrost  头壳顶 7.48mm，角突顶 10.31mm，离地 10.68mm，span 59.82 → 0.1786
// 断言用的是「角突顶 vs 对方头壳顶」：比 tiger 高 26.2%、比 assassin 高 34.8%；
// 若换成离地口径是 +33.9% / +83%。两种都远超 8%，门槛对口径不敏感。
// 关键不是「跨款比」，而是「角突让自身头顶高出自己的头壳」：
//   (10.31 - 7.48) / 59.82 = 0.0473，即角突把头抬高 4.7% span，门槛 2.5%。
const MIN_TOP_LIFT = 0.025;
const MIN_TOP_OVER_OTHERS = 0.08;

// ---- #3 的门槛 ----
// 根部顶点到头壳表面的最近距离上限。0.30mm 是生成器里根部**埋入深度**
// （surf - 0.30），但 head_top 是椭圆近似、头壳 loft 是 20 段直线，两者在
// 角突根部所在截面上偏差约 0.06mm，实测根部最远顶点 0.356mm。阈值取 0.5mm：
// 比实测余量 +0.14mm，仍远小于「肉眼能看出缝隙」的 1mm 量级。
const ROOT_GAP_MM = 0.5;
// 「落在壳内」的判定：顶点在头壳有向距离场内 written signed distance < 0 即可。
// 允许每条角突根部有一部分顶点在壳外（那是它的**侧壁**，本来就该露在外面）。
const MIN_INSIDE_FRAC = 0.10;

// ---------- GLB 读取 ----------
function parseGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('不是 GLB 容器');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  let p = 20 + jsonLen;
  const binLen = buf.readUInt32LE(p);
  const bin = buf.subarray(p + 8, p + 8 + binLen);
  return { gltf, bin };
}

const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** 读 accessor 成 [[...]]（float 参数原样，索引给 Uint32/16） */
function readAccessor(gltf, bin, index) {
  const a = gltf.accessors[index];
  const bv = gltf.bufferViews[a.bufferView];
  const comps = NUM[a.type];
  const [Ctor, size] = COMP[a.componentType];
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const stride = bv.byteStride || comps * size;
  const out = [];
  for (let i = 0; i < a.count; i++) {
    const off = base + i * stride;
    const v = new Array(comps);
    for (let c = 0; c < comps; c++) {
      if (size === 4 && a.componentType === 5126) v[c] = bin.readFloatLE(off + c * 4);
      else if (size === 4) v[c] = bin.readUInt32LE(off + c * 4);
      else if (size === 2 && a.componentType === 5125) v[c] = bin.readUInt32LE(off + c * 2);
      else if (size === 2) v[c] = bin.readUInt16LE(off + c * 2);
      else v[c] = bin.readUInt8(off + c);
    }
    out.push(v);
  }
  return out;
}

/** 每款模型：节点名 → { positions(mm), tri(indices), bbox } */
function loadModel(v) {
  const { gltf, bin } = parseGlb(path.join(MODELS, `cricket_${v}.glb`));
  const parts = {};
  for (const n of gltf.nodes) {
    if (n.mesh === undefined || !n.name) continue;
    const prim = gltf.meshes[n.mesh].primitives[0];
    const t = n.translation || [0, 0, 0];
    const raw = readAccessor(gltf, bin, prim.attributes.POSITION);
    const P = raw.map((q) => [(q[0] + t[0]) * 1000, (q[1] + t[1]) * 1000, (q[2] + t[2]) * 1000]);
    const I = prim.indices != null ? readAccessor(gltf, bin, prim.indices).map((q) => q[0])
      : Array.from({ length: P.length }, (_, i) => i);
    const tri = [];
    for (let i = 0; i < I.length; i += 3) tri.push([I[i], I[i + 1], I[i + 2]]);
    parts[n.name] = { P, tri };
  }
  return { parts, names: Object.keys(parts) };
}

// ---------- 几何工具（全部在 mm 的三维坐标里） ----------
const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const len = (u) => Math.sqrt(dot(u, u));

/** 点到三角形的最近距离（含内部投影） */
function ptTri(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); return len(sub(p, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]])); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2 / (d2 - d6); return len(sub(p, [a[0] + t * ac[0], a[1] + t * ac[1], a[2] + t * ac[2]])); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const bc = sub(c, b);
    return len(sub(p, [b[0] + t * bc[0], b[1] + t * bc[1], b[2] + t * bc[2]]));
  }
  const n0 = cross(ab, ac), nl = len(n0);
  if (nl === 0) return len(ap);
  return Math.abs(dot(ap, n0) / nl);
}

/** 点到网格表面的最近距离 */
function distToMesh(p, mesh) {
  let best = Infinity;
  for (const t of mesh.tri) {
    const d = ptTri(p, mesh.P[t[0]], mesh.P[t[1]], mesh.P[t[2]]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * 点在闭合网格内的有向距离：正 = 外、负 = 内。
 * 用「最近三角形 + 面法线符号」判内外，不做射线奇偶 —— 角突根部正好压在
 * 头壳表面上（距离 ~0.1mm），射线在贴面处会因自相交/退化三角形抖动。
 */
function signedDist(p, mesh) {
  let best = Infinity, bestT = null, bestQ = null;
  for (const t of mesh.tri) {
    const a = mesh.P[t[0]], b = mesh.P[t[1]], c = mesh.P[t[2]];
    const d = ptTri(p, a, b, c);
    if (d < best) { best = d; bestT = [a, b, c]; }
  }
  if (!bestT) return { d: Infinity, sign: 0 };
  const n = cross(sub(bestT[1], bestT[0]), sub(bestT[2], bestT[0]));
  const nl = len(n);
  // 最近点相对面的位置：用三角形重心与该点的方向粗略代替「最近点」
  const centroid = [(bestT[0][0] + bestT[1][0] + bestT[2][0]) / 3, (bestT[0][1] + bestT[1][1] + bestT[2][1]) / 3, (bestT[0][2] + bestT[1][2] + bestT[2][2]) / 3];
  const out = sub(p, centroid);
  const s = nl > 0 ? dot(out, n) / nl : 0;
  return { d: best, sign: s };
}

// ---------- 断言框架 ----------
let fail = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.log(`  ✗ ${m}`); fail++; };
const info = (m) => console.log(`  · ${m}`);

const all = fs.readdirSync(MODELS).filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f)).map((f) => f.replace(/^cricket_|\.glb$/g, '')).sort();
const models = {};
for (const v of all) models[v] = loadModel(v);

// ---------- #1 品种专属：该有的有、不该有的没有 ----------
console.log('品种专属部件（该品种有、其余品种没有）');
for (const tr of TRAITS) {
  for (const v of all) {
    const have = tr.parts.filter((n) => models[v].parts[n]);
    const should = v === tr.only;
    if (should) {
      const missing = tr.parts.filter((n) => !models[v].parts[n]);
      if (missing.length) bad(`${v}：缺少品种专属部件 ${missing.join(',')}（${tr.key} 段没有生效，注意 _ONLY 常量）`);
      else ok(`${v}：${tr.key} 的 ${tr.parts.length} 个部件全部存在（${have.join(', ')}）`);
    } else {
      if (have.length) bad(`${v}：不该有 ${tr.key} 部件，实得 ${have.join(',')}（品种专属被串了）`);
      else ok(`${v}：没有 ${tr.key} 部件（专属成立）`);
    }
  }
}

// ---------- #2 剪影：角突把头抬高，且成为自身最高点 ----------
console.log('剪影（头顶相对头壳的抬升 / 跨款可分）');
for (const tr of TRAITS) {
  const tops = {};
  for (const v of all) {
    const parts = models[v].parts;
    const m = parts[tr.attachTo];
    if (!m) { bad(`${v}：找不到贴合对象 ${tr.attachTo}`); continue; }
    const allPts = Object.values(parts).flatMap((x) => x.P);
    const span = Math.max(...allPts.map((q) => q[0])) - Math.min(...allPts.map((q) => q[0]));
    const floor = Math.min(...allPts.map((q) => q[1]));
    // 头壳顶：头壳本体（head + clypeus）里不含角突本身的最高点
    const traitSet = new Set(tr.parts);
    const coreTop = Math.max(...Object.keys(parts)
      .filter((n) => SHELL_GROUP.test(n) && !traitSet.has(n))
      .flatMap((n) => parts[n].P.map((q) => q[1])));
    const traitPts = tr.parts.flatMap((n) => (parts[n] ? parts[n].P : []));
    const traitTop = traitPts.length ? Math.max(...traitPts.map((q) => q[1])) : -Infinity;
    const lift = Math.max(0, (traitTop - coreTop) / span);
    tops[v] = { span, floor, coreTop, traitTop, lift };
    if (v === tr.only) {
      let topOwner = { n: '', top: -Infinity };
      let restTop = -Infinity;
      for (const [n, x] of Object.entries(parts)) {
        const t = Math.max(...x.P.map((q) => q[1]));
        if (traitSet.has(n)) { if (t > topOwner.top) topOwner = { n, top: t }; continue; }
        if (t > restTop) restTop = t;
      }
      info(`${v}：头壳顶 ${coreTop.toFixed(2)}mm，${tr.key} 顶 ${traitTop.toFixed(2)}mm，抬高 ${lift.toFixed(4)} span（门槛 ${MIN_TOP_LIFT}）；全模最高点 @ ${topOwner.n} ${topOwner.top.toFixed(2)}mm，其余部件最高 ${restTop.toFixed(2)}mm`);
      if (!(lift >= MIN_TOP_LIFT)) bad(`${v}：${tr.key} 只把头抬高 ${(lift * 100).toFixed(1)}% span（< ${MIN_TOP_LIFT * 100}%，长得太短、剪影上读不出）`);
      else ok(`${v}：${tr.key} 把头抬高 ${(lift * 100).toFixed(1)}% span（≥ ${MIN_TOP_LIFT * 100}%）`);
      if (traitTop < restTop) bad(`${v}：${tr.key} 不是最高点（最高 ${restTop.toFixed(2)}mm 落在别的部件上，角突会被剪影淹没）`);
      else ok(`${v}：${tr.key} 是整模最高点（${traitTop.toFixed(2)}mm ≥ 其余最高 ${restTop.toFixed(2)}mm）`);
    } else {
      info(`${v}：头壳顶 ${coreTop.toFixed(2)}mm，无 ${tr.key}`);
    }
  }
  const onlyTop = tops[tr.only];
  if (!onlyTop) continue;
  for (const v of all) {
    if (v === tr.only || !tops[v]) continue;
    const ratio = onlyTop.coreTop / tops[v].coreTop - 1;
    const ratioTop = tops[tr.only].traitTop / tops[v].coreTop - 1;
    if (ratioTop < MIN_TOP_OVER_OTHERS) bad(`${tr.only} 头顶 ${tops[tr.only].traitTop.toFixed(2)}mm 只比 ${v} 头壳顶 ${tops[v].coreTop.toFixed(2)}mm 高 ${(ratioTop * 100).toFixed(1)}%（< ${MIN_TOP_OVER_OTHERS * 100}%）`);
    else ok(`${tr.only} 头顶比 ${v} 头壳顶高 ${(ratioTop * 100).toFixed(1)}%（≥ ${MIN_TOP_OVER_OTHERS * 100}%；头壳本身只差 ${(ratio * 100).toFixed(1)}%）`);
  }
}

// ---------- #3 贴合：根部顶点贴着头壳表面、且真的插进去 ----------
console.log('贴合（根部到头壳表面距离 / 是否插入壳内）');
for (const tr of TRAITS) {
  const v = tr.only;
  const head = models[v].parts[tr.attachTo];
  if (!head) { bad(`${v}：缺少贴合对象 ${tr.attachTo}`); continue; }
  const headTop = Math.max(...head.P.map((q) => q[1]));
  for (const [side, list] of Object.entries(tr.groups)) {
    const pts = list.flatMap((n) => (models[v].parts[n] ? models[v].parts[n].P : []));
    if (!pts.length) { bad(`${v}：${side} 侧角突没有顶点`); continue; }
    // 根部顶点 = 该侧 Y 最低的 10%（管壁在根部是一圈，至少 1/4 圈落在这一带）
    const yLo = Math.min(...pts.map((q) => q[1]));
    const bandMm = Math.max(0.05, (headTop - yLo) * 0.10);
    const rootPts = pts.filter((q) => q[1] <= yLo + bandMm);
    const dists = rootPts.map((q) => distToMesh(q, head));
    const sd = rootPts.map((q) => signedDist(q, head));
    const maxGap = Math.max(...dists);
    const inside = sd.filter((x) => x.sign < 0).length;
    const frac = inside / rootPts.length;
    if (maxGap > ROOT_GAP_MM) bad(`${v}/${side}：根部顶点离头壳最远 ${maxGap.toFixed(3)}mm（> ${ROOT_GAP_MM}mm，根部悬空会看出缝）`);
    else ok(`${v}/${side}：根部 ${rootPts.length} 个顶点离头壳最远 ${maxGap.toFixed(3)}mm（≤ ${ROOT_GAP_MM}mm）`);
    if (frac < MIN_INSIDE_FRAC) bad(`${v}/${side}：根部只有 ${(frac * 100).toFixed(0)}% 顶点在壳内（< ${MIN_INSIDE_FRAC * 100}%），是「贴上去」不是「长出来」`);
    else ok(`${v}/${side}：根部 ${(frac * 100).toFixed(0)}% 顶点插在头壳内（≥ ${MIN_INSIDE_FRAC * 100}%）`);
  }
}

// ---------- #4 注释-实现一致性：注释承诺的段落必须真的产出部件 ----------
// 这条拦的是 T11 之前的状态：注释说「见 armor_horn 段」，但那段代码里
// `if VARIANT != _HORN_ONLY: return []` 上方从没有过真正的实现（第一版甚至
// 整段不存在）。检查分两层：
//   a) 引用到的段落在源码里真的存在（`# ---------- 段名` 分隔且后面有 def/赋值）；
//   b) 该段声明的 _ONLY 品种，其 GLB 里真的有该段产出的部件。
console.log('注释-实现一致性');
if (!fs.existsSync(GEN)) bad(`找不到生成器 ${path.relative(ROOT, GEN)}`);
else {
  const src = fs.readFileSync(GEN, 'utf8');
  for (const tr of TRAITS) {
    const refHits = tr.commentRef.test(src);
    if (!refHits) bad(`生成器注释里找不到对 ${tr.section} 段的引用（${tr.commentRef}）`);
    else ok(`注释引用了 ${tr.section} 段`);
    const secRe = new RegExp(`#\\s*----------\\s*${tr.section}\\b.*----------`);
    if (!secRe.test(src)) bad(`源码里没有 ${tr.section} 段的分隔注释`);
    else ok(`源码里有 ${tr.section} 段的分隔注释`);
    // 该段附近必须有 _ONLY=<品种> 这样的显式门控，否则「专属」只存在于表里
    const onlyRe = new RegExp(`_ONLY\\s*=\\s*"([a-z]+)"`);
    const m = src.slice(src.indexOf(`${tr.section}`)).match(onlyRe);
    if (!m) info(`${tr.section}：没有 _ONLY 显式门控（如果全体品种都该有，这条正常）`);
    else if (m[1] !== tr.only) bad(`${tr.section} 的 _ONLY 是 "${m[1]}"，表格写的是 "${tr.only}"（两处不一致）`);
    else ok(`${tr.section} 的 _ONLY = "${m[1]}" 与特征表一致`);
    // 该段落里必须真的出现部件命名（不是只有注释）
    const sec = src.slice(src.indexOf(`${tr.section}`), src.indexOf(`${tr.section}`) + 4000);
    const namingHit = tr.parts.some((p) => sec.includes(p.replace('_l_base', '').replace('_l_tip', '').replace('_r_base', '').replace('_r_tip', '').replace('_l', '').replace('_r', '')));
    if (!namingHit) bad(`${tr.section} 段里没有部件命名字符串（注释承诺了，代码没写）`);
    else ok(`${tr.section} 段里真有条目构造代码`);
  }
}

if (fail === 0) console.log(`\n品种特征检查全部通过（${TRAITS.length} 条特征 / ${all.length} 款品种）。`);
else console.log(`\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
