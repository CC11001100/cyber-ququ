// 模型几何变异检测：每款 GLB 出一份体检报告，任何一项越界就退出码非 0。
//
// 为什么要这个脚本：sculta eval --strict 只保证**每个部件自己**是水密 manifold，
// 它看不见"部件之间"的问题。真正会毁掉画面的几类错误都落在部件之间：
//
//   1) 关节脱离（detached）：本应相连的两段分开了 —— 改了缩放/偏移后最
//      常见的翻车（实测把 head 抬高 9mm，头与颈膜整段断开，strict 依然全绿）。
//   2) 重叠（overlap）：两个本不该相交的部件相互穿插（翅盖埋进背板之类）。
//   3) 退化（degenerate）：部件几何尺寸接近 0（某个乘法写错，部件缩成一点）。
//   4) 整体尺度（scale）：整只虫子的大小超出合理区间（缩放系数写错一级）。
//
// ── 为什么脱离只查「关节对」而不是"随便两个部件" ──
// 通用检测注定出假阳性：触角尖端、跗爪、尾须末端按设计就拉开几毫米，它们
// 没有"必须贴住谁"的义务。而在另一头，通用检测又会漏：前面实测发现 head
// 抬高后与 neck 的盒间隙 3.06mm 已经断开，但 head 与触角（从头顶向外伸出、
// 包围盒很长）的盒恰好还相交 → "最近邻"口径报 0mm，把头已经飞了的事实吞掉。
// 所以判据必须建立在**拓扑契约**上：哪儿该连着、连的是什么，写成一张表。
//
// ── 为什么重叠看顶点、脱离看包围盒 ──
// 重叠：腹节棱线（abd_ring_*）是一根细 tube 扫过一段弧，轴对齐包围盒几乎盖住
// 整段弧，左右两段弧的盒必然 100% 相交，但真实几何只是两条细线，一点不挨着。
// 用盒判重叠会被 151 个部件里成片的假阳性淹没（实测如此）。所以读真实顶点，
// 看 A 的点有多少比例落进 B 的收缩盒里。
// 脱离：反过来，顶点最近距离会被"两个部件的点刚好擦过"骗到（实测报出
// 393~500mm 的荒谬间隙）。关节之间是否连上，看包围盒贴近更稳。
//
// 用法：
//   node scripts/model-check.mjs            # 全部品种，仅输出报告
//   node scripts/model-check.mjs --strict   # 有任何 FAIL 即退出码 1（npm test 用）
//   node scripts/model-check.mjs tiger      # 只查一款
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { readGltfPartBounds, boundsSizeMm, gltfNodeNames } from './lib/gltf-bounds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_DIR = path.join(ROOT, 'assets/models');

const argv = process.argv.slice(2);
const strict = argv.includes('--strict');
const only = argv.filter((a) => !a.startsWith('--'));

const jointGapMm = 1.0;   // 关节对包围盒间隙超过这个 → 视为断开
const cerciGapMm = 4.0;   // 尾须根部与躯干尾端的容差（尾须从腹末伸出，起点按
                          // 体长缩放的腹末 x=-20.6 对齐；但 cer 的 y 落在 1.35mm
                          // 而体侧半宽在同类品种上更宽/更窄，包围盒口径会留出
                          // 小缝。3.15mm 实测发生在最窄的 ironfrost 上，不是断裂）
const tinyMm = 0.05;      // 任一轴小于这个 → 视为退化
const buriedFrac = 0.70;  // A 的采样点里超过这个比例落进 B 的收缩盒 → 严重重叠
const shrink = 0.45;      // 收缩盒系数（容忍包围盒之外的真实几何凸起）
// 整只虫子的 X 跨越（含向外伸出的触角与尾须，按品种差异很大）：
// 实测 tiger 65 / assassin 80 / ironfrost 60mm
const lengthMm = [45, 100];

// ── 拓扑契约：必须相连的关节对 ──
// 这张表是人类知识，不是自动推导出来的：脚本能看出"两块几何离得远"，
// 但没法知道"它们本来该不该连"。所以维护在这里，建模拓扑变了就同步改。
// 每项 [A, B] 表示 A 与 B 之间必须有接触（包围盒相交或间隙 ≤ jointGapMm）。
const JOINT_PAIRS = [
  ['head', 'neck'],        // 头 ↔ 颈膜
  ['neck', 'pronotum'],    // 颈膜 ↔ 前胸背板
  ['pronotum', 'body'],    // 前胸背板 ↔ 躯干
  ['head', 'eye_l'],
  ['head', 'eye_r'],
  ['head', 'clypeus'],
];
for (const pos of ['fore', 'mid', 'hind']) {
  for (const side of ['l', 'r']) {
    // 每条腿自成一串：股节接胫节、胫节接跗节、跗节接双爪与距刺
    JOINT_PAIRS.push([`femur_${pos}_${side}_d`, `tibia_${pos}_${side}_a`]);
    JOINT_PAIRS.push([`tibia_${pos}_${side}_e`, `tarsus_${pos}_${side}`]);
    JOINT_PAIRS.push([`tarsus_${pos}_${side}`, `claw_${pos}_${side}_0`]);
    JOINT_PAIRS.push([`tarsus_${pos}_${side}`, `claw_${pos}_${side}_1`]);
    JOINT_PAIRS.push([`tibia_${pos}_${side}_e`, `tspur_${pos}_${side}_0`]);
  }
}
// 躯干 ↔ 尾须：尾须从腹末伸出，单独用较大容差（见 cerciGapMm）
const CERCI_PAIRS = [['body', 'cer_l_0'], ['body', 'cer_r_0']];

// ── 品种专属关节（可选契约）──
// T11 甲质角突只有 ironfrost 有，所以不能进 JOINT_PAIRS：那会让 tiger/assassin
// 因为「契约部件不存在」直接 FAIL。这里的语义是**条件契约**，按「侧」整组判：
//   · 该侧部件一个都没有 → 这个品种不带该特征，跳过（「该不该有」由
//     check-species-trait 的 #1 负责，这里只管几何有没有毛病）；
//   · 该侧**部分**存在（假想中的半截生成）→ FAIL，比"没有"更糟；
//   · 该侧完整 → 逐段查 anchor↔base、base↔tip 的间隙。
// 把两侧都列出来而不是只写 anchor↔base：漏生成一侧的空数组是 `[]`，
// 若只看 anchor 那对，`head` 永远存在，半截判定永远不会触发。
const FEATURE_JOINTS = [
  // 角突：每侧 base→tip 一串，根部接 head
  { anchor: 'head', sides: { l: ['horn_l_base', 'horn_l_tip'], r: ['horn_r_base', 'horn_r_tip'] } },
];

const all = fs
  .readdirSync(MODELS_DIR)
  .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
  .map((f) => f.replace(/^cricket_|\.glb$/g, ''))
  .sort();

// 参数可以是品种名，也可以是任意 .glb 路径。后者的用途只有一个：变异测试
// （把 head 推远 / 部件缩成一点，再拿同一个检查器跑，确认它真的会报错）。
// 少了这条路，变异验证就只能靠肉眼，等于没验「检查器有效」。
const targets = [];
for (const a of only) {
  if (a.endsWith('.glb') || a.endsWith('.GLB')) {
    const p = path.isAbsolute(a) ? a : path.resolve(ROOT, a);
    if (!fs.existsSync(p)) {
      console.error(`模型文件不存在：${a}`);
      process.exit(2);
    }
    targets.push({ label: path.basename(p, '.glb'), file: p });
  } else {
    if (!all.includes(a)) {
      console.error(`没有匹配的模型（可选：${all.join(', ')}）`);
      process.exit(2);
    }
    targets.push({ label: a, file: path.join(MODELS_DIR, `cricket_${a}.glb`) });
  }
}
if (targets.length === 0) {
  for (const s of all) targets.push({ label: s, file: path.join(MODELS_DIR, `cricket_${s}.glb`) });
}

function parseGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
  let p = 20 + jsonLen;
  const binLen = buf.readUInt32LE(p);
  const bin = buf.subarray(p + 8, p + 8 + binLen);
  return { gltf, bin };
}

function readPositions(gltf, bin, accIndex) {
  const acc = gltf.accessors[accIndex];
  const bv = gltf.bufferViews[acc.bufferView];
  const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || 12;
  const out = [];
  for (let i = 0; i < acc.count; i++) {
    const o = off + i * stride;
    out.push([bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]);
  }
  return out;
}

function nodeMatrix(n) {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const r = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
const applyM = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

const boxDist = (a, b) => {
  let s = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.max(0, Math.max(a.min[i] - b.max[i], b.min[i] - a.max[i]));
    s += d * d;
  }
  return Math.sqrt(s);
};
const boxVol = (b) =>
  Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
const insideShrunk = (b, p, k) =>
  p[0] > b.min[0] + (b.max[0] - b.min[0]) * k &&
  p[0] < b.max[0] - (b.max[0] - b.min[0]) * k &&
  p[1] > b.min[1] + (b.max[1] - b.min[1]) * k &&
  p[1] < b.max[1] - (b.max[1] - b.min[1]) * k &&
  p[2] > b.min[2] + (b.max[2] - b.min[2]) * k &&
  p[2] < b.max[2] - (b.max[2] - b.min[2]) * k;

let anyFail = false;
for (const { label: sp, file } of targets) {
  const buf = fs.readFileSync(file);
  const { gltf, bin } = parseGlb(buf);
  const names = [...gltfNodeNames(buf)].filter(Boolean);
  const bounds = readGltfPartBounds(buf, names);

  // 三角面数（浏览器端同一口径：index ? index.count/3 : position.count/3）
  let tris = 0;
  for (const m of gltf.meshes || []) {
    for (const p of m.primitives || []) {
      const acc = gltf.accessors[p.indices ?? p.attributes?.POSITION];
      if (acc) tris += (acc.count || 0) / 3;
    }
  }

  // 顶点云：每部件最多 40 点（按步长抽样）
  const clouds = {};
  const sampling = (n) => {
    if (clouds[n.name]) return clouds[n.name];
    const prim = gltf.meshes[n.mesh].primitives[0];
    const pos = readPositions(gltf, bin, prim.attributes.POSITION);
    const M = nodeMatrix(n);
    const step = Math.max(1, Math.floor(pos.length / 40));
    const pts = [];
    for (let i = 0; i < pos.length; i += step) pts.push(applyM(M, pos[i]));
    return (clouds[n.name] = pts);
  };
  for (const n of gltf.nodes) if (n.name && n.mesh !== undefined) sampling(n);

  const report = [];
  const notes = [];
  const fail = (msg) => { report.push(`✗ ${msg}`); anyFail = true; };

  // ---- 1) 退化 ----
  const degenerate = names.filter((n) => Math.min(...boundsSizeMm(bounds[n])) < tinyMm);
  if (degenerate.length) fail(`退化部件 ${degenerate.length} 个（任一轴 <${tinyMm}mm）：${degenerate.slice(0, 5).join(', ')}`);

  // ---- 2) 关节脱离（拓扑契约）----
  let worstJoint = { mm: 0, pair: '无', missing: [] };
  for (const [a, b] of JOINT_PAIRS) {
    if (!bounds[a] || !bounds[b]) {
      // 缺部件本身就是错：契约指向的部件不存在（比如改名/漏生成）
      worstJoint.missing.push(`${a}或${b}`);
      continue;
    }
    const gapMm = Math.min(boxDist(bounds[a], bounds[b]) * 1000, 9999);
    if (gapMm > worstJoint.mm) worstJoint = { mm: gapMm, pair: `${a}↔${b}`, missing: worstJoint.missing };
    if (gapMm > jointGapMm) fail(`关节断开 ${(gapMm).toFixed(2)}mm：${a} ↔ ${b}（阈值 ${jointGapMm}mm）`);
  }
  if (worstJoint.missing.length) fail(`契约部件不存在：${worstJoint.missing.slice(0, 6).join(', ')}`);

  // 尾须对单独判（容差更宽）
  for (const [a, b] of CERCI_PAIRS) {
    if (!bounds[a] || !bounds[b]) { fail(`契约部件不存在：${a} 或 ${b}`); continue; }
    const gapMm = boxDist(bounds[a], bounds[b]) * 1000;
    if (gapMm > cerciGapMm) fail(`尾须脱离 ${gapMm.toFixed(2)}mm：${a} ↔ ${b}（阈值 ${cerciGapMm}mm）`);
    if (gapMm > worstJoint.mm) worstJoint = { mm: gapMm, pair: `${a}↔${b}（尾须族）`, missing: worstJoint.missing };
  }

  // ---- 2b) 品种专属关节（条件契约）----
  // 按「侧」整组判：该侧一个都没有 = 这个品种不带该特征，合法跳过；
  // 该侧部分存在 = 半截生成（只漏了一条角突），FAIL；完整则逐段查间隙。
  let featureSides = 0;
  for (const f of FEATURE_JOINTS) {
    for (const [side, list] of Object.entries(f.sides)) {
      const present = list.filter((n) => bounds[n]);
      if (present.length === 0) continue; // 该侧没有这条特征
      featureSides++;
      if (present.length !== list.length) {
        const miss = list.filter((n) => !bounds[n]);
        fail(`专属部件 ${side} 侧只生成了一部分：缺 ${miss.join(',')}（同侧其余 ${present.join(',')} 存在）`);
        continue;
      }
      // 根部接 anchor + 同侧相邻段依次相接
      const chain = [[f.anchor, list[0]]];
      for (let i = 1; i < list.length; i++) chain.push([list[i - 1], list[i]]);
      for (const [a, b] of chain) {
        if (!bounds[a] || !bounds[b]) { fail(`专属关节缺端：${a} ↔ ${b}`); continue; }
        const gapMm = Math.min(boxDist(bounds[a], bounds[b]) * 1000, 9999);
        if (gapMm > jointGapMm) fail(`专属关节断开 ${gapMm.toFixed(2)}mm：${a} ↔ ${b}（阈值 ${jointGapMm}mm）`);
        if (gapMm > worstJoint.mm) worstJoint = { mm: gapMm, pair: `${a}↔${b}（专属）`, missing: worstJoint.missing };
      }
    }
  }
  if (featureSides) notes.push(`品种专属关节 ${featureSides} 侧 / ${FEATURE_JOINTS.length} 条特征`);

  // ---- 3) 重叠（顶点落进对方收缩盒）----
  // 快筛：包围盒交叠体积占较小者 >40% 才做点云判定
  let worstFrac = 0, worstPair = '';
  const suspects = [];
  for (let i = 0; i < names.length; i++) {
    const A = bounds[names[i]], vA = boxVol(A);
    for (let j = i + 1; j < names.length; j++) {
      const B = bounds[names[j]];
      if (boxDist(A, B) > 0) continue;
      const iv =
        Math.max(0, Math.min(A.max[0], B.max[0]) - Math.max(A.min[0], B.min[0])) *
        Math.max(0, Math.min(A.max[1], B.max[1]) - Math.max(A.min[1], B.min[1])) *
        Math.max(0, Math.min(A.max[2], B.max[2]) - Math.max(A.min[2], B.min[2]));
      if (iv / Math.min(vA, boxVol(B) || 1) < 0.40) continue;
      suspects.push([names[i], names[j], A, B]);
    }
  }
  for (const [na, nb, A, B] of suspects) {
    const ca = clouds[na], cb = clouds[nb];
    if (!ca || !cb) continue;
    const fa = ca.filter((p) => insideShrunk(B, p, shrink)).length / ca.length;
    const fb = cb.filter((p) => insideShrunk(A, p, shrink)).length / cb.length;
    const frac = Math.max(fa, fb);
    if (frac > worstFrac) { worstFrac = frac; worstPair = `${na} ∩ ${nb}`; }
  }
  if (worstFrac > buriedFrac) fail(`严重重叠 ${(worstFrac * 100).toFixed(1)}%（${worstPair}，阈值 ${(buriedFrac * 100).toFixed(0)}%）`);

  // ---- 4) 整体尺度 ----
  const gx = Math.max(...names.map((n) => bounds[n].max[0])) - Math.min(...names.map((n) => bounds[n].min[0]));
  const lenMm = gx * 1000;
  if (lenMm < lengthMm[0] || lenMm > lengthMm[1]) fail(`整体长度 ${lenMm.toFixed(1)}mm 不在 ${lengthMm[0]}~${lengthMm[1]}mm`);

  const ok = report.length === 0;
  console.log(`\n[${sp}] ${ok ? 'PASS' : 'FAIL'}  部件 ${names.length}  三角面 ${tris}  整体长 ${lenMm.toFixed(1)}mm`);
  console.log(`  最紧关节间隙 ${worstJoint.mm.toFixed(2)}mm（最大者：${worstJoint.pair}，阈值 ${jointGapMm}mm）`);
  console.log(`  最严重重叠 ${(worstFrac * 100).toFixed(1)}%（${worstPair || '无'}，阈值 ${(buriedFrac * 100).toFixed(0)}%）`);
  console.log(`  退化部件 ${degenerate.length}`);
  for (const r of report) console.log(`  ${r}`);
  for (const n of notes) console.log(`  · ${n}`);
}

console.log(anyFail ? '\n模型几何检查有失败项。' : `\n模型几何检查通过（${targets.length} 款）。`);
// 注意：默认（无 --strict）也返回非 0，因为验收标准要求"失败会退出码非 0"；
// --strict 只是显式声明意图，二者行为一致，保留该参数是为了将来放宽输出。
process.exit(anyFail ? 1 : 0);
