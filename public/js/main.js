// 主循环：WebSocket 状态同步 -> 位置插值 -> 姿态动画 -> 镜头 -> HUD -> 输入 -> 特效。
import * as THREE from 'three';
import { createRenderer } from './renderer.js';
import { createArena, groundHeight } from './arena-mesh.js';
import { loadAllCricketTemplates, createCricketRig, setWingSpread, animateLegs, animateAntennae } from './cricket.js';
import { Effects } from './fx.js';
import { QuquClient } from './net.js';
import { Hud, toast } from './hud.js';
import { initAudio, resumeAudio, setAudioEnabled, audioEnabled, sfx } from './audio.js';

const MODEL_EXTENT_X = 0.05;
const SKILL_KEYS = { Digit1: 'bump', Digit2: 'charge', Digit3: 'swipe', Digit4: 'guard' };
// 各技能三阶段时长（毫秒），与服务端 src/skills.mjs 保持一致
const SKILL_TIMING = {
  bump: { windup: 90, active: 60, recover: 100 },
  charge: { windup: 260, active: 120, recover: 300 },
  swipe: { windup: 150, active: 80, recover: 240 },
  guard: { windup: 120, active: 90, recover: 260 },
};

const client = new QuquClient();
const canvas = document.getElementById('stage');
const { renderer, scene, camera, controls } = createRenderer(canvas);
const fx = new Effects(scene);
window.__dbg = {};
const hud = new Hud(client);
Object.assign(window.__dbg, { scene, camera, controls, hud });

let templates = {};  // variant -> 模板
let arenaDesc = null;
let arenaRoot = null;
const fighters = {};
Object.assign(window.__dbg, { fighters });
let ready = false;
let manualSide = null;
let cameraMode = 'follow';
let snapshot = null;

const keys = new Set();
let lastIntentAt = 0;

// -------------------------------------------------------- 启动
(async function main() {
  wireInput();
  client.on('welcome', onWelcome);
  client.on('state', onState);
  client.on('event', onEvent);
  client.on('reset', onReset);
  client.on('status', (s) => hud.setConnection(s.connected));
  client.connect();

  try {
    templates = await loadAllCricketTemplates();
  } catch (err) {
    console.error(err);
    toast('蛐蛐模型加载失败');
  }

  const clock = new THREE.Clock();
  (function frame() {
    requestAnimationFrame(frame);
    const rawDt = Math.min(clock.getDelta(), 0.05);
    if (ready) {
      updateVisuals(rawDt);
      if (cameraMode === 'follow') updateCamera(rawDt);
      else controls.update();
      // 相机前后移动时，防穿模：跟随相机不允许进入罐内半径 0.2m 内
      if (cameraMode === 'follow') {
        const r = Math.hypot(camera.position.x, camera.position.z);
        const minR = 0.20;
        if (r < minR) {
          const k = minR / (r || 1e-6);
          camera.position.x *= k;
          camera.position.z *= k;
          camera.lookAt(controls.target);
        }
      }
      if (manualSide) sendManualIntent();
    }
    fx.update(rawDt);
    renderer.render(scene, camera);
  })();
})();

function onWelcome(msg) {
  arenaDesc = msg.arena;
  if (!arenaRoot) {
    const a = createArena(arenaDesc);
    arenaRoot = a.root;
    scene.add(arenaRoot);
  }
  hud.setSideMeta(msg.meta);
  hud.setNames(msg.snapshot.fighters[0].name, msg.snapshot.fighters[1].name);
  snapshot = msg.snapshot;
  ensureFighters();
  const splash = document.getElementById('splash');
  if (splash) splash.classList.remove('hidden');
}

function onReset(msg) {
  // 场地/品种可能变了：迁出旧场景里的对象，重建
  snapshot = msg.snapshot;
  arenaDesc = msg.arena;
  if (arenaRoot) {
    scene.remove(arenaRoot);
    arenaRoot = null;
  }
  for (const side of Object.keys(fighters)) {
    scene.remove(fighters[side].outer);
    delete fighters[side];
  }
  ready = false;
  const a = createArena(arenaDesc);
  arenaRoot = a.root;
  scene.add(arenaRoot);
  hud.setNames(msg.snapshot.fighters[0].name, msg.snapshot.fighters[1].name);
  hud.setSideMeta(client.meta, msg.snapshot);
  ensureFighters();
  camRig.init = false;
  hud.countdown('');
  hud.banner('', '', false);
  if (manualSide) {
    const side = manualSide;
    manualSide = null;
    hud.setManual(null);
    client.setController(side, { kind: 'manual' }).catch(() => {});
  }
  hud.applySnapshot(snapshot, manualSide);
  hud.setControllerLabels(snapshot);
  hud.setSideMeta(client.meta, snapshot);
}

function onState(snap) {
  snapshot = snap;
  // 外部通过 API 把某一侧设为 manual 时，前端也要知道"哪只是我的"，
// 否则按键会被 !manualSide 拦掉（这是纯 UI 层的所有权，不影响服务端逻辑）
  if (!manualSide) {
    const mine = snap.fighters.find((f) => f.controller?.kind === 'manual');
    if (mine) {
      manualSide = mine.side;
      hud.setManual(manualSide);
    }
  }
  if (!ready) ensureFighters();
  hud.applySnapshot(snap, manualSide);
  if (ready && arenaDesc && cameraMode === 'follow') updateCamera(0.016);
}

function ensureFighters() {
  if (!templates || !Object.keys(templates).length || !snapshot || ready) return;
  const paletteOf = (variant) =>
    (client.meta?.fighters || []).find((x) => x.id === variant)?.palette || { body: '#3e1d0c', wing: '#6a4420' };
  for (const f of snapshot.fighters) {
    // 模型几何已按品种独立建模，这里的倍率只做微调（不再承担"区分体型"的职责）
    const tpl = templates[f.variant] || templates.tiger;
    if (!tpl) return;
    const sizeMul = f.variant === 'tiger' ? 1.02 : 1.0;
    const rig = createCricketRig(tpl, paletteOf(f.variant), MODEL_EXTENT_X * sizeMul);
    rig.side = f.side;
    rig.pos = new THREE.Vector3();
    rig.prevPos = new THREE.Vector3();
    rig.yaw = 0;
    rig.pitch = 0;
    rig.fallen = false;
    rig.fallenPose = 0;
    rig.flash = 0;
    rig.wingSpread = 0;
    rig.wingFan = 0;
    rig.wingPhase = 0;
    rig.legPhase = 0;
    rig.speed01 = 0;
    rig.action = null;
    const rel = snapshot.relations[f.side];
    rig.pos.set(rel.x, groundHeight(arenaDesc, rel.x, rel.z) + 0.0005, rel.z);
    rig.outer.position.copy(rig.pos);
    rig.yaw = toYaw(rel.headingDeg);
    rig.outer.rotation.y = rig.yaw;
    scene.add(rig.outer);
    fighters[f.side] = rig;
  }
  ready = true;
  hud.applySnapshot(snapshot, manualSide);
  hud.setControllerLabels(snapshot);
  resetCameraRig();
  updateCamera(0.4);
}

// -------------------------------------------------------- 表现同步
const toYaw = (deg) => (deg * Math.PI) / 180;

function updateVisuals(dt) {
  if (!snapshot) return;
  const now = performance.now() / 1000;

  for (const f of snapshot.fighters) {
    const rig = fighters[f.side];
    const rel = snapshot.relations[f.side];
    if (!rig || !rel) continue;

    const groundY = groundHeight(arenaDesc, rel.x, rel.z);
    const posK = 1 - Math.pow(0.00004, dt);
    const yawK = 1 - Math.pow(0.0004, dt);
    rig.prevPos.copy(rig.pos);
    const targetY = groundY + 0.0004;
    rig.pos.x += (rel.x - rig.pos.x) * posK;
    rig.pos.z += (rel.z - rig.pos.z) * posK;
    rig.pos.y += (targetY - rig.pos.y) * posK;
    rig.outer.position.copy(rig.pos);

    let dy = toYaw(rel.headingDeg) - rig.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    rig.yaw += dy * yawK;
    rig.outer.rotation.y = rig.yaw;

    const speed = Math.hypot(rig.pos.x - rig.prevPos.x, rig.pos.z - rig.prevPos.z) / Math.max(dt, 0.001);
    rig.speed01 = Math.min(1, speed / 0.07);
    rig.legPhase += dt * (2 + rig.speed01 * 16);
    animateLegs(rig.meshes, rig.legPhase, rig.speed01, f.fallen);
    animateAntennae(rig.meshes, now, 0.6 + (1 - f.hpPct / 100) * 1.6);

    // 本地事件驱动的动作（比 30Hz 快照更及时），按技能时序推算阶段并自动过期
    let localPhase = null;
    if (rig.action) {
      const elapsed = performance.now() - (rig.action.at || 0);
      const t = rig.action.timing;
      if (t) {
        if (elapsed < t.windup) localPhase = 'windup';
        else if (elapsed < t.windup + t.active) localPhase = 'active';
        else if (elapsed < t.windup + t.active + t.recover) localPhase = 'recover';
        else rig.action = null;
      } else if (elapsed > 1200) {
        rig.action = null;
      }
    }
    const actionId = f.action?.id || rig.action?.id || null;

    let spreadTarget = 0;        // 静止收拢贴背
    let fanTarget = 0;
    if (actionId === 'guard') {
      spreadTarget = 1;          // 振翅威吓：全开
      fanTarget = 1;
    }
    if (f.fallen) spreadTarget = 0.45;   // 翻倒：半开露腹侧
    rig.wingSpread += (spreadTarget - rig.wingSpread) * Math.min(1, dt * 11);
    rig.wingFan += (fanTarget - rig.wingFan) * Math.min(1, dt * 5);
    // 振翅时叠加高频颤动（约 14Hz），幅度随张开程度增长 —— 这是"振翅威吓"的关键观感
    const flutter = rig.wingSpread * Math.sin(rig.wingPhase) * 0.11;
    rig.wingPhase += dt * 2 * Math.PI * 14;
    setWingSpread(rig.meshes, rig.wingSpread, rig.wingFan + flutter, rig.pivotGroups);

    // 冲撞的三段式姿态：蓄力(压低+后仰) → 冲刺(前倾) → 恢复(回正)
    let pitchTarget = 0;
    let crouchTarget = 0;   // 身体下沉量（米）
    let squashTarget = 1;   // 前后挤压（1 = 原尺寸）
    // 本地按时序推算的 phase 更及时（30Hz 快照会漏掉 120ms 的冲刺段），优先使用
    const phase = localPhase || f.action?.phase || null;
    if (actionId === 'charge' && phase) {
      if (phase === 'windup') {
        pitchTarget = -0.26;    // 后仰蓄力
        crouchTarget = -0.0016; // 压低身体
        squashTarget = 0.94;    // 缩短，像弹簧压缩
      } else if (phase === 'active') {
        pitchTarget = 0.42;     // 前倾冲刺（比之前 0.28 更明显）
        crouchTarget = 0.0004;
        squashTarget = 1.07;    // 拉长
      } else {
        pitchTarget = 0.06;     // 恢复期轻微前倾
      }
    }
    if (actionId === 'guard') pitchTarget = -0.07;
    rig.fallenPose += ((f.fallen ? 1 : 0) - rig.fallenPose) * Math.min(1, dt * 4.5);
    rig.pitch += (pitchTarget - rig.pitch) * Math.min(1, dt * 14);
    rig.crouch = (rig.crouch || 0) + (crouchTarget - (rig.crouch || 0)) * Math.min(1, dt * 12);
    rig.squash = (rig.squash || 1) + (squashTarget - (rig.squash || 1)) * Math.min(1, dt * 12);
    rig.pitchGroup.rotation.x = rig.pitch + rig.fallenPose * Math.PI * 0.5;
    rig.pitchGroup.rotation.z = rig.fallenPose * 0.16;
    rig.pitchGroup.position.y = rig.fallenPose * 0.0006 + (rig.crouch || 0);
    rig.pitchGroup.scale.z = (rig.squash || 1);
    rig.localPhase = localPhase;
    rig.actionPhase = phase || null;
    // 供自检使用：记录最近一次 charge 在各阶段观察到的 pitch 极值
    // （在渲染循环内记录，不会像外部采样那样漏掉 120ms 的短阶段）
    if (actionId === 'charge' && phase) {
      if (!rig.phaseTrack || rig.phaseTrack.skillAt !== rig.action?.at) {
        rig.phaseTrack = { skillAt: rig.action?.at, windup: null, active: null, frames: { windup: 0, active: 0, recover: 0 } };
      }
      const tr = rig.phaseTrack;
      tr.frames[phase] = (tr.frames[phase] || 0) + 1;
      if (phase === 'windup' && (tr.windup === null || rig.pitch < tr.windup)) tr.windup = +rig.pitch.toFixed(3);
      if (phase === 'active' && (tr.active === null || rig.pitch > tr.active)) tr.active = +rig.pitch.toFixed(3);
    }

    if (rig.flash > 0) {
      rig.flash = Math.max(0, rig.flash - dt * 7);
      const e = rig.flash;
      for (const m of Object.values(rig.meshes)) {
        if (m.material?.emissive) m.material.emissive.setRGB(e * 0.22, e * 0.11, e * 0.04);
      }
    }
  }
}

// -------------------------------------------------------- 镜头
const camRig = {
  mid: new THREE.Vector3(0, 0.01, 0),
  azimuth: 0,
  distance: 0.16,
  elevation: 0.32,
  init: false,
};

function fightersMid() {
  const a = fighters.A?.pos;
  const b = fighters.B?.pos;
  if (a && b) return new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  return new THREE.Vector3(0, 0.01, 0);
}

function resetCameraRig() {
  camRig.init = false;
}

function updateCamera(dt) {
  const a = fighters.A?.pos;
  const b = fighters.B?.pos;
  const mid = fightersMid();
  const sep = a && b ? a.distanceTo(b) : 0.09;
  let sideX = 0;
  let sideZ = 1;
  if (a && b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz);
    if (l > 1e-5) {
      sideX = -dz / l;
      sideZ = dx / l;
    }
  }
  const targetAz = Math.atan2(sideZ, sideX);
  if (!camRig.init) {
    camRig.azimuth = targetAz;
    camRig.mid.copy(mid);
    camRig.distance = 0.155 + Math.min(0.085, sep * 0.42);
    camRig.init = true;
  }
  let dAz = targetAz - camRig.azimuth;
  while (dAz > Math.PI) dAz -= Math.PI * 2;
  while (dAz < -Math.PI) dAz += Math.PI * 2;
  camRig.azimuth += dAz * (1 - Math.pow(0.45, dt));
  camRig.mid.lerp(mid, 1 - Math.pow(0.3, dt));
  // 镜头距离：比之前更近（0.20 → 0.145 基线），远距离时仍会拉开以保住全貌
  // 想看清罐壁圈，需要满足 camY > wallTop(0.118) 且相机在罐外；
  // 仰角抬到 0.52rad(30°)、距离 0.20m 时 camY≈0.10，配合 FOV 40° 仍保持蛐蛐尺寸
  const wantedDist = 0.155 + Math.min(0.085, sep * 0.42);
  camRig.distance += (wantedDist - camRig.distance) * (1 - Math.pow(0.35, dt));
  // 仰角：比之前低得多（0.40 → 0.24 rad ≈ 14°），接近虫眼视角，
  // 这样地面不会占掉大半个画面，蛐蛐在画面里更大
  camRig.elevation += (0.80 + sep * 0.18 - camRig.elevation) * (1 - Math.pow(0.35, dt));

  const dist = camRig.distance;
  const cosE = Math.cos(camRig.elevation);
  const sinE = Math.sin(camRig.elevation);
  camera.position.set(
    camRig.mid.x - Math.cos(camRig.azimuth) * dist * cosE,
    camRig.mid.y + dist * sinE,
    camRig.mid.z - Math.sin(camRig.azimuth) * dist * cosE
  );
  // 硬约束：相机高度不低于罐口上方 —— 低于罐口时看不到罐壁，"在罐子里斗"的空间感就丢了
  const RIM_Y = 0.118;
  if (camera.position.y < RIM_Y + 0.008) camera.position.y = RIM_Y + 0.008;
  // 构图偏移：把注视点抬高 ~4% 画面高度，让蛐蛐落在左右 HUD 与右下 API 面板之间的安全区
  const lookTarget = camRig.mid.clone();
  lookTarget.y += dist * 0.10;
  controls.target.copy(lookTarget);
  camera.lookAt(lookTarget);
  if (fx.shake > 0.01) {
    camera.position.x += (Math.random() - 0.5) * 0.003 * fx.shake;
    camera.position.y += (Math.random() - 0.5) * 0.0016 * fx.shake;
    camera.position.z += (Math.random() - 0.5) * 0.003 * fx.shake;
    camera.lookAt(camRig.mid);
  }
}

function toggleCamera() {
  cameraMode = cameraMode === 'follow' ? 'free' : 'follow';
  controls.enabled = cameraMode === 'free';
  document.getElementById('btnCam').textContent = `镜头 · ${cameraMode === 'follow' ? '跟随' : '自由'}`;
  if (cameraMode === 'follow') resetCameraRig();
}

// -------------------------------------------------------- 事件特效
function onEvent(evt) {
  hud.pushEvent(evt);
  const p = evt.payload || {};
  switch (evt.type) {
    case 'hit': {
      const rig = fighters[p.defender];
      if (rig) {
        fx.burst(rig.pos.x, rig.pos.z, rig.pos.y + 0.003, clampNum(p.damage / 14, 0.25, 1.2));
        fx.dustRing(rig.pos.x, rig.pos.z, groundHeight(arenaDesc, rig.pos.x, rig.pos.z) + 0.0006, clampNum(p.damage / 20, 0.3, 1.1));
        fx.damageNumber(rig.pos.x, rig.pos.z, rig.pos.y + 0.007, `-${Math.round(p.damage)}`, '#ffe1a6', p.damage >= 12);
        rig.flash = 1;
        if (p.direction) {
          rig.outer.position.x += p.direction[0] * 0.0025;
          rig.outer.position.z += p.direction[1] * 0.0025;
        }
      }
      sfx.impact(clampNum(p.damage / 16, 0.3, 1.3));
      break;
    }
    case 'skill_start': {
      const rig = fighters[p.side];
      if (!rig) break;
      // 同时记下技能时序，渲染层可据此推算 windup/active/recover 阶段
      // （不依赖 30Hz 快照的到达时机，动画响应更及时）
      rig.action = {
        id: p.skill.id,
        at: performance.now(),
        timing: SKILL_TIMING[p.skill.id] || null,
      };
      // 用定时器（而非渲染帧）按技能时序记录阶段，避免低帧率下漏掉 120ms 的冲刺段
      const _timing = SKILL_TIMING[p.skill.id];
      if (_timing && p.skill.id === 'charge') {
        rig.phaseTrack = { skillAt: rig.action.at, windup: null, active: null, frames: { windup: 0, active: 0, recover: 0 } };
        const _pushTrack = () => {
          const elapsed = performance.now() - rig.action.at;
          let ph = null;
          if (elapsed < _timing.windup) ph = 'windup';
          else if (elapsed < _timing.windup + _timing.active) ph = 'active';
          else if (elapsed < _timing.windup + _timing.active + _timing.recover) ph = 'recover';
          if (!ph || !rig.phaseTrack) return;
          rig.phaseTrack.frames[ph] += 1;
          // pitch 由渲染循环持续更新，这里读取的是最近值（足以区分正负）
          if (ph === 'windup' && (rig.phaseTrack.windup === null || rig.pitch < rig.phaseTrack.windup)) rig.phaseTrack.windup = +rig.pitch.toFixed(3);
          if (ph === 'active' && (rig.phaseTrack.active === null || rig.pitch > rig.phaseTrack.active)) rig.phaseTrack.active = +rig.pitch.toFixed(3);
        };
        for (let i = 0; i < 40; i++) setTimeout(_pushTrack, i * 12);
      }
      const id = p.skill.id;
      if (id === 'guard') sfx.guard();
      else if (id === 'charge') sfx.dash();
      else if (id === 'swipe') sfx.swipe();
      else sfx.bump();
      break;
    }
    case 'shield': toast(`${label(p.side)}振翅威吓 · 减伤 ${Math.round((1 - p.defenseMul) * 100)}%`); break;
    case 'fall': {
      const rig = fighters[p.side];
      if (rig) {
        rig.fallen = true;
        fx.dustRing(p.at[0], p.at[1], 0.0008, 1.8);
      }
      sfx.fall();
      fx.shake = 1;
      break;
    }
    case 'ko': sfx.ko(); break;
    case 'match_start': {
      hud.countdown('');
      sfx.fight();
      if (manualSide) client.setController(manualSide, { kind: 'manual' }).catch(() => {});
      break;
    }
    case 'match_end': {
      hud.banner(`${p.winnerName} 胜`, `${reasonText(p.reason)} · ${p.loserName} 落败`, true);
      sfx.win();
      setTimeout(() => hud.banner('', '', false), 5600);
      if (manualSide) {
        const side = manualSide;
        manualSide = null;
        hud.setManual(null);
        client.setController(side, { kind: 'ai', difficulty: 'normal' }).catch(() => {});
      }
      break;
    }
    case 'interrupted': {
      const rig = fighters[p.side];
      if (rig) rig.action = null;
      break;
    }
    case 'wall_bump': {
      const rig = fighters[p.side];
      if (rig) fx.burst(rig.pos.x, rig.pos.z, rig.pos.y, 0.15, new THREE.Color('#c8b08a'));
      break;
    }
    default: break;
  }
}

function clampNum(v, a, b) { return Math.max(a, Math.min(b, v)); }
function label(s) { return s === 'A' ? '左侧' : '右侧'; }
function reasonText(r) { return { ko: '击倒', knockdown: '顶翻倒地', timeout: '时间到 · 判定胜' }[r] || r; }

// -------------------------------------------------------- 玩家输入
function sendManualIntent() {
  const now = performance.now();
  if (now - lastIntentAt < 1000 / 30) return;
  lastIntentAt = now;
  const side = manualSide;
  if (!side) return;
  const fwd = new THREE.Vector3();
  camera.getWorldDirection(fwd);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-9) fwd.set(0, 0, -1);
  fwd.normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  let mx = 0;
  let mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) { mx += fwd.x; mz += fwd.z; }
  if (keys.has('KeyS') || keys.has('ArrowDown')) { mx -= fwd.x; mz -= fwd.z; }
  if (keys.has('KeyD') || keys.has('ArrowRight')) { mx += right.x; mz += right.z; }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) { mx -= right.x; mz -= right.z; }
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const faceDeg = facingOpponentDeg(side, side === 'A' ? 'B' : 'A');
  client.setIntent(side, { moveX: mx, moveZ: mz, sprint, faceDeg, autoAttack: true });
}

function facingOpponentDeg(side, oppSide) {
  const a = fighters[side];
  const b = fighters[oppSide];
  if (!a || !b) return null;
  return (Math.atan2(-(b.pos.z - a.pos.z), b.pos.x - a.pos.x) * 180) / Math.PI;
}

function wireInput() {
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'KeyT') {
      if (manualSide) restoreToAi(manualSide);
      else takeover('A');
      return;
    }
    if (e.code === 'KeyV') return toggleCamera();
    if (e.code === 'KeyM') return toggleSound();
    if (e.code === 'KeyF') return toggleFull();
    if (!manualSide) return;
    const skill = SKILL_KEYS[e.code];
    if (skill) {
      client.skill(manualSide, skill, facingOpponentDeg(manualSide, manualSide === 'A' ? 'B' : 'A'));
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  controls.addEventListener('start', () => {
    if (cameraMode === 'follow') toggleCamera();
  });

  document.getElementById('btnCam').addEventListener('click', toggleCamera);
  document.getElementById('btnSound').addEventListener('click', toggleSound);
  document.getElementById('btnFull').addEventListener('click', toggleFull);
  document.getElementById('btnApi').addEventListener('click', () => {
    document.getElementById('apiPanel').classList.toggle('pinned');
  });
  document.getElementById('takeoverA').addEventListener('click', () => takeover('A'));
  document.getElementById('takeoverB').addEventListener('click', () => takeover('B'));
  document.getElementById('restoreA').addEventListener('click', () => restoreToAi('A'));
  document.getElementById('restoreB').addEventListener('click', () => restoreToAi('B'));
  document.getElementById('startApi').addEventListener('click', () => closeSplash(false));
  document.getElementById('startPlay').addEventListener('click', () => closeSplash(true));
}

function toggleSound() {
  initAudio();
  resumeAudio();
  setAudioEnabled(!audioEnabled());
  document.getElementById('btnSound').textContent = `音效 · ${audioEnabled() ? '开' : '关'}`;
}
function toggleFull() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
}

async function takeover(side) {
  initAudio();
  resumeAudio();
  try {
    await client.setController(side, { kind: 'manual' });
    manualSide = side;
    hud.setManual(side);
    toast(side === 'A' ? '已接管左侧：WASD 走位 · Shift 冲刺 · 1-4 出招 · T 交还' : '已接管右侧');
  } catch (err) {
    toast(err.message || '接管失败');
  }
}
async function restoreToAi(side) {
  try {
    await client.setController(side, { kind: 'ai', difficulty: 'normal' });
    if (manualSide === side) {
      manualSide = null;
      hud.setManual(null);
    }
    toast('已交还 AI');
  } catch (err) {
    toast(err.message);
  }
}

function closeSplash(play) {
  document.getElementById('splash')?.classList.add('hidden');
  initAudio();
  resumeAudio();
  if (play) takeover('A');
}
