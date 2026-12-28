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
      // T9 腹侧可读性：原 #54270f 的线性亮度只有 0.034（G 通道 0x27 仅 0.0199），
      // 与 assassin 的 0.14、ironfrost 的 0.24 差 4~7 倍 —— 同一盏罐底反光下
      // tiger 的腹面仍然读不出来（T9 实测 vent 可见躯干 ≥32 仅 24.9%，目标 +15pp
      // 达不到）。提到 #7d421c（线性亮度 0.098）后三款站在同一档，体色仍然是
      // 三款里最暗的赤砂，色相（H≈20°）与 accent/highlight 的暖锈体系不变。
      body: '#7d421c',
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
      // 玄青：深墨绿的"青"。原 #1b2a1e 线性亮度只有 0.020，在暗场 + ACES 曝光
      // 0.66 下整只压成黑块（T7 截图实测 side/iso p50=18/255，只剩翅面一条高光）。
      // 提到 #4a6b52（0.126），与 tiger 的 0.034、ironfrost 的 0.245 拉开成
      // "暗/中/亮"三档明度，颜色和轮廓同时可辨。
      body: '#4a6b52',
      accent: '#6d9276',
      highlight: '#b7d0b4',
      wing: '#3a5442',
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
      // 霜蓝灰 + 铁锈高光：三款里唯一偏冷的色系，暗场下与赤/青两色不混。
      // body 从 #3a4148 两度提到 #7e8996：场景主光全是暖色（#ffebd2/#ff9450/#ffcf9a），
      // 冷色物体在线性空间里几乎不被照亮 —— 旧值渲染出来是一团纯黑剪影
      // （T7 截图回归实测铁甲 side p50 仅 31/255、p25=7，iso 完全看不出腿）。
      // 冷色想"看得见"，基线明度必须抬到与暖色系同档，色相靠 accent/wing 保。
      body: '#7e8996',
      accent: '#a3b3c0',
      highlight: '#e2edf4',
      wing: '#8b98a4',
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
