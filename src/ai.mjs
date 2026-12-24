// 内置蛐蛐 AI：读取与玩家 API 完全相同的可观测信息，生成相同格式的意图。
// 设计原则：不读取隐藏变量（如对手冷却），只靠位置/朝向/生命这些"看得见"的信息决策。
import { clamp, signedDegDiff, headingDegFromVec, rightFromHeading, DEG } from './math.mjs';
import { AI_DIFFICULTY } from './config.mjs';
import { mulberry32 } from './math.mjs';
import { SKILLS } from './skills.mjs';

const cache = new WeakMap();

/**
 * 每个蛐蛐一个独立随机源。若共用同一个 rng，A 每次都会先抽，
 * 长期下来两侧的"运气"会系统性偏置（实测 A 侧胜率 +25pp）。
 * 种子由对局种子与 side 派生，既独立又完全可复现。
 */
export function resetAiState(fighter, rng) {
  const seed = (fighter._aiSeed = fighter._aiSeed ?? Math.floor(rng() * 0xffffffff));
  const localRng = mulberry32(seed ^ (fighter.side === 'A' ? 0x11 : 0x22));
  cache.set(fighter, {
    rng: localRng,
    nextDecisionAt: 0,
    target: null,
    mode: 'approach',
    strafeDir: localRng() < 0.5 ? -1 : 1,
    skillAt: null,
    skillId: null,
    spacingJitter: 0,
  });
}

/** 意图对象（纯 JSON，与 /intent API 同构） */
function emptyIntent(cfg) {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    faceDeg: null,
    skill: null,
    autoAttack: true,
    difficulty: cfg.difficulty || 'normal',
  };
}

export function aiStep({ self, selfPos, foe, foePos, arena, nowMs }) {
  const selfX = selfPos ? selfPos.x : self.pos.x;
  const selfZ = selfPos ? selfPos.z : self.pos.z;
  const foeX = foePos ? foePos.x : foe.pos.x;
  const foeZ = foePos ? foePos.z : foe.pos.z;
  const diff = AI_DIFFICULTY[self.controller?.difficulty] || AI_DIFFICULTY.normal;
  const foeR = foe;
  let st = cache.get(self);
  if (!st) {
    resetAiState(self, mulberry32(Math.floor(Math.random() * 0xffffffff)));
    st = cache.get(self);
  }
  const rng = st.rng;
  const out = emptyIntent(self.controller || {});

  // 翻倒/已结束：原地不动
  const finished = self.fallen || foeR.fallen;
  if (finished) {
    out.moveX = 0;
    out.moveZ = 0;
    out.faceDeg = null;
    return out;
  }

  if (nowMs >= st.nextDecisionAt) {
    st.nextDecisionAt = nowMs + diff.reactionMs + rng() * diff.reactionMs * 0.6;
    st.phaseCount = (st.phaseCount || 0) + 1;
    const dx = foeX - selfX;
    const dz = foeZ - selfZ;
    const gap = Math.hypot(dx, dz);
    const towardDeg = headingDegFromVec(dx, dz);
    const myHeading = self.motion.headingDeg;

    // 1) 失误率：随机发呆/乱走一小段时间
    if (rng() < diff.mistakeRate) {
      st.mode = 'wander';
      st.wanderUntil = nowMs + 400 + rng() * 900;
      st.strafeDir = rng() < 0.5 ? -1 : 1;
    }

    // 2) 决定是否出招（只看得到对手相对位置、自己血量与体力）
    st.skillAt = null;
    st.skillId = null;
    const closeEnough = gap < SKILLS.charge.rangeM * 0.95;
    const hpLow = self.hp / self.stats.maxHp < 0.35;
    const facingErr = Math.abs(signedDegDiff(towardDeg, myHeading));

    if (closeEnough && facingErr < 55 && self.stamina > 12) {
      const pick = {};
      // 出手意愿越高越容易走近战
      if (rng() < diff.skillUse) pick.charge = 10;
      if (gap < SKILLS.swipe.rangeM * 1.15 && rng() < diff.skillUse) pick.swipe = 6;
      if (!st.prevGuardHit && rng() < diff.guardChance && self.stamina > 26) pick.guard = 4;
      if (hpLow && rng() > 0.4) pick.guard = (pick.guard || 0) + 3;
      if (rng() < diff.aggression) pick.bump = 6;

      const ids = Object.keys(pick);
      // 难度削减：easy 有更大概率放弃这次出招机会
      if (ids.length && rng() < (1 - diff.skillUse)) {
        ids.length = 0;
      }
      if (ids.length) {
        const weights = ids.map((id) => pick[id]);
        const total = weights.reduce((a, b) => a + b, 0);
        let r = rng() * total;
        let chosen = ids[0];
        for (let i = 0; i < ids.length; i++) {
          r -= weights[i];
          if (r <= 0) {
            chosen = ids[i];
            break;
          }
        }
        st.skillId = chosen;
        // 从决策到真正出手之间还要等一段时间：难度越高，提前量越多，
        // 这样低难度蛐蛐更常"看到机会时对手已经走了"
        st.skillAt = nowMs + diff.reactionMs * (0.9 + rng() * 1.2);
        st.strafeDir = rng() < 0.65 ? st.strafeDir : -st.strafeDir;
      }
    } else if (rng() < diff.aggression * 0.25) {
      // 远距离时偶尔甩一下尾巴，制造错位
      st.strafeDir = -st.strafeDir;
    }

    // 3) 走位模式：贴近 / 拉开 / 绕侧
    if (gap > diff.preferredGapM * 1.6) st.mode = 'approach';
    else if (gap < diff.preferredGapM * 0.65) st.mode = rng() < 0.5 ? 'retreat' : 'strafe';
    else st.mode = rng() < (0.5 - diff.aggression * 0.3) ? 'strafe' : 'approach';
    st.spacingJitter = diff.preferredGapM * (rng() - 0.5) * 0.6;
  }

  if (st.wanderUntil && nowMs < st.wanderUntil) {
    out.moveX = Math.cos(nowMs / 300 + st.strafeDir) * 0.6;
    out.moveZ = Math.sin(nowMs / 350 + st.strafeDir) * 0.6;
    out.faceDeg = null;
    return out;
  }

  const dx = foeX - selfX;
  const dz = foeZ - selfZ;
  const gap = Math.hypot(dx, dz);
  const [ux, uz] = gap > 1e-6 ? [dx / gap, dz / gap] : [1, 0];
  const rox = -uz; // 与朝向垂直的切向
  const roz = ux;
  const preferred = diff.preferredGapM + st.spacingJitter;

  let mx = 0;
  let mz = 0;
  if (st.mode === 'approach') {
    const push = clamp((gap - preferred) / 0.02, 0.1, 1);
    mx = ux * push;
    mz = uz * push;
  } else if (st.mode === 'retreat') {
    const back = clamp((preferred - gap) / 0.02, 0.1, 1);
    mx = -ux * back;
    mz = -uz * back;
  } else {
    mx = rox * st.strafeDir * 0.8;
    mz = roz * st.strafeDir * 0.8;
  }

  // 边界感知：离墙太近就往罐心移动
  const fromCenter = Math.hypot(selfX, selfZ);
  if (fromCenter > arena.radius - 0.03) {
    mx += -selfX / fromCenter * 0.7;
    mz += -selfZ / fromCenter * 0.7;
  }

  // 3D 地形：对附近土丘做简单避让
  for (const o of arena.obstacles) {
    const d = Math.hypot(selfX - o.center[0], selfZ - o.center[1]);
    if (d < o.radius + 0.014) {
      const ax = selfX - o.center[0];
      const az = selfZ - o.center[1];
      const l = Math.hypot(ax, az) || 1;
      mx += (ax / l) * 0.55;
      mz += (az / l) * 0.55;
    }
  }

  // 手误：加入微小角度抖动
  if (gap > 1e-6) {
    const j = diff.jitterDeg * DEG * (rng() - 0.5);
    const c = Math.cos(j);
    const s = Math.sin(j);
    const nX = mx * c - mz * s;
    const nZ = mx * s + mz * c;
    mx = nX;
    mz = nZ;
  }
  const total = Math.hypot(mx, mz);
  if (total > 1) {
    mx /= total;
    mz /= total;
  }

  out.moveX = mx;
  out.moveZ = mz;
  // 朝向：近距离直接正对对手，远距离也正对
  out.faceDeg = headingDegFromVec(dx, dz);

  // 出招
  if (st.skillAt && nowMs >= st.skillAt) {
    out.skill = st.skillId;
    st.skillAt = null;
    st.skillId = null;
  }

  // 朝对手侧翼绕步：保证每侧有稳定的战术相位（奇数/偶数相位不同方向）
  if (st.mode === 'strafe') {
    const dir = ((st.phaseCount || 0) % 2 === 0) ? 1 : -1;
    out.moveX = mx + rox * dir * 0.25;
    out.moveZ = mz + roz * dir * 0.25;
    const l2 = Math.hypot(out.moveX, out.moveZ);
    if (l2 > 1) {
      out.moveX /= l2;
      out.moveZ /= l2;
    }
  }

  // 体力告急时停止冲刺
  out.sprint = self.stamina < 25 ? false : gap > 0.06;
  return out;
}

/** 辅助求右侧向量的 re-export，供前端 AI 复现使用 */
export function aiRight(rad) {
  return rightFromHeading(rad);
}
