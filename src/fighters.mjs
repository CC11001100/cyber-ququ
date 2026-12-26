// 两份默认蛐蛐 "基因"（不同重量档位），以及快照/工具函数。
import { BODY } from './config.mjs';
import { clamp } from './math.mjs';

export const FIGHTER_VARIANTS = {
  tiger: {
    id: 'tiger',
    displayName: '赤砂将军',
    tagline: '重型 · 顶翻型',
    archetype: '顶翻型',
    size: 1.08,
    palette: {
      body: '#54270f',
      accent: '#9a3d1c',
      highlight: '#d08b4a',
      wing: '#7d5128',
      eye: '#0a0806',
    },
    stats: { maxHp: 108, attack: 1.04, defense: 0.88, speed: 0.95, balanceResist: 0.96 },
    body: { ...BODY },
    skills: ['bump', 'charge', 'swipe', 'guard'],
    ai: { aggression: 0.84, preferredGapM: 0.023, guardChance: 0.45 },
  },
  assassin: {
    id: 'assassin',
    displayName: '玄青刺客',
    tagline: '轻量 · 闪袭型',
    archetype: '闪袭型',
    size: 0.93,
    palette: {
      body: '#1b2a1e',
      accent: '#33503a',
      highlight: '#8aa06b',
      wing: '#3b4a30',
      eye: '#0a0806',
    },
    stats: { maxHp: 108, attack: 1.03, defense: 0.9, speed: 1.14, balanceResist: 1.0 },
    body: { ...BODY },
    skills: ['bump', 'charge', 'swipe', 'guard'],
    ai: { aggression: 0.58, preferredGapM: 0.028, guardChance: 0.3 },
  },
  // 铁甲霜虬：第三个品种。定位是「重甲 · 守桩型」——比 tiger 更慢、更能扛、
  // 更不容易被顶翻，但攻击低。与前两款形成三角形：
  //   tiger    顶翻型（攻高、平衡低）
  //   assassin 闪袭型（速度最快、最脆）
  //   ironfrost 守桩型（速度最慢、最抗顶、输出最低）
  // 体型 size 1.16 是三款里最大的，与模型剪影（最矮最宽，体长宽比 1.75）一致：
  // 矮而宽在俯视图上占地最广，冲撞时也最难被从侧面掀翻。
  ironfrost: {
    id: 'ironfrost',
    displayName: '铁甲霜虬',
    tagline: '重甲 · 守桩型',
    archetype: '守桩型',
    size: 1.16,
    palette: {
      // 霜蓝灰 + 铁锈高光：三款里唯一偏冷的色系，暗场下与赤/青两色不混
      body: '#3a4148',
      accent: '#5e7580',
      highlight: '#b9cdd6',
      wing: '#46545c',
      eye: '#0a0806',
    },
    // 数值经平衡性回归迭代拟定：初版 defense 1.14 / balanceResist 1.24 /
    // maxHp 124 在 normal 难度下对 assassin 形成 68% 的系统性偏差
    // （刺客打不动、拖到时间耗尽判负）。收窄到下面一档后回到 35%~65%。
    stats: { maxHp: 110, attack: 0.95, defense: 1.04, speed: 0.86, balanceResist: 1.14 },
    body: { ...BODY },
    skills: ['bump', 'charge', 'swipe', 'guard'],
    ai: { aggression: 0.4, preferredGapM: 0.019, guardChance: 0.7 },
  },
};

export const VARIANT_IDS = Object.keys(FIGHTER_VARIANTS);

export function resolveVariantKey(value) {
  if (!value) return null;
  const v = String(value).toLowerCase();
  if (FIGHTER_VARIANTS[v]) return v;
  for (const [k, def] of Object.entries(FIGHTER_VARIANTS)) {
    if (def.displayName === value) return k;
  }
  return null;
}

/** 生成运行时蛐蛐状态（可复制、纯 JSON） */
export function createFighterRuntime(variant, side, options = {}) {
  const v = typeof variant === 'string' ? FIGHTER_VARIANTS[variant] : variant;
  if (!v) throw new Error('未知蛐蛐品种：' + variant);
  const scale = v.size || 1;
  const maxHp = v.stats.maxHp;
  const skills = new Set(v.skills);
  const bodySpec = { ...v.body, ...(options.body || {}) };
  return {
    side,
    variantId: v.id,
    displayName: options.displayName || v.displayName,
    scale,
    stats: {
      maxHp,
      attack: v.stats.attack,
      defense: v.stats.defense,
      speed: v.stats.speed,
      balanceResist: v.stats.balanceResist,
    },
    hp: maxHp,
    stamina: BODY.staminaMax,
    balance: 0,
    balanceRegenAt: 0,
    shield: null, // { until, defenseMul }
    fallen: false,
    fallenAt: null,
    motion: { vx: 0, vz: 0, headingDeg: 0, verticalVel: 0, y: BODY.standHeightM, pose: 'stand' },
    intent: {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      faceDeg: null,
      skill: null,
      autoAttack: false,
    },
    action: null, // { skillId, phase, t, tMs, hit:false }
    cooldowns: {}, // skillId -> readyAt (ms)
    lastHitOn: {}, // target side -> ms
    kbVel: [0, 0], // 击退速度
    bodySpec,
    skills: [...v.skills].filter((s) => skills.has(s)),
    controller: options.controller || { kind: 'ai', difficulty: 'normal' },
  };
}

export function clampIntent(intent, vt) {
  if (!intent) return null;
  const x = Number.isFinite(intent.moveX) ? clamp(intent.moveX, -1, 1) : 0;
  const z = Number.isFinite(intent.moveZ) ? clamp(intent.moveZ, -1, 1) : 0;
  const l = Math.hypot(x, z);
  void vt;
  if (l > 1) return { moveX: x / l, moveZ: z / l };
  return { moveX: x, moveZ: z };
}

export function fighterSnapshot(f, nowMs) {
  if (!f) return null;
  const a = f.action;
    const cds = {};
  const cooldownRemaining = {};
  for (const [id, readyAt] of Object.entries(f.cooldowns)) {
    const left = Math.max(0, Math.ceil(readyAt - nowMs));
    cds[id] = left;
    cooldownRemaining[id] = Math.round(left / 10) / 100;
  }
  return {
    side: f.side,
    name: f.displayName,
    variant: f.variantId,
    hp: Math.round(f.hp * 10) / 10,
    maxHp: f.stats.maxHp,
    hpPct: Math.round((f.hp / f.stats.maxHp) * 1000) / 10,
    stamina: Math.round(f.stamina * 10) / 10,
    balance: Math.round(Math.min(100, f.balance)),
    fallen: f.fallen,
    shieldMs: f.shield ? Math.max(0, Math.round(f.shield.until - nowMs)) : 0,
    paused: !!f._paused,
    skills: f.skills.map((id) => ({ id, cooldownMs: cds[id] })),
    cooldownsMs: cooldownRemaining,
    action: a && a.state !== 'idle' ? { id: a.skillId, phase: a.state, pct: Math.round(a.progress * 100) } : null,
    lastAction: f.lastActionMs ? Math.max(0, Math.round(nowMs - f.lastActionMs)) : null,
    controller: f.controller || null,
  };
}
