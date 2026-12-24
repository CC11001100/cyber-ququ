// 地形与关卡：预制蛐蛐罐 + 自定义 JSON。所有函数纯逻辑，无 THREE 依赖。
import { ARENA_PRESET } from './config.mjs';
import { clamp, round3 } from './math.mjs';

/**
 * 归一化一个关卡描述，接受用户自定义 JSON。
 * 约定：坐标 [x, z]（米，原点为罐底中心）；headingDeg 0 = +X。
 */
export function normalizeArena(input = {}) {
  const base = structuredClone(ARENA_PRESET);
  const a = { ...base };
  if (input.type && input.type !== 'circular') {
    throw Object.assign(new Error(`暂只支持圆形蛐蛐罐（type=circular），收到：${input.type}`), {
      code: 'INVALID_ARENA',
    });
  }
  if (Number.isFinite(input.radius)) {
    a.radius = clamp(input.radius, 0.06, 0.3);
  }
  if (Number.isFinite(input.wallHeight)) a.wallHeight = clamp(input.wallHeight, 0.02, 0.3);
  if (Number.isFinite(input.wallThickness)) a.wallThickness = clamp(input.wallThickness, 0.002, 0.02);
  if (typeof input.label === 'string') a.label = input.label;
  if (typeof input.surface === 'string') a.surface = input.surface;

  // 出生点：支持 [x,z] 或 { x, z, headingDeg }
  const parseSpawn = (raw, fallback) => {
    if (!raw) return fallback;
    if (Array.isArray(raw) && raw.length >= 2) {
      return {
        x: clamp(Number(raw[0]), -a.radius, a.radius),
        z: clamp(Number(raw[1]), -a.radius, a.radius),
        headingDeg: Number(raw[2]) || 0,
      };
    }
    if (typeof raw === 'object') {
      return {
        x: clamp(Number(raw.x) || 0, -a.radius, a.radius),
        z: clamp(Number(raw.z) || 0, -a.radius, a.radius),
        headingDeg: Number(raw.headingDeg) || 0,
      };
    }
    return fallback;
  };
  a.spawn = {
    A: parseSpawn(input.spawnA, base.spawn.A),
    B: parseSpawn(input.spawnB, base.spawn.B),
  };

  // 障碍物：支持数组，只有 mound(土丘) 一个类型，也可指定 box 便于可视化
  const obs = Array.isArray(input.obstacles) ? input.obstacles : base.obstacles;
  a.obstacles = obs
    .filter((o) => o && typeof o === 'object')
    .slice(0, 12)
    .map((o, i) => {
      const c = Array.isArray(o.center) ? o.center : Array.isArray(o.at) ? o.at : [0, 0];
      return {
        id: String(o.id || `obs_${i}`).slice(0, 32),
        kind: 'mound',
        label: String(o.label || '').slice(0, 24) || undefined,
        center: [clamp(Number(c[0]) || 0, -a.radius, a.radius), clamp(Number(c[1]) || 0, -a.radius, a.radius)],
        radius: clamp(Number(o.radius) || 0.012, 0.004, 0.05),
        height: clamp(Number(o.height) || 0.003, 0.0005, 0.03),
        material: o.material === 'jade' || o.material === 'amber' ? o.material : 'ash',
      };
    });
  return a;
}

/** 地形高度：当前位置地面（含土丘）+ 相对米 */
export function terrainHeight(arena, x, z) {
  let h = arena.floorY;
  for (const o of arena.obstacles) {
    const d = Math.hypot(x - o.center[0], z - o.center[1]);
    if (d >= o.radius) continue;
    const t = 1 - d / o.radius; // 0..1，mound 为平滑鼓包
    h = Math.max(h, arena.floorY + o.height * t * t);
  }
  return h;
}

/** 地面坡度（无量纲），用于移动时减速和视觉倾斜 */
export function terrainGradient(arena, x, z) {
  const e = 0.0025;
  const gx = (terrainHeight(arena, x + e, z) - terrainHeight(arena, x - e, z)) / (2 * e);
  const gz = (terrainHeight(arena, x, z + e) - terrainHeight(arena, x, z - e)) / (2 * e);
  return { gx, gz, magnitude: Math.hypot(gx, gz) };
}

/**
 * 把点限制在罐内，同时推开土丘（防止站在土丘里）。
 * wallPad 为距离罐壁的额外间距。
 */
export function constrainToArena(arena, x, z, radiusPad = 0) {
  let px = x;
  let pz = z;
  const maxR = arena.radius - radiusPad;
  const r = Math.hypot(px, pz);
  if (r > maxR && r > 1e-9) {
    px = (px / r) * maxR;
    pz = (pz / r) * maxR;
  }
  for (const o of arena.obstacles) {
    const dx = px - o.center[0];
    const dz = pz - o.center[1];
    const d = Math.hypot(dx, dz);
    const need = o.radius + radiusPad * 0.55;
    if (d < need && d > 1e-9) {
      px = o.center[0] + (dx / d) * need;
      pz = o.center[1] + (dz / d) * need;
    }
  }
  // 障碍推挤后可能又出界，二次修正
  const r2 = Math.hypot(px, pz);
  if (r2 > maxR && r2 > 1e-9) {
    px = (px / r2) * maxR;
    pz = (pz / r2) * maxR;
  }
  return [px, pz];
}

/** 生成渲染用地面网格高度数据（前端 direct 构建顶点） */
export function groundHeightGrid(arena, segments = 64, sizeM = null) {
  const S = sizeM || arena.radius * 2;
  const out = { segments, size: S, heights: new Float32Array((segments + 1) * (segments + 1)) };
  let i = 0;
  for (let iz = 0; iz <= segments; iz++) {
    for (let ix = 0; ix <= segments; ix++) {
      const x = -S / 2 + (ix / segments) * S;
      const z = -S / 2 + (iz / segments) * S;
      out.heights[i++] = terrainHeight(arena, x, z);
    }
  }
  return out;
}

/** 完整地形描述（REST /api/v1/arena 与 WELCOME 使用） */
export function describeArena(arena, ground = null) {
  return {
    type: arena.type,
    label: arena.label,
    radius: round3(arena.radius),
    diameter: round3(arena.radius * 2),
    wallHeight: round3(arena.wallHeight),
    wallThickness: round3(arena.wallThickness),
    floorY: arena.floorY,
    surface: arena.surface,
    spawn: {
      A: { x: round3(arena.spawn.A.x), z: round3(arena.spawn.A.z), headingDeg: round3(arena.spawn.A.headingDeg) },
      B: { x: round3(arena.spawn.B.x), z: round3(arena.spawn.B.z), headingDeg: round3(arena.spawn.B.headingDeg) },
    },
    obstacles: arena.obstacles.map((o) => ({
      id: o.id,
      kind: o.kind,
      label: o.label || null,
      center: [round3(o.center[0]), round3(o.center[1])],
      radius: round3(o.radius),
      height: round3(o.height),
      material: o.material,
    })),
    ground: ground
      ? {
          kind: 'heightgrid',
          xzSize: round3(ground.size),
          segments: ground.segments,
          heights: Array.from(ground.heights, round3),
        }
      : null,
    collision: {
      body: 'capsule-2d',
      wall: 'circle',
      obstacles: 'disc-pushout',
    },
  };
}
