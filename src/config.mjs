// 全局配置：世界单位统一为「米 / 秒 / 度」，坐标 Y 轴向上。
// 蛐蛐罐直径约 26 cm，蛐蛐体长约 4 cm，与真实斗蛐蛐比例接近。

export const PROTOCOL_VERSION = 1;
export const API_VERSION = 'v1';

/** 服务端仿真固定步长（120 Hz），与真实时间解耦，保证确定性 */
export const SIM_HZ = 120;
export const SIM_DT = 1 / SIM_HZ;

/** 状态广播频率（WebSocket 推送） */
export const BROADCAST_HZ = 30;

export const DEFAULT_PORT = 8787;

/** 蛐蛐身体基准参数 */
export const BODY = {
  lengthM: 0.042,
  radiusM: 0.0092, // 平面近似半径，用于体间碰撞与射线
  standHeightM: 0.0056, // 身体中心离地高度
  fallenHeightM: 0.0034,
  walkSpeed: 0.052,
  sprintSpeed: 0.1,
  backwardSpeedFactor: 0.55,
  accel: 1.4,
  friction: 9,
  turnRateDeg: 420,
  fallenTurnRateDeg: 120,
  staminaMax: 100,
  staminaRegenPerSec: 16,
  sprintDrainPerSec: 24,
  balanceMax: 100,
  balanceRegenPerSec: 22,
  balanceRegenDelayMs: 650,
  minSeparationM: 0.0184,
  koTotalRatio: 0.04, // 总体血量低于 4% 也判负
};

/** 关卡（蛐蛐罐）基础配置 */
export const ARENA_PRESET = {
  type: 'circular',
  label: '青龙蛐蛐罐',
  radius: 0.132,
  wallHeight: 0.118,
  wallThickness: 0.006,
  floorY: 0,
  surface: 'fine-sand',
  spawn: {
    A: { x: -0.05, z: 0, headingDeg: 0 },
    B: { x: 0.05, z: 0, headingDeg: 180 },
  },
  obstacles: [
    {
      id: 'mound_jade',
      kind: 'mound',
      label: '青玉碎',
      center: [0.058, -0.05],
      radius: 0.015,
      height: 0.0042,
      material: 'jade',
    },
    {
      id: 'mound_amber',
      kind: 'mound',
      label: '琥珀渣',
      center: [-0.064, 0.054],
      radius: 0.012,
      height: 0.0032,
      material: 'amber',
    },
    {
      id: 'mound_ash',
      kind: 'mound',
      label: '灰砂丘',
      center: [0.016, 0.084],
      radius: 0.017,
      height: 0.005,
      material: 'ash',
    },
  ],
};

export const MATCH_DEFAULTS = {
  timeLimitMs: 75000,
  countdownMs: 3200,
  rematchDelayMs: 9000,
  autoRematch: true,
  seed: 20261224,
  names: { A: '赤砂将军', B: '玄青刺客' },
  controllers: {
    A: { kind: 'ai', difficulty: 'hard' },
    B: { kind: 'ai', difficulty: 'normal' },
  },
};

/** AI 难度档位 */
export const AI_DIFFICULTY = {
  easy: {
    reactionMs: 280,
    mistakeRate: 0.24,
    aggression: 0.38,
    skillUse: 0.28,
    guardChance: 0.12,
    preferredGapM: 0.03,
    jitterDeg: 18,
  },
  normal: {
    reactionMs: 150,
    mistakeRate: 0.1,
    aggression: 0.62,
    skillUse: 0.55,
    guardChance: 0.3,
    preferredGapM: 0.026,
    jitterDeg: 10,
  },
  hard: {
    reactionMs: 75,
    mistakeRate: 0.035,
    aggression: 0.84,
    skillUse: 0.85,
    guardChance: 0.5,
    preferredGapM: 0.023,
    jitterDeg: 4,
  },
};

/** 控制通道固定标识：API 用 socket 名寻址蛐蛐 */
export const SOCKETS = [
  { id: 'ququ:left', side: 'A', label: '左位' },
  { id: 'ququ:right', side: 'B', label: '右位' },
];

export const HOST_DEFAULT = '127.0.0.1';

/** 所有会让蛐蛐"倒下"的事件提示语 */
export const VERBS = {
  fell: '翻倒',
  ko: '败北',
};
