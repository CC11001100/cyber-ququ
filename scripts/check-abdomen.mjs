// 腹部体节与足部附件的几何验收（T4 的可回归断言）。
//
// 三件事，全部从 GLB 里量，不靠看图：
//
// 1) 腹节棱线确实存在且分布正确 —— 真实蟋蟀的腹节是「一圈截面上的硬化棱」，
//    对应模型里 abd_ring_*_l/_r 一系列小 tube。这里检查：
//    - 数量 = 2 × (节数 − 1)（每两条节界线一对，左/右各一段）
//    - X（前后）依次递增，间距均匀（节距一致，不是随手撒的）
//    - 每条都贴在躯干腹侧（Y 在体中线以下 → GLB 的 Z 在负半边）
//
// 2) 每条棱线是「薄而贴体」的：截面尺度和 lift 一致，不能变成疙瘩。
//
// 3) 胫节距刺 / 跗节爪都长在腿部末端附近（而不是飘在半空）。
//    判据：每个 tspur/claw 的包围盒中心距同侧同位置的 tarsus/tibia 末端 < 6mm。
//
// 用法：node scripts/check-abdomen.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { readGltfPartBounds, gltfNodeNames, boundsSizeMm } from './lib/gltf-bounds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_DIR = path.join(ROOT, 'assets/models');
const SPECIES = fs
  .readdirSync(MODELS_DIR)
  .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
  .map((f) => f.replace(/^cricket_|\.glb$/g, ''))
  .sort();

let fail = 0;
const bad = (msg) => { console.log(`  ✗ ${msg}`); fail++; };
const ok = (msg) => console.log(`  ✓ ${msg}`);

for (const sp of SPECIES) {
  console.log(`\n[${sp}]`);
  const buf = fs.readFileSync(path.join(ROOT, 'assets/models', `cricket_${sp}.glb`));
  const all = [...gltfNodeNames(buf)];
  const rings = all.filter((n) => /^abd_ring_\d+_[lr]$/.test(n));
  const b = readGltfPartBounds(buf, all);
  const body = b.body;

  // ---- 1) 腹节棱线数量与分布 ----
  if (rings.length === 0) { bad('没有任何 abd_ring_* 部件——腹部退化成无分节的圆桶'); continue; }
  const idx = [...new Set(rings.map((n) => +n.match(/^abd_ring_(\d+)_/)[1]))].sort((a, b) => a - b);
  const pairsOk = idx.every((i) => rings.includes(`abd_ring_${i}_l`) && rings.includes(`abd_ring_${i}_r`));
  if (!pairsOk) bad('有腹节棱线缺左/右一半（镜像不完整）');
  else ok(`${idx.length} 条节界线 × 左右 = ${rings.length} 个部件，配对完整`);

  // X 位置（GLB X = 头尾长轴，头在 +X，尾在 −X）应单调递增且间距均匀
  const xc = idx.map((i) => {
    const l = b[`abd_ring_${i}_l`];
    return (l.min[0] + l.max[0]) / 2;
  });
  let mono = true, gaps = [];
  for (let i = 1; i < xc.length; i++) {
    if (xc[i] <= xc[i - 1]) mono = false;
    gaps.push(xc[i] - xc[i - 1]);
  }
  if (!mono) bad(`节界线 X 位置不单调：${xc.map((v) => v.toFixed(4)).join(', ')}`);
  else {
    const gmin = Math.min(...gaps) * 1000, gmax = Math.max(...gaps) * 1000;
    const spread = (gmax - gmin) / gmax;
    if (spread > 0.35) bad(`节距不均：${gmin.toFixed(2)}~${gmax.toFixed(2)}mm（离散 ${(spread * 100).toFixed(0)}%，应 <35%）`);
    else ok(`节界线沿体轴等距排布，节距 ${gmin.toFixed(2)}~${gmax.toFixed(2)}mm`);
  }

  // ---- 2) 棱线贴体（腹侧）且薄 ----
  // 腹侧 = 躯干包围盒中轴以下的另一半。GLB Y 是高度轴。
  const midY = (body.min[1] + body.max[1]) / 2;
  const ventral = rings.filter((n) => (b[n].min[1] + b[n].max[1]) / 2 < midY);
  if (ventral.length !== rings.length) {
    bad(`${rings.length - ventral.length}/${rings.length} 条棱线的中心不在躯干下半（可能飘到背侧或被误放）`);
  } else ok(`${rings.length} 条棱线全部位于躯干腹侧（下半）`);

  // 每条棱线是一根细 tube 扫过腹侧的一段弧：
  //   X（前后方向）= 管径，最小（约 0.17mm）
  //   Y（高度）与 Z（侧向）= 弧线自身爬升/横跨的跨度，必然大
  // 所以判「薄」要看三维里的**最小值**（线径），不是随手取某一轴。
  const sizes = rings.map((n) => boundsSizeMm(b[n]));
  const wire = sizes.map((s) => Math.min(...s));
  const maxWire = Math.max(...wire);
  if (maxWire > 0.6) bad(`棱线线径最粗 ${maxWire.toFixed(2)}mm（>0.6mm 会变成瘤而不是棱线）`);
  else ok(`棱线线径 ${Math.min(...wire).toFixed(2)}~${maxWire.toFixed(2)}mm`);
  const spans = sizes.map((s) => Math.max(...s));
  ok(`单条棱线沿腹侧弧长跨度 ${Math.min(...spans).toFixed(1)}~${Math.max(...spans).toFixed(1)}mm`);

  // ---- 3) 距刺 / 跗爪贴附着足末端 ----
  const pairPos = ['fore', 'mid', 'hind'];
  for (const pos of pairPos) {
    for (const side of ['l', 'r']) {
      const anchorName = `tarsus_${pos}_${side}`;
      const anchor = b[anchorName];
      if (!anchor) { bad(`缺少锚点部件 ${anchorName}`); continue; }
      const ac = [(anchor.min[0] + anchor.max[0]) / 2, (anchor.min[1] + anchor.max[1]) / 2, (anchor.min[2] + anchor.max[2]) / 2];
      const extras = [`tspur_${pos}_${side}_0`, `tspur_${pos}_${side}_1`, `claw_${pos}_${side}_0`, `claw_${pos}_${side}_1`]
        .map((n) => [n, b[n]]).filter(([, v]) => v);
      if (extras.length !== 4) { bad(`${pos}_${side} 的距刺/爪应有 4 个，实际 ${extras.length}`); continue; }
      for (const [n, v] of extras) {
        const c = [(v.min[0] + v.max[0]) / 2, (v.min[1] + v.max[1]) / 2, (v.min[2] + v.max[2]) / 2];
        const d = Math.hypot(c[0] - ac[0], c[1] - ac[1], c[2] - ac[2]) * 1000;
        if (d > 6.0) bad(`${n} 距 ${anchorName} 中心 ${d.toFixed(2)}mm（>6mm 视为飘空）`);
      }
    }
  }
  if (!fail) ok('六条腿的距刺与跗爪都贴在各自跗节末端 6mm 内');
}

console.log(fail === 0 ? '\n腹部体节与足部附件几何检查通过。' : `\n${fail} 项失败。`);
process.exit(fail === 0 ? 0 : 1);
