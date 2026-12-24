// 从 GLB 里读部件包围盒（只读 accessor 的 min/max，不需要解析顶点）。
// 单独放一个模块，便于 smoke / animation-check 共用。
export function readGltfPartBounds(buf, names) {
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
  const meshOf = {};
  gltf.nodes.forEach((n) => {
    if (n.mesh !== undefined) meshOf[n.name] = n.mesh;
  });
  const out = {};
  for (const name of names) {
    const mi = meshOf[name];
    if (mi === undefined) continue;
    const prim = gltf.meshes[mi].primitives[0];
    const a = gltf.accessors[prim.attributes.POSITION];
    out[name] = { min: a.min, max: a.max };
  }
  return out;
}

/** 包围盒尺寸（转成毫米，sculta 导出时已缩放到米） */
export function boundsSizeMm(b) {
  return [(b.max[0] - b.min[0]) * 1000, (b.max[1] - b.min[1]) * 1000, (b.max[2] - b.min[2]) * 1000];
}

export function gltfNodeNames(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
  return new Set(gltf.nodes.map((n) => n.name));
}
