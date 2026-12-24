// 技能定义（共享）：纯数据 + 小型辅助函数。
// 单位：距离米、角度度、时间毫秒。
//
// damage:   命中瞬间掉血（按 distance 衰减）
// balance:  命中瞬间累计失衡值（累计 > 100 触发翻倒）
// knockback:命中的击退初速度（米/秒）
// windup/active/recover: 动作阶段时长，命令发出后必须过完 windup 才命中

export const SKILLS = {
  bump: {
    id: 'bump',
    name: '顶牛',
    icon: '⇢',
    cost: 0,
    cooldownMs: 320,
    rangeM: 0.03,
    arcDeg: 72,
    damage: 5,
    balance: 8,
    knockback: 0.058,
    windupMs: 90,
    activeMs: 60,
    recoverMs: 100,
    staminaCost: 7,
    desc: '两头相抵。几乎零成本的基础碰撞，把对手推开、积累少量失衡。',
  },
  charge: {
    id: 'charge',
    name: '冲撞',
    icon: '➤',
    cost: 24,
    cooldownMs: 1600,
    rangeM: 0.088,
    arcDeg: 32,
    damage: 18,
    balance: 30,
    knockback: 0.2,
    windupMs: 260,
    activeMs: 120,
    recoverMs: 300,
    dashSpeed: 0.27,
    staminaCost: 12,
    desc: '蓄力向前直线冲撞，伤害与击退都很可观，但出手慢、恢复期长（露出破绽）。',
  },
  swipe: {
    id: 'swipe',
    name: '甩鞭',
    icon: '↯',
    cost: 18,
    cooldownMs: 1100,
    rangeM: 0.037,
    arcDeg: 235,
    damage: 11,
    balance: 16,
    knockback: 0.11,
    windupMs: 150,
    activeMs: 80,
    recoverMs: 240,
    staminaCost: 9,
    desc: '触须横扫贴身一圈，主要作用是拍掉对手的架势（高失衡）。',
  },
  guard: {
    id: 'guard',
    name: '振翅威吓',
    icon: '◈',
    cost: 26,
    cooldownMs: 2600,
    rangeM: 0.06,
    arcDeg: 100,
    damage: 4,
    balance: 40,
    knockback: 0.012,
    windupMs: 120,
    activeMs: 90,
    recoverMs: 260,
    staminaCost: 10,
    buff: { ms: 3800, defenseMul: 0.42 },
    desc: '张开翅膀震声亮威。此后的短时间里受到的伤害与失衡都只有 42%，同时大幅威吓正前方对手。',
  },
};

export const SKILL_LIST = Object.values(SKILLS);
export const DEFAULT_SKILL_IDS = ['bump', 'charge', 'swipe', 'guard'];

export function skillById(id) {
  return SKILLS[id] || null;
}

export function invalidSkillError(id) {
  return {
    code: 'SKILL_NOT_FOUND',
    message: `未知技能：${id}。可用技能：${Object.keys(SKILLS).join(', ')}`,
  };
}
