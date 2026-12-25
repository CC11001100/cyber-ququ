// 从 GLB 里读部件包围盒。
//
// 两个坑（都踩过，务必保留这里的实现）：
// 1) sculta 导出时对"几何完全相同的部件"做实例化——几份 node 共用同一个
//    mesh/accessor，各自靠 node.translation / rotation / scale 定位。只读
//    accessor 的 min/max 会拿到"模板"的包围盒，左右两侧部件看起来一样、
//    位置全错（曾经让 smoke 的比例断言与检视截图都失真）。
// 2) 官方规范允许 3×4 列主序矩阵 node.matrix 替代 TRS，解析时要两者都认。
//
// 所以这里把每个 node 的本地变换作用在 accessor min/max 的 8 个角点上，
// 取包住全部角点的轴对齐盒。模型里没有 node.children（所有部件平铺在根下），
// 一旦出现父子层级需要再补递归。
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a, b) {
  // 列主序 4×4 矩阵相乘：out = a * b
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

function nodeMatrix(n) {
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const r = n.rotation || [0, 0, 0, 1]; // xyzw
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const R = [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1,
  ];
  const S = [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1];
  const RS = mul(R, S);
  RS[12] = t[0];
  RS[13] = t[1];
  RS[14] = t[2];
  return RS;
}

function transformCorners(min, max, m) {
  const xs = [min[0], max[0]], ys = [min[1], max[1]], zs = [min[2], max[2]];
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const x of xs) for (const y of ys) for (const z of zs) {
    const p = [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ];
    for (let i = 0; i < 3; i++) {
      if (p[i] < lo[i]) lo[i] = p[i];
      if (p[i] > hi[i]) hi[i] = p[i];
    }
  }
  return { min: lo, max: hi };
}

function parseGltf(buf) {
  const jsonLen = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
}

export function readGltfPartBounds(buf, names) {
  const gltf = parseGltf(buf);
  const out = {};
  for (const n of gltf.nodes) {
    if (n.mesh === undefined) continue;
    if (names && !names.includes(n.name)) continue;
    const prim = gltf.meshes[n.mesh].primitives[0];
    const a = gltf.accessors[prim.attributes.POSITION];
    const m = nodeMatrix(n);
    const isIdentity = !n.matrix && !n.translation && !n.rotation && !n.scale;
    out[n.name] = isIdentity ? { min: a.min.slice(), max: a.max.slice() } : transformCorners(a.min, a.max, m);
  }
  return out;
}

/** 包围盒尺寸（转成毫米，sculta 导出时已缩放到米） */
export function boundsSizeMm(b) {
  return [(b.max[0] - b.min[0]) * 1000, (b.max[1] - b.min[1]) * 1000, (b.max[2] - b.min[2]) * 1000];
}

export function gltfNodeNames(buf) {
  return new Set(parseGltf(buf).nodes.map((n) => n.name));
}
