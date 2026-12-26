// 平衡性回归：难度矩阵（每格 20 局，固定种子集合），验证：
//  1) 高难度对低难度胜率 > 80%
//  2) 同难度镜像 35%~65%
//  3) 同配置交换 A/B 后胜率仍接近 50%（无系统性先手偏差）
import { Fight } from '../src/fight.mjs';
import { SIM_DT } from '../src/config.mjs';

const DIFFS = ['easy', 'normal', 'hard'];
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

function play(seed, diffA, diffB, variantA = 'tiger', variantB = 'assassin') {
  let t = 0;
  const f = new Fight({ now: 0, seed, countdownMs: 500, variantA, variantB, controllers: { A: { kind: 'ai', difficulty: diffA }, B: { kind: 'ai', difficulty: diffB } } });
  let steps = 0;
  while (f.state !== 'finished' && steps < 120 * 90) {
    f.step(SIM_DT, (t += SIM_DT * 1000));
    steps += 1;
  }
  return f;
}

let failures = 0;
const rows = [];
for (const a of DIFFS) {
  for (const b of DIFFS) {
    let winsA = 0;
    const reasons = {};
    for (const seed of SEEDS) {
      const f = play(seed, a, b);
      if (f.winner === 'A') winsA += 1;
      reasons[f.reason] = (reasons[f.reason] || 0) + 1;
    }
    const pct = Math.round((winsA / SEEDS.length) * 100);
    rows.push({ A: a, B: b, aWinPct: pct, reasons: Object.entries(reasons).map(([k, v]) => `${k}:${v}`).join(' ') });
  }
}
console.table(rows);

for (const a of DIFFS) {
  for (const b of DIFFS) {
    const row = rows.find((r) => r.A === a && r.B === b);
    const idx = DIFFS.indexOf(a) - DIFFS.indexOf(b);
    if (idx > 0 && row.aWinPct < 80) {
      console.log(`✗ 难度 ${a} 对 ${b} 胜率只有 ${row.aWinPct}%（期望 ≥80%）`);
      failures += 1;
    }
    if (idx < 0 && row.aWinPct > 20) {
      console.log(`✗ 难度 ${a} 对 ${b} 胜率 ${row.aWinPct}%（期望 ≤20%）`);
      failures += 1;
    }
    if (idx === 0 && (row.aWinPct < 35 || row.aWinPct > 65)) {
      console.log(`✗ 同难度 ${a} 胜率 ${row.aWinPct}%（期望 35%~65%）`);
      failures += 1;
    }
  }
}

// 交换 A/B 变体后应仍接近 50%
// 三款品种的两两交换都要验：单对交换通过只证明这一对的先手偏差为零，
// 新增品种可能自带系统性优势（比如更抗顶就更容易靠时间耗尽判胜）。
const PAIRS = [['tiger', 'assassin'], ['tiger', 'ironfrost'], ['assassin', 'ironfrost']];
for (const d of ['normal', 'hard']) {
  for (const [va, vb] of PAIRS) {
    let aWins = 0;
    let n = 0;
    for (const seed of SEEDS) {
      for (const swap of [false, true]) {
        const f = play(seed, d, d, swap ? vb : va, swap ? va : vb);
        if (f.winner === 'A') aWins += 1;
        n += 1;
      }
    }
    const pct = Math.round((aWins / n) * 100);
    console.log(`A 侧胜率（${d} 难度，${va}↔${vb} 交换）：${pct}%`);
    if (pct < 35 || pct > 65) {
      console.log(`✗ 存在系统性偏差：${d} 难度 ${va}↔${vb} 交换后 A 胜率 ${pct}%`);
      failures += 1;
    }
  }
}

console.log(failures === 0 ? '\n平衡性回归通过。' : `\n${failures} 项平衡性检查失败。`);
process.exit(failures === 0 ? 0 : 1);
