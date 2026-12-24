// 对局核心：固定步长（120Hz）确定性仿真。所有操作都走 intent，输出快照 + 事件。
// 纯逻辑：时间由调用方传入（nowMs 用于冷却/计时），不读系统时钟，测试可逐帧驱动。
import { MATCH_DEFAULTS, SIM_DT, BODY } from './config.mjs';
import {
  clamp,
  mulberry32,
  dist2D,
  wrapDeg,
  signedDegDiff,
  vecFromHeading,
  headingDegFromVec,
  DEG,
  round3,
} from './math.mjs';
import { SKILLS, skillById, DEFAULT_SKILL_IDS } from './skills.mjs';
import { createFighterRuntime, resolveVariantKey } from './fighters.mjs';
import { normalizeArena, terrainHeight, terrainGradient, constrainToArena } from './arena.mjs';
import { aiStep, resetAiState } from './ai.mjs';
import { fighterSnapshot } from './fighters.mjs';

const approach = (v, target, step) => (v < target ? Math.min(v + step, target) : Math.max(v - step, target));

function terrainDrag(arena, x, z) {
  const g = terrainGradient(arena, x, z);
  return g.magnitude; // 越大越陡
}

export class Fight {
  constructor(options = {}) {
    const now = Math.round(options.now ?? Date.now());
    this.options = { ...MATCH_DEFAULTS, ...options };
    const seed = this.options.seed ?? MATCH_DEFAULTS.seed;
    this.seed = typeof seed === 'function' ? 0 : seed;
    this.rng = typeof seed === 'function' ? seed : mulberry32(seed);

    this.arena = normalizeArena(this.options.arena || {});
    this.now = now;
    this.time = 0; // 仿真累计（秒）
    this.matchTimeMs = 0; // 对局内计时（不含倒计时）
    this.state = 'countdown';
    this.countdownMs = this.options.countdownMs;
    this.stateElapsed = 0;

    const variantA = resolveVariantKey(this.options.variantA) || 'tiger';
    const variantB = resolveVariantKey(this.options.variantB) || 'assassin';
    this.A = this.spawnFighter(variantA, 'A', this.options.spawnA ?? this.arena.spawn.A, this.options.names?.A);
    this.B = this.spawnFighter(variantB, 'B', this.options.spawnB ?? this.arena.spawn.B, this.options.names?.B);

    this.events = [];
    this.subscribers = new Set();
    this.winner = null;
    this.reason = null;
    this.result = null;
    this.paused = false;
    this.round = 0;
    this.stats = { totalHits: 0, falls: 0 };
    this._flash = {};
    this._tick = 0;
  }

  spawnFighter(variantKey, side, spawn, displayName) {
    const f = createFighterRuntime(variantKey, side, {
      displayName,
      controller: this.options.controllers?.[side] || { kind: 'ai', difficulty: 'normal' },
    });
    f.pos = { x: spawn.x, z: spawn.z };
    const ground = terrainHeight(this.arena, spawn.x, spawn.z);
    f.y = ground + BODY.standHeightM;
    f.motion = {
      vx: 0,
      vz: 0,
      headingDeg: spawn.headingDeg ?? 0,
      verticalVel: 0,
      y: f.y,
      pose: 'stand',
    };
    f.kbVel = [0, 0];
    f.lastActionMs = null;
    f.fallen = false;
    f.fallT = 0;
    f._paused = f.controller?.kind === 'none';
    f.ai = {
      enabled: f.controller?.kind === 'ai',
      difficulty: f.controller?.difficulty || 'normal',
    };
    resetAiState(f, this.rng);
    return f;
  }

  get fighters() {
    return [this.A, this.B];
  }

  sideOf(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (s === 'A' || s === 'B' || s === 'a' || s === 'b') return s.toUpperCase();
    if (s === 'left' || s === 'ququ:left') return 'A';
    if (s === 'right' || s === 'ququ:right') return 'B';
    return null;
  }

  fighter(v) {
    const s = this.sideOf(v);
    return s === 'A' ? this.A : s === 'B' ? this.B : null;
  }

  other(side) {
    return side === 'A' ? this.B : this.A;
  }

  emit(type, payload = {}) {
    const evt = {
      id: (this.events.length ? this.events[this.events.length - 1].id : 0) + 1,
      tMs: Math.round(this.matchTimeMs),
      type,
      payload,
    };
    this.events.push(evt);
    if (this.events.length > 900) this.events.splice(0, this.events.length - 900);
    for (const fn of this.subscribers) {
      try {
        fn(evt);
      } catch {
        // 监听器异常不影响仿真
      }
    }
    return evt;
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  // ---------------- 控制入口 ----------------

  setIntent(side, patch) {
    const f = this.fighter(side);
    if (!f) return { ok: false, code: 'SIDE_NOT_FOUND', message: `没有这个蛐蛐：${side}` };
    if (!patch || typeof patch !== 'object') {
      return { ok: false, code: 'BAD_INTENT', message: 'intent 必须是 JSON 对象' };
    }
    const it = f.intent;
    if ('moveX' in patch || 'moveZ' in patch) {
      let mx = 'moveX' in patch ? patch.moveX : it.moveX;
      let mz = 'moveZ' in patch ? patch.moveZ : it.moveZ;
      if (!Number.isFinite(mx) || !Number.isFinite(mz)) {
        return { ok: false, code: 'BAD_INTENT', message: 'moveX / moveZ 必须是数字（-1..1）' };
      }
      const l = Math.hypot(mx, mz);
      if (l > 1) {
        mx /= l;
        mz /= l;
      }
      it.moveX = mx;
      it.moveZ = mz;
    }
    if ('sprint' in patch) it.sprint = !!patch.sprint;
    if ('faceDeg' in patch) {
      if (patch.faceDeg === null) it.faceDeg = null;
      else if (Number.isFinite(patch.faceDeg)) it.faceDeg = wrapDeg(patch.faceDeg);
      else return { ok: false, code: 'BAD_INTENT', message: 'faceDeg 必须是数字或 null' };
    }
    if ('autoAttack' in patch) it.autoAttack = !!patch.autoAttack;
    if ('silenceAI' in patch) f.ai.enabled = !patch.silenceAI;
    if ('skill' in patch && patch.skill !== null && patch.skill !== undefined) {
      return this.queueSkill(side, patch.skill, { faceDeg: patch.faceDeg });
    }
    return { ok: true };
  }

  queueSkill(side, skillId, opts = {}) {
    const f = this.fighter(side);
    if (!f) return { ok: false, code: 'SIDE_NOT_FOUND', message: `没有这个蛐蛐：${side}` };
    if (this.state === 'finished') return { ok: false, code: 'MATCH_OVER', message: '对局已结束' };
    if (this.state === 'countdown') return { ok: false, code: 'NOT_STARTED', message: '倒计时期间不能出招' };
    if (f.fallen) return { ok: false, code: 'FIGHTER_DOWN', message: '蛐蛐已翻倒，不能出招' };
    const sk = skillById(skillId);
    if (!sk) return { ok: false, code: 'SKILL_NOT_FOUND', message: `未知技能：${skillId}，可用：${DEFAULT_SKILL_IDS.join(', ')}` };
    if (!f.skills.includes(skillId)) return { ok: false, code: 'SKILL_LOCKED', message: `该蛐蛐没有技能 ${skillId}` };
    if (f.action) {
      if (f.action.skillId === skillId) return { ok: true, ignored: true, reason: 'same_action_running' };
      const left = Math.max(0, Math.ceil(f.action.totalMs - f.action.elapsed));
      return { ok: false, code: 'ACTION_BUSY', message: '正在执行其它动作', retryAfterMs: left };
    }
    const cd = f.cooldowns[skillId] || 0;
    if (this.matchTimeMs < cd) {
      return { ok: false, code: 'SKILL_COOLDOWN', message: `${sk.name} 冷却中`, retryAfterMs: Math.ceil(cd - this.matchTimeMs) };
    }
    if (f.stamina < sk.staminaCost) {
      return { ok: false, code: 'NO_STAMINA', message: `体力不足（需要 ${sk.staminaCost}）` };
    }
    const faceDeg = opts.faceDeg ?? f.motion.headingDeg;
    f.action = {
      skillId,
      state: 'windup',
      progress: 0,
      elapsed: 0,
      totalMs: sk.windupMs + sk.activeMs + sk.recoverMs,
      dirDeg: wrapDeg(faceDeg),
      hit: false,
      shieldApplied: false,
    };
    f.lastActionMs = this.matchTimeMs;
    f.cooldowns[skillId] = this.matchTimeMs + sk.cooldownMs;
    f.stamina = Math.max(0, f.stamina - sk.staminaCost * 0.5);
    this.emit('skill_start', {
      side,
      skill: { id: skillId, name: sk.name, icon: sk.icon },
      at: [round3(f.pos.x), round3(f.pos.z)],
      cooldownMs: sk.cooldownMs,
    });
    return { ok: true, skill: { id: skillId, name: sk.name }, cooldownMs: sk.cooldownMs };
  }

  setController(side, controller) {
    const f = this.fighter(side);
    if (!f) return { ok: false, code: 'SIDE_NOT_FOUND', message: `没有这个蛐蛐：${side}` };
    if (!controller || typeof controller !== 'object' || typeof controller.kind !== 'string') {
      return { ok: false, code: 'BAD_CONTROLLER', message: 'controller 需要形如 {kind:"ai"|"manual"|"none", difficulty?}' };
    }
    if (!['ai', 'manual', 'none'].includes(controller.kind)) {
      return { ok: false, code: 'BAD_CONTROLLER', message: `kind 只支持 ai / manual / none` };
    }
    f.controller = { kind: controller.kind, difficulty: controller.difficulty || 'normal' };
    f.ai.enabled = controller.kind === 'ai';
    f.ai.difficulty = controller.difficulty || 'normal';
    f._paused = controller.kind === 'none';
    if (controller.kind === 'none') {
      f.intent.moveX = 0;
      f.intent.moveZ = 0;
      f.intent.sprint = false;
    }
    this.emit('controller_changed', { side, controller: { ...f.controller } });
    return { ok: true, controller: { ...f.controller } };
  }

  setPaused(paused) {
    this.paused = !!paused;
    for (const f of this.fighters) {
      f._paused = this.paused || f.controller?.kind === 'none';
    }
    this.emit('pause', { paused: this.paused });
    return this.paused;
  }

  // ---------------- 推进 ----------------

  step(dt, nowMs) {
    if (dt > 0.25) dt = 0.25; // 防止长暂停后大步长爆炸
    this.now = nowMs;
    this.time += dt;
    if (this.state === 'finished') {
      this.stateElapsed += dt;
      this.updateStripFallen(dt);
      return;
    }
    if (this.state === 'countdown') {
      this.countdownMs -= dt * 1000;
      this.stateElapsed += dt;
      // 倒计时期间只允许原地转向展示，不移动、不出招
      for (const f of this.fighters) this.applyHeading(f, dt);
      if (this.countdownMs <= 0) {
        this.state = 'fight';
        this.countdownMs = 0;
        this.matchTimeMs = 0;
        this.emit('match_start', {});
      }
      return;
    }

    this.matchTimeMs += dt * 1000;
    this.stateElapsed += dt;
    this._tick += 1;
    // 每帧交替处理顺序，避免 A 侧在"同时出手"的帧永远先手（系统性偏置）
    const order = this._tick % 2 === 0 ? [this.A, this.B] : [this.B, this.A];

    // 1) AI 生成意图
    for (const f of this.fighters) {
      if (f.fallen || f._paused || !f.ai.enabled) continue;
      const intent = aiStep({
        self: f,
        selfPos: f.pos,
        foe: this.other(f.side),
        foePos: this.other(f.side).pos,
        arena: this.arena,
        nowMs: this.matchTimeMs,
        rng: this.rng,
      });
      f.intent.moveX = intent.moveX;
      f.intent.moveZ = intent.moveZ;
      f.intent.sprint = intent.sprint;
      f.intent.faceDeg = intent.faceDeg;
      if (intent.skill) this.queueSkill(f.side, intent.skill);
    }
    // 2) 动作推进
    for (const f of order) this.updateAction(f);
    // 3) 运动学 + 地形约束
    for (const f of this.fighters) this.updateMotion(f, dt);
    this.resolveBodyCollision();
    // 4) 自动攻击（贴身时自动出 bump）
    for (const f of order) if (!f.fallen && !f._paused) this.maybeAutoAttack(f);
    // 5) 体力/失衡恢复与倒地判定
    for (const f of this.fighters) this.updateVitals(f, dt);
    // 6) 超时判定
    if (this.state !== 'finished' && this.matchTimeMs >= this.options.timeLimitMs) {
      this.finishByTimeout();
    }
  }

  updateStripFallen(dt) {
    for (const f of this.fighters) {
      if (f.fallen) {
        f.fallT += dt;
        const g = terrainHeight(this.arena, f.pos.x, f.pos.z);
        f.motion.y = g + BODY.fallenHeightM;
      }
    }
  }

  applyHeading(f, dt) {
    const it = f.intent;
    let desired = it.faceDeg;
    if (desired === null || desired === undefined) {
      const speed = Math.hypot(f.motion.vx, f.motion.vz);
      if (speed > 0.004) desired = headingDegFromVec(f.motion.vx, f.motion.vz);
    }
    if (desired === null || desired === undefined) return;
    if (f.action && f.action.state !== 'recover') desired = f.action.dirDeg;
    const diff = signedDegDiff(desired, f.motion.headingDeg);
    const rate = BODY.turnRateDeg * SIM_DT * 1.15;
    f.motion.headingDeg = wrapDeg(f.motion.headingDeg + clamp(diff, -rate, rate));
  }

  updateMotion(f, dt) {
    const m = f.motion;
    const it = f.intent;
    const rooted = !!f.action && f.action.state === 'windup';
    const speedMul = f.stats.speed || 1;
    const wantSpeed = (it.sprint && f.stamina > 6 ? BODY.sprintSpeed : BODY.walkSpeed) * speedMul;
    const slope = terrainDrag(this.arena, f.pos.x, f.pos.z);
    const slopeMul = 1 / (1 + slope * 26);

    let ax = 0;
    let az = 0;
    if (!f.fallen && !f._paused) {
      ax = it.moveX || 0;
      az = it.moveZ || 0;
      const l = Math.hypot(ax, az);
      if (l > 1) {
        ax /= l;
        az /= l;
      }
    }
    const targetVx = ax * wantSpeed * (rooted ? 0.3 : 1);
    const targetVz = az * wantSpeed * (rooted ? 0.3 : 1);
    const accel = BODY.accel * (it.sprint ? 1.5 : 1);
    f.motion.vx = approach(f.motion.vx, targetVx, accel * dt);
    f.motion.vz = approach(f.motion.vz, targetVz, accel * dt);
    if (ax === 0 && az === 0) {
      f.motion.vx = approach(f.motion.vx, 0, BODY.friction * dt);
      f.motion.vz = approach(f.motion.vz, 0, BODY.friction * dt);
    }
    // 击退衰减
    f.kbVel[0] = approach(f.kbVel[0], 0, 30 * dt);
    f.kbVel[1] = approach(f.kbVel[1], 0, 30 * dt);

    let nx = f.pos.x + (f.motion.vx + f.kbVel[0]) * dt * slopeMul;
    let nz = f.pos.z + (f.motion.vz + f.kbVel[1]) * dt * slopeMul;
    const [cx, cz] = constrainToArena(this.arena, nx, nz, 0.0045);
    if (cx !== nx || cz !== nz) {
      const r = Math.hypot(f.pos.x, f.pos.z);
      if (r > this.arena.radius - 0.025) {
        const outward = (f.motion.vx * f.pos.x + f.motion.vz * f.pos.z) / (r || 1);
        if (outward > 0) {
          f.motion.vx *= 0.7;
          f.motion.vz *= 0.7;
          if (this.matchTimeMs - (f._lastWallBump || -999) > 250) {
            f._lastWallBump = this.matchTimeMs;
            this.emit('wall_bump', { side: f.side, at: [round3(cx), round3(cz)] });
          }
        }
      }
    }
    f.pos.x = cx;
    f.pos.z = cz;

    // 朝向
    let desired = it.faceDeg;
    if (desired === null || desired === undefined) {
      const sp = Math.hypot(m.vx, m.vz);
      if (sp > 0.005) desired = headingDegFromVec(m.vx, m.vz);
    }
    if (desired !== null && desired !== undefined) {
      if (f.action && f.action.state === 'windup') desired = f.action.dirDeg;
      if (f.action && f.action.state === 'windup') f.action.dirDeg = f.motion.headingDeg;
      const diff = signedDegDiff(desired, f.motion.headingDeg);
      const rate = (f.fallen ? BODY.fallenTurnRateDeg : BODY.turnRateDeg) * SIM_DT * (0.75 + 0.5 * speedMul);
      m.headingDeg = wrapDeg(m.headingDeg + clamp(diff, -rate, rate));
    }

    // 高度贴合地形
    const g = terrainHeight(this.arena, f.pos.x, f.pos.z);
    const targetY = g + (f.fallen ? BODY.fallenHeightM : BODY.standHeightM);
    m.y = m.y + (targetY - m.y) * Math.min(1, dt * 18);
    m.pose = f.fallen ? 'fallen' : f.action ? f.action.state : 'stand';
    m.vx = f.motion.vx;
    m.vz = f.motion.vz;

    // 冲刺体力
    if (it.sprint && Math.hypot(ax, az) > 0.35 && !f.fallen) {
      f.stamina = Math.max(0, f.stamina - BODY.sprintDrainPerSec * dt);
    }
  }

  resolveBodyCollision() {
    const a = this.A;
    const b = this.B;
    if (a.fallen || b.fallen) return;
    const dx = b.pos.x - a.pos.x;
    const dz = b.pos.z - a.pos.z;
    const d = Math.hypot(dx, dz);
    const minD = BODY.minSeparationM * (a.scale + b.scale) * 0.5;
    if (d >= minD || d < 1e-9) return;
    const overlap = minD - d;
    const nx = dx / d;
    const nz = dz / d;
    a.pos.x -= nx * overlap * 0.5;
    a.pos.z -= nz * overlap * 0.5;
    b.pos.x += nx * overlap * 0.5;
    b.pos.z += nz * overlap * 0.5;
    const [ca, cza] = constrainToArena(this.arena, a.pos.x, a.pos.z, 0.0045);
    const [cb, czb] = constrainToArena(this.arena, b.pos.x, b.pos.z, 0.0045);
    a.pos.x = ca;
    a.pos.z = cza;
    b.pos.x = cb;
    b.pos.z = czb;
  }

  updateAction(f) {
    const a = f.action;
    if (!a) return;
    const sk = SKILLS[a.skillId];
    a.elapsed += SIM_DT * 1000;
    a.totalMs = sk.windupMs + sk.activeMs + sk.recoverMs;
    a.progress = clamp(a.elapsed / a.totalMs, 0, 1);
    const phase =
      a.elapsed < sk.windupMs ? 'windup' : a.elapsed < sk.windupMs + sk.activeMs ? 'active' : 'recover';
    a.state = phase;

    if (sk.dashSpeed && phase !== 'windup') {
      const [fx, fz] = vecFromHeading(a.dirDeg * DEG);
      f.motion.vx += fx * sk.dashSpeed * 0.3;
      f.motion.vz += fz * sk.dashSpeed * 0.3;
      f.stamina = Math.max(0, f.stamina - sk.staminaCost * 0.12);
    }

    if (phase === 'active' && !a.hit) {
      const foe = this.other(f.side);
      if (!foe.fallen) {
        const dx = foe.pos.x - f.pos.x;
        const dz = foe.pos.z - f.pos.z;
        const gap = Math.hypot(dx, dz);
        const toward = headingDegFromVec(dx, dz);
        const err = Math.abs(signedDegDiff(toward, a.dirDeg));
        const reach = sk.rangeM * (0.6 + 0.4 * f.scale) + BODY.radiusM * 0.25;
        if (gap <= reach && (err <= sk.arcDeg / 2 || gap < BODY.radiusM * 2.1)) {
          a.hit = true;
          this.applyHit(f, foe, sk, gap);
        }
      }
      // 每个 active 帧只判定一次（hit 标记）
    }

    if (phase === 'recover' && sk.buff && !a.shieldApplied) {
      f.shield = { until: this.matchTimeMs + sk.buff.ms, defenseMul: sk.buff.defenseMul };
      a.shieldApplied = true;
      this.emit('shield', { side: f.side, ms: sk.buff.ms, defenseMul: sk.buff.defenseMul });
    }

    if (a.elapsed >= a.totalMs) {
      f.stamina = Math.max(0, f.stamina - sk.staminaCost * 0.5);
      f.action = null;
      this.emit('skill_end', { side: f.side, skill: { id: sk.id } });
    }
  }

  applyHit(attacker, defender, sk, gap) {
    if (this.state === 'finished') return;
    const distFactor = clamp(1 - gap / (sk.rangeM * 1.2), 0.25, 1);
    const shieldMul = defender.shield && defender.shield.until > this.matchTimeMs ? defender.shield.defenseMul : 1;
    const fallenMul = defender.fallen ? 1.6 : 1;
    const damage =
      sk.damage * attacker.stats.attack * (0.62 + 0.38 * distFactor) * defender.stats.defense * shieldMul * fallenMul;
    defender.hp = Math.max(0, defender.hp - damage);
    const bal = sk.balance * attacker.stats.attack * (0.7 + 0.3 * distFactor) * defender.stats.balanceResist * shieldMul * fallenMul;
    defender.balance += bal;
    this.stats.totalHits += 1;
    if (defender.hp > 0) defender.balanceRegenAt = this.matchTimeMs + BODY.balanceRegenDelayMs;

    const nx0 = defender.pos.x - attacker.pos.x;
    const nz0 = defender.pos.z - attacker.pos.z;
    const nrm = Math.hypot(nx0, nz0) || 1;
    const kx = nx0 / nrm;
    const kz = nz0 / nrm;
    const kb = sk.knockback / (defender.scale || 1);
    defender.kbVel = [kx * kb, kz * kb];
    defender.stamina = Math.max(0, defender.stamina - 6);
    // 中断对手的蓄力（若还在 windup）
    if (defender.action && defender.action.state === 'windup' && sk.damage >= 10) {
      this.emit('interrupted', { side: defender.side, by: attacker.side, skill: defender.action.skillId });
      defender.action = null;
      defender.cooldowns[sk.id] = defender.cooldowns[sk.id]; // 维持冷却
    }

    this.emit('hit', {
      attacker: attacker.side,
      defender: defender.side,
      skill: { id: sk.id, name: sk.name },
      damage: Math.round(damage * 10) / 10,
      balance: Math.round(bal * 10) / 10,
      balanceTotal: Math.round(defender.balance * 10) / 10,
      distance: round3(gap),
      hpLeft: Math.round(defender.hp * 10) / 10,
      direction: [round3(kx), round3(kz)],
    });
    this.emit('spark', {
      attacker: attacker.side,
      defender: defender.side,
      skill: { id: sk.id, name: sk.name },
      at: [round3(defender.pos.x), round3(defender.pos.z)],
      strength: round3(clamp(distFactor * (sk.damage / 18), 0.15, 1.3)),
    });

    if (defender.hp <= 0) {
      this.finish(attacker.side, 'ko', { hitSkill: sk.id });
    }
  }

  maybeAutoAttack(f) {
    // 手动操控的蛐蛐不自动出招：否则玩家想按技能时会被自动"顶牛"抢走动作
    // （f.controller.kind === 'manual' 时由玩家全权决定出手时机）
    if (f.controller?.kind === 'manual') return;
    if (!f.intent.autoAttack || f.action) return;
    const foe = this.other(f.side);
    if (foe.fallen) return;
    const gap = dist2D(f.pos.x, f.pos.z, foe.pos.x, foe.pos.z);
    if (gap > SKILLS.bump.rangeM * 1.05) return;
    if (this.matchTimeMs < (f.cooldowns.bump || 0)) return;
    if (f.stamina < SKILLS.bump.staminaCost) return;
    // 自动攻击偶尔跳过，让节奏有呼吸
    if (this.rng() < 0.06) return;
    this.queueSkill(f.side, 'bump', {
      faceDeg: headingDegFromVec(foe.pos.x - f.pos.x, foe.pos.z - f.pos.z),
    });
  }

  updateVitals(f, dt) {
    if (this.state === 'finished') return;
    if (!f.fallen) {
      if (f.stamina < BODY.staminaMax) f.stamina = Math.min(BODY.staminaMax, f.stamina + BODY.staminaRegenPerSec * dt);
      if (f.balance > 0 && this.matchTimeMs >= (f.balanceRegenAt || 0)) {
        f.balance = Math.max(0, f.balance - BODY.balanceRegenPerSec * dt);
      }
      if (f.balance >= 100) {
        this.knockDown(f);
        return;
      }
      if (f.hp / f.stats.maxHp < BODY.koTotalRatio) {
        this.finish(this.other(f.side).side, 'ko', { cause: 'exhaustion' });
      }
    }
  }

  knockDown(f) {
    f.fallen = true;
    f.fallT = 0;
    f.motion.fallenProgress = 0;
    f.action = null;
    f.intent.moveX = 0;
    f.intent.moveZ = 0;
    this.stats.falls += 1;
    this.emit('fall', { side: f.side, at: [round3(f.pos.x), round3(f.pos.z)] });
    this.finish(this.other(f.side).side, 'knockdown', { cause: 'balance', fallenSide: f.side });
  }

  finishByTimeout() {
    const a = this.A;
    const b = this.B;
    // 判定基准：先比剩余血量百分比，再比失衡更低者
    const pa = a.hp / a.stats.maxHp;
    const pb = b.hp / b.stats.maxHp;
    let winner;
    if (Math.abs(pa - pb) < 0.004) winner = a.balance <= b.balance ? 'A' : 'B';
    else winner = pa > pb ? 'A' : 'B';
    this.finish(winner, 'timeout');
  }

  finish(winnerSide, reason, extra = {}) {
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.winner = winnerSide;
    this.reason = reason;
    const loser = this.other(winnerSide);
    this.result = {
      winner: winnerSide,
      winnerName: this.fighter(winnerSide).displayName,
      loser: loser.side,
      loserName: loser.displayName,
      reason,
      durationMs: Math.round(this.matchTimeMs),
      hp: {
        [winnerSide]: Math.round(this.fighter(winnerSide).hp * 10) / 10,
        [loser.side]: Math.round(loser.hp * 10) / 10,
      },
      ...extra,
    };
    this.emit('ko', { side: loser.side, winner: winnerSide, reason });
    this.emit('match_end', this.result);
  }

  /** 事件游标读取 */
  eventsSince(id, limit = 100) {
    const from = Math.max(0, Number(id) || 0);
    return this.events.filter((e) => e.id > from).slice(0, limit);
  }

  get lastEventId() {
    return this.events.length ? this.events[this.events.length - 1].id : 0;
  }

  relations() {
    const out = {};
    for (const f of this.fighters) {
      const foe = this.other(f.side);
      const dx = foe.pos.x - f.pos.x;
      const dz = foe.pos.z - f.pos.z;
      const d = Math.hypot(dx, dz);
      out[f.side] = {
        x: round3(f.pos.x),
        z: round3(f.pos.z),
        y: round3(f.motion.y),
        headingDeg: round3(f.motion.headingDeg),
        facingOpponentErrDeg: round3(signedDegDiff(headingDegFromVec(dx, dz), f.motion.headingDeg)),
        opponent: foe.side,
        opponentDistance: round3(d),
        opponentBearingDeg: round3(headingDegFromVec(dx, dz)),
        opponentHeadingDeg: round3(foe.motion.headingDeg),
        opponentRelBearingDeg: round3(signedDegDiff(foe.motion.headingDeg, headingDegFromVec(-dx, -dz))),
        wallDistance: round3(this.arena.radius - Math.hypot(f.pos.x, f.pos.z)),
        ground: round3(terrainHeight(this.arena, f.pos.x, f.pos.z)),
      };
    }
    return out;
  }

  snapshot() {
    const now = Math.round(this.matchTimeMs);
    const countdown = this.state === 'countdown' ? Math.max(0, Math.ceil(this.countdownMs)) : 0;
    return {
      state: this.state,
      winner: this.winner,
      reason: this.reason,
      round: this.round,
      paused: this.paused,
      durationMs: now,
      timeLimitMs: this.options.timeLimitMs,
      remainingMs: Math.max(0, Math.round(this.options.timeLimitMs - now)),
      countdownMs: countdown,
      result: this.result,
      arena: { type: this.arena.type, radius: round3(this.arena.radius), label: this.arena.label },
      fighters: this.fighters.map((f) => fighterSnapshot(f, now)),
      relations: this.relations(),
      lastEventId: this.lastEventId,
      lastHits: this.fighters.map((f) => ({
        side: f.side,
        onOpponentMsAgo: f.lastHitOn?.[this.other(f.side).side] != null
          ? Math.max(0, Math.round(now - f.lastHitOn[this.other(f.side).side]))
          : null,
      })),
    };
  }
}
