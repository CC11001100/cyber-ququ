// 校验模型里左右成对的部件是否严格镜像对称。
//
// 坐标系（实测确认，见 gen_cricket.py 顶部注释）：
//   GLB X = sculta x（头尾长轴），GLB Y = sculta z（高度），GLB Z = −sculta y（侧向）
// 所以"关于体中线 y=0 镜像"在 GLB 里表现为：Z 的 min/max 互换并取负，
// X（前后）与 Y（高度）的区间完全相同。
//
// 对称是这批模型的硬要求：左右不一致会让动画里两腿摆幅看起来不同，
// 眼睛也会立刻觉得"歪"。tspur/claw 这类小部件最容易漏，因为它们的
// 端点是在算式里逐项乘 side 拼出来的——只要有一个轴向分量没跟着翻就歪。
//
// 用法：node scripts/check-mirror.mjs [--tol 0.001] [名字正则...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { readGltfPartBounds, gltfNodeNames } from './lib/gltf-bounds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
let tol = 0.001; // 米，即 1mm
const pats = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--tol') { tol = parseFloat(argv[++i]); continue; }
  pats.push(new RegExp(argv[i]));
}
// T11 追加 horn_：一对甲质角突是逐段乘 side 拼出来的（根部/外张/后倒三个
// 偏移都带 side），漏翻任一项就会左右歪 —— 属于最容易歪的部件类型。
const defaultPats = [/^(tspur|claw)_/, /^eye_/, /^spur_hind_/, /^antbase_/, /^horn_/];
const usePats = pats.length ? pats : defaultPats;

// 品种列表从 assets/models 目录自动发现：新增品种不应需要手改这个文件。
// （曾经写死 ['tiger','assassin']，加第三款后静默漏检。）
const MODELS_DIR = path.join(ROOT, 'assets/models');
const SPECIES = fs
  .readdirSync(MODELS_DIR)
  .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
  .map((f) => f.replace(/^cricket_|\.glb$/g, ''))
  .sort();
let totalBad = 0;
let totalPairs = 0;

for (const sp of SPECIES) {
  const file = path.join(ROOT, 'assets/models', `cricket_${sp}.glb`);
  const buf = fs.readFileSync(file);
  const names = [...gltfNodeNames(buf)];
  const target = names.filter((n) => usePats.some((p) => p.test(n)));
  const b = readGltfPartBounds(buf, target);

  let pairs = 0;
  let bad = 0;
  for (const nm of target) {
    if (!/_l(?=_|$)/.test(nm)) continue;
    const r = nm.replace(/_l(?=_|$)/, '_r');
    if (!(r in b)) { console.log(`  ! ${nm} 没有配对 ${r}`); continue; }
    const A = b[nm];
    const B = b[r];
    pairs++;
    totalPairs++;
    // Z（侧向）：镜像后区间互为相反数（min ↔ −max）
    const dz = Math.max(Math.abs(A.min[2] + B.max[2]), Math.abs(A.max[2] + B.min[2]));
    // X（前后）与 Y（高度）：区间应完全相同
    const dx = Math.max(Math.abs(A.min[0] - B.min[0]), Math.abs(A.max[0] - B.max[0]));
    const dy = Math.max(Math.abs(A.min[1] - B.min[1]), Math.abs(A.max[1] - B.max[1]));
    if (dz > tol || dx > tol || dy > tol) {
      bad++;
      totalBad++;
      console.log(
        `  ✗ [${sp}] ${nm} / ${r}: 侧向差 ${dz.toFixed(6)}m，前后差 ${dx.toFixed(6)}m，高度差 ${dy.toFixed(6)}m`
      );
    }
  }
  console.log(`[${sp}] 匹配 ${target.length} 个部件，配对 ${pairs}，异常 ${bad}`);
}

if (totalPairs === 0) {
  console.error('没有找到任何左右配对部件——正则可能写错了');
  process.exit(2);
}
if (totalBad > 0) {
  console.error(`\n镜像对称检查失败：${totalBad}/${totalPairs} 对超出容差 ${tol}m`);
  process.exit(1);
}
console.log(`\n镜像对称检查通过：${totalPairs} 对全部在容差 ${tol}m 内`);
