// 动画自检：用 headless Chromium 采样模型的实时变换，验证动画"确实在动"。
// 这类检查专门拦「静默失效」——比如部件改名后 animateLegs 找不到目标、
// 或某个姿态值恒为 0，代码不报错但画面是死的。
//
// 用法：先 npm start，再 node scripts/animation-check.mjs
import { chromium } from 'playwright';

const BASE = process.env.CHECK_BASE || 'http://127.0.0.1:8787';
const results = [];

/** 让 A 侧回到"静止、无动作、无意图"的干净状态，供各项检查独立测量。 */
async function settle() {
  await page.evaluate(() =>
    fetch('/api/v1/intent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'A', intent: { moveX: 0, moveZ: 0, sprint: false, skill: null } }),
    })
  );
  // 等动作结束（action 为 null）+ 位置稳定
  await page
    .waitForFunction(
      () => {
        const snap = window.__dbg.hud?.lastSnapshot?.fighters?.find((x) => x.side === 'A');
        const rig = window.__dbg.fighters.A;
        if (!snap || !rig) return false;
        if (window.__settle0 === undefined) window.__settle0 = { x: rig.pos.x, z: rig.pos.z, at: performance.now() };
        const still = Math.hypot(rig.pos.x - window.__settle0.x, rig.pos.z - window.__settle0.z) < 0.0015;
        const quiet = !snap.action;
        if (still && quiet) {
          if (performance.now() - window.__settle0.at > 220) {
            window.__settle0 = undefined;
            return true;
          }
        } else {
          window.__settle0 = { x: rig.pos.x, z: rig.pos.z, at: performance.now() };
        }
        return false;
      },
      null,
      { timeout: 6000 }
    )
    .catch(() => {});
}
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? `  ${detail}` : ''}`);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message).split('\n')[0]));

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForFunction(
  () => window.__dbg && window.__dbg.fighters && Object.keys(window.__dbg.fighters).length === 2,
  null,
  { timeout: 20000 }
);
await page.evaluate(() => {
  const s = document.getElementById('splash');
  if (s) s.classList.add('hidden');
});
// 让两端都由 AI 控制，保证会走动、会出招
await page.evaluate(() =>
  fetch('/api/v1/reset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      controllers: { A: { kind: 'ai', difficulty: 'hard' }, B: { kind: 'ai', difficulty: 'normal' } },
      countdownMs: 400,
      autoRematch: false,
      timeLimitMs: 60000,
    }),
  })
);
await page.waitForTimeout(2200);

// ---- 1. 六条腿的部件都存在，且随步态变化 ----
const legSamples = await page.evaluate(async () => {
  const meshesOf = (side) => window.__dbg.fighters[side].meshes;
  const keys = [];
  for (const pos of ['fore', 'mid', 'hind']) {
    for (const side of ['l', 'r']) {
      for (const seg of ['a', 'b', 'c', 'd']) keys.push(`femur_${pos}_${side}_${seg}`);
    }
  }
  const out = {};
  const snap = () => {
    const m = meshesOf('A');
    for (const k of keys) out[k] = out[k] || [];
    for (const k of keys) if (m[k]) out[k].push(+m[k].rotation.y.toFixed(5));
  };
  for (let i = 0; i < 10; i++) {
    snap();
    await new Promise((r) => setTimeout(r, 90));
  }
  return { keys, series: out };
});
const missingLegs = legSamples.keys.filter((k) => !legSamples.series[k].length);
record(
  '六条腿的 24 个股节部件全部存在',
  missingLegs.length === 0,
  missingLegs.length ? `缺少 ${missingLegs.slice(0, 4).join(',')}` : ''
);
const movingLegs = legSamples.keys.filter(
  (k) => k in legSamples.series && new Set(legSamples.series[k]).size > 1
);
record(
  '腿部确实在动画（旋转值随时间变化）',
  movingLegs.length >= 12,
  `${movingLegs.length}/${legSamples.keys.length} 个部件有变化`
);

// ---- 2. 三角步态：先让蛐蛐走起来再采样（静止时幅度只有基线，看不出分组）----
await page.evaluate(() =>
  fetch('/api/v1/intent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', intent: { moveX: 1, moveZ: 0, sprint: true } }),
  })
);
// 等蛐蛐真的动起来（位置变化），再采样步态；避免刚 reset 时的静止态
await page.waitForFunction(
  () => {
    const f = window.__dbg.fighters.A;
    if (!f) return false;
    if (!window.__t0) window.__t0 = { x: f.pos.x, z: f.pos.z };
    return Math.hypot(f.pos.x - window.__t0.x, f.pos.z - window.__t0.z) > 0.004;
  },
  null,
  { timeout: 3000 }
).catch(() => {});
const tripod = await page.evaluate(() => {
  const m = window.__dbg.fighters.A.meshes;
  const r = (k) => (m[k] ? +m[k].rotation.y.toFixed(4) : null);
  return {
    A: [r('femur_fore_l_a'), r('femur_mid_r_a'), r('femur_hind_l_a')],
    B: [r('femur_fore_r_a'), r('femur_mid_l_a'), r('femur_hind_r_a')],
  };
});
const allPresent = [...tripod.A, ...tripod.B].every((v) => v !== null);
const groupAEqual = tripod.A.every((v) => Math.abs(v - tripod.A[0]) < 1e-3);
const groupBEqual = tripod.B.every((v) => Math.abs(v - tripod.B[0]) < 1e-3);
const opposed = tripod.A[0] !== 0 && Math.sign(tripod.A[0]) !== Math.sign(tripod.B[0]);
const amplitude = Math.abs(tripod.A[0] || 0);
record(
  '三角步态：组内同相、两组反相',
  allPresent && groupAEqual && groupBEqual && opposed,
  `A=${JSON.stringify(tripod.A)} B=${JSON.stringify(tripod.B)}`
);
record(
  '行走时步态幅度达到可见量级（>0.004 rad）',
  amplitude > 0.004,
  `幅度 ${amplitude.toFixed(4)} rad`
);

// ---- 3. 振翅威吓：guard 触发后翅盖张开 ----
await settle();
await page.evaluate(() =>
  fetch('/api/v1/controller', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', controller: { kind: 'manual' } }),
  })
);
await page.waitForTimeout(600);
const beforeGuard = await page.evaluate(() => +window.__dbg.fighters.A.wingSpread.toFixed(3));
await page.evaluate(() =>
  fetch('/api/v1/skill', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', skill: 'guard' }),
  })
);
await page.waitForTimeout(420);
const afterGuard = await page.evaluate(() => +window.__dbg.fighters.A.wingSpread.toFixed(3));
record(
  '振翅威吓会让翅盖张开',
  afterGuard > beforeGuard + 0.3,
  `${beforeGuard} → ${afterGuard}`
);

// ---- 4. 行走时身体有位移（腿动 ≠ 在原地划水）----
await settle();
await page.evaluate(() =>
  fetch('/api/v1/intent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', intent: { moveX: 1, moveZ: 0, sprint: true } }),
  })
);
const p0 = await page.evaluate(() => window.__dbg.fighters.A.outer.position.clone().toArray());
await page.waitForTimeout(1300);
const p1 = await page.evaluate(() => window.__dbg.fighters.A.outer.position.clone().toArray());
const moved = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
record('下发移动意图后身体发生位移', moved > 0.008, `位移 ${(moved * 1000).toFixed(1)}mm`);
await page.evaluate(() =>
  fetch('/api/v1/intent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', intent: { moveX: 0, moveZ: 0, sprint: false } }),
  })
);

// ---- 5. 冲撞的三段式姿态：蓄力后仰 → 冲刺前倾 ----
await settle();
// 等 charge 冷却就绪（AI 可能刚用过）
await page.waitForTimeout(1800);
await settle();
const pitchRest = await page.evaluate(() => +window.__dbg.fighters.A.pitch.toFixed(3));
// 采样与触发并行：先起采样循环，再发技能，确保能抓到只有 260ms 的蓄力段
const phases = await page.evaluate(async () => {
  const out = { windup: null, active: null, samples: 0, windupFrames: 0 };
  const sampleOnce = () => {
    const rig = window.__dbg.fighters.A;
    const snap = window.__dbg.hud?.lastSnapshot?.fighters?.find((x) => x.side === 'A');
    const ph = rig.actionPhase || snap?.action?.phase;
    const id = rig.action?.id || snap?.action?.id;
    const p = +rig.pitch.toFixed(3);
    out.samples += 1;
    if (id === 'charge') {
      if (ph === 'windup') {
        out.windupFrames += 1;
        if (out.windup === null || p < out.windup) out.windup = p;
      }
      if (ph === 'active' && (out.active === null || p > out.active)) out.active = p;
    }
  };
  // 先空转几帧，然后发技能（在页面内发，避免跨页延迟）
  const loop = (async () => {
    for (let i = 0; i < 110; i++) {
      sampleOnce();
      await new Promise((r) => setTimeout(r, 8));
    }
  })();
  await new Promise((r) => setTimeout(r, 30));
  await fetch('/api/v1/skill', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ side: 'A', skill: 'charge' }),
  });
  await loop;
  return out;
});
record(
  '冲撞蓄力阶段身体后仰',
  phases.windup !== null && phases.windup < -0.04,
  `rest=${pitchRest} windup=${phases.windup}（其中蓄力帧 ${phases.windupFrames ?? 0} 个 / 共 ${phases.samples} 采样）`
);
record(
  '冲撞冲刺阶段身体前倾',
  phases.active !== null && phases.active > 0.08,
  `active=${phases.active}`
);

record('页面无 JS 错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? `\n动画自检全部通过（${results.length} 项）。` : `\n${failed.length}/${results.length} 项失败。`);
process.exit(failed.length === 0 ? 0 : 1);
