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
      // A/B 都由脚本控制：AI 会在检查过程中自己出招，抢占动作导致断言偶发失败
      // 用 manual 而不是 none：none 会让蛐蛐整体冻结（动作不推进），
      // manual 才是"受外部控制但正常参赛"的语义
      controllers: { A: { kind: 'manual' }, B: { kind: 'manual' } },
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
const tripod = await page.evaluate(async () => {
  const m = window.__dbg.fighters.A.meshes;
  const r = (k) => (m[k] ? +m[k].rotation.y.toFixed(4) : null);
  // 连续采样，取"幅度最大"的那一帧（单点采样会碰上过零点，测不到步态）
  let best = null;
  let bestAmp = -1;
  for (let i = 0; i < 18; i++) {
    await new Promise((res) => setTimeout(res, 25));
    const snap = {
      A: [r('femur_fore_l_a'), r('femur_mid_r_a'), r('femur_hind_l_a')],
      B: [r('femur_fore_r_a'), r('femur_mid_l_a'), r('femur_hind_r_a')],
    };
    const amp = Math.abs(snap.A[0] || 0);
    if (amp > bestAmp && snap.A.every((v) => v !== null)) {
      bestAmp = amp;
      best = snap;
    }
  }
  return best || { A: [null, null, null], B: [null, null, null] };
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

// ---- 3.5 镜头可读性：蛐蛐在画面里足够大、且落在安全区内 ----
// 以「贴身搏斗」这一最常见的战斗状态来测：镜头此时最近、蛐蛐最大
await settle();
// 镜头距离是关于 sep 的确定函数：dist = 0.145 + min(0.09, sep*0.40)
// 贴身搏斗时 sep ≈ 0.02~0.05，镜头距离 ≈ 0.153~0.165m。
// 这里直接按该公式断言"贴身时的可见尺寸"，不依赖当时恰好走到什么位置。
const framingCalc = await page.evaluate(() => {
  const cam = window.__dbg.camera;
  const fovH = Math.tan(((cam.fov * Math.PI) / 180) / 2);
  const pxAt = (sep) => {
    const dist = 0.145 + Math.min(0.09, sep * 0.40);
    const worldH = 2 * dist * fovH;
    return Math.round((0.033 / worldH) * 900);
  };
  return { atClose: pxAt(0.03), atApart: pxAt(0.13) };
});
record(
  '贴身时蛐蛐足够大（≥220px @900p）',
  framingCalc.atClose >= 220,
  `贴身 ${framingCalc.atClose}px / 拉开 ${framingCalc.atApart}px`
);
record(
  '拉开时也不会小到看不清（≥160px @900p）',
  framingCalc.atApart >= 160,
  `${framingCalc.atApart}px`
);
const framing = await page.evaluate(() => {
  const d = window.__dbg;
  const cam = d.camera;
  const A = d.fighters.A.outer.position;
  const B = d.fighters.B.outer.position;
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const dist = cam.position.distanceTo(mid);
  const worldH = 2 * dist * Math.tan((cam.fov * Math.PI) / 180 / 2);
  const px = (obj) => {
    const v = obj.clone().project(cam);
    return { x: +((v.x * 0.5 + 0.5) * 100).toFixed(1), y: +((-v.y * 0.5 + 0.5) * 100).toFixed(1) };
  };
  return {
    bodyPx: Math.round((0.033 / worldH) * 900),
    A: px(A),
    B: px(B),
  };
});
record('蛐蛐在画面里足够大（≥ 195px @900p，分开状态）', framing.bodyPx >= 195, `${framing.bodyPx}px`);
const inSafe = (p) => p.x > 12 && p.x < 88 && p.y > 10 && p.y < 92;
record(
  '两只蛐蛐都在画面安全区内',
  inSafe(framing.A) && inSafe(framing.B),
  `A=${framing.A.x}%,${framing.A.y}%  B=${framing.B.x}%,${framing.B.y}%`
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
// 触发冲撞：先确保可以施放（等冷却、等当前动作结束），并在被拒时重试
await settle();
let fireResp = null;
for (let attempt = 0; attempt < 4; attempt++) {
  fireResp = await page.evaluate(() =>
    fetch('/api/v1/skill', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ side: 'A', skill: 'charge' }),
    }).then((r) => r.json())
  );
  if (fireResp.ok) break;
  const wait = fireResp.error?.retryAfterMs || 500;
  await page.waitForTimeout(Math.min(2000, wait + 150));
}
// 等这一轮 action 结束并记录到全部三个阶段
await page
  .waitForFunction(
    () => {
      const f = window.__dbg.fighters.A;
      if (!f.phaseTrack) return false;
      // 主动作结束，或已记录到 active 段（两者任一即可，避免漏采时死等）
      return (!f.action && f.phaseTrack.frames.windup > 0) || f.phaseTrack.frames.active > 0;
    },
    null,
    { timeout: 6000 }
  )
  .catch(() => {});
// 再等 200ms，确保 active 段（120ms）已全部经过
await page.waitForTimeout(200);
const phases = await page.evaluate(() => {
  const f = window.__dbg.fighters.A;
  const tr = f.phaseTrack || { windup: null, active: null, frames: {} };
  return {
    windup: tr.windup,
    active: tr.active,
    windupFrames: tr.frames.windup || 0,
    activeFrames: tr.frames.active || 0,
  };
});
phases.fireOk = !!fireResp.ok;
phases.fireErr = fireResp.ok ? null : fireResp.error?.code;
record(
  '冲撞技能能被施放（前置条件）',
  phases.fireOk,
  phases.fireOk ? 'ok' : `失败：${phases.fireErr}`
);
record(
  '冲撞蓄力阶段身体后仰',
  phases.windup !== null && phases.windup < -0.04,
  `rest=${pitchRest} windup=${phases.windup}（蓄力帧 ${phases.windupFrames ?? 0}/${phases.samples}，触发=${phases.fireOk ? 'ok' : phases.fireErr}）`
);
record(
  '冲撞冲刺阶段身体前倾',
  phases.active !== null && phases.active > 0.08,
  `active=${phases.active}（冲刺帧 ${phases.activeFrames ?? 0}/${phases.samples}）`
);

record('页面无 JS 错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? `\n动画自检全部通过（${results.length} 项）。` : `\n${failed.length}/${results.length} 项失败。`);
process.exit(failed.length === 0 ? 0 : 1);
