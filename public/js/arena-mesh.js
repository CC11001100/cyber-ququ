// 蛐蛐罐与地面：全部用代码生成几何体/顶点色（无外部贴图）。
import * as THREE from 'three';

const SEG = 96;

function moundHeight(arena, x, z) {
  let h = 0;
  for (const o of arena.obstacles) {
    const d = Math.hypot(x - o.center[0], z - o.center[1]);
    if (d < o.radius) {
      const t = 1 - d / o.radius;
      h = Math.max(h, o.height * t * t);
    }
  }
  return h;
}

/** 程序化砂土贴图：Canvas 绘制，零外部资源 */
let _sandTex = null;
function sandTexture() {
  if (_sandTex) return _sandTex;
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#8a7a60';
  ctx.fillRect(0, 0, size, size);
  // 百万级小砂粒
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    const v = rand();
    // 基础颗粒 + 少量亮点
    let n = 0.72 + v * 0.5;
    if (v > 0.992) n = 1.55;
    else if (v < 0.01) n = 0.45;
    d[i * 4] = Math.min(255, d[i * 4] * n);
    d[i * 4 + 1] = Math.min(255, d[i * 4 + 1] * n);
    d[i * 4 + 2] = Math.min(255, d[i * 4 + 2] * n);
  }
  ctx.putImageData(img, 0, 0);
  // 大尺度斑驳
  for (let i = 0; i < 60; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 14 + rand() * 44;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rand() > 0.5;
    g.addColorStop(0, dark ? 'rgba(50,40,28,0.22)' : 'rgba(190,175,145,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  _sandTex = tex;
  return tex;
}

/** 地面：径向网格（边界正好落在罐壁处，没有锯齿），顶点色做砂土质感 */
function buildGround(arena) {
  const R = arena.radius;
  const rings = 96;
  const segs = 192;
  const positions = [];
  const colors = [];
  const indices = [];
  const cSand = new THREE.Color('#5e4f39');
  const cDark = new THREE.Color('#33291c');
  const cLight = new THREE.Color('#7d6d51');
  const cJade = new THREE.Color('#4a6150');
  const cAmber = new THREE.Color('#8a5c24');
  const cAsh = new THREE.Color('#4c463a');
  const tmp = new THREE.Color();

  const uvs = [];
  // 中心点
  positions.push(0, 0, 0);
  colors.push(cSand.r, cSand.g, cSand.b);
  uvs.push(0.5, 0.5);

  for (let ri = 1; ri <= rings; ri++) {
    // 外圈分布更密，边缘更平滑
    const rt = ri / rings;
    const r = R * Math.pow(rt, 0.92);
    for (let si = 0; si < segs; si++) {
      const a = (si / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = moundHeight(arena, x, z);
      positions.push(x, h, z);
      uvs.push(0.5 + x / (R * 2), 0.5 + z / (R * 2));

      // 顶点色只负责整体明暗（中心亮、外圈暗），细节交给贴图
      tmp.copy(cSand);
      tmp.multiplyScalar(0.62 + 0.34 * Math.pow(1 - rt, 1.2));
      for (const o of arena.obstacles) {
        const d = Math.hypot(x - o.center[0], z - o.center[1]);
        if (d < o.radius * 1.35) {
          const amount = 1 - d / (o.radius * 1.35);
          const tint = o.material === 'jade' ? cJade : o.material === 'amber' ? cAmber : cAsh;
          tmp.lerp(tint, amount * amount * 0.8);
        }
      }
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const vIdx = (ri, si) => (ri === 0 ? 0 : 1 + (ri - 1) * segs + (si % segs));
  // 从上方俯视需要逆时针绕序，法线才会朝上
  // 中心扇形：绕序必须与外圈三角形一致，否则法线朝下被背面剔除，中心会露出黑洞
  for (let si = 0; si < segs; si++) {
    indices.push(0, vIdx(1, si + 1), vIdx(1, si));
  }
  for (let ri = 1; ri < rings; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = vIdx(ri, si);
      const b = vIdx(ri, si + 1);
      const c = vIdx(ri + 1, si);
      const d = vIdx(ri + 1, si + 1);
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    map: sandTexture(),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** 罐壁：内壁渐变 + 外壁深色 + 顶沿 + 金线 */
function buildWall(arena) {
  const group = new THREE.Group();
  const R = arena.radius;
  const H = arena.wallHeight;
  const T = arena.wallThickness;
  const radialSegs = 160;

  // 内壁（从罐底向上渐变：深釉 -> 暖褐）
  const innerGeo = new THREE.CylinderGeometry(R, R, H, radialSegs, 1, true);
  const pos = innerGeo.attributes.position;
  const colors = [];
  const cBtm = new THREE.Color('#120c07');
  const cMid = new THREE.Color('#31210f');
  const cRim = new THREE.Color('#4a331c');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y + H / 2) / H;
    c.copy(cBtm).lerp(cMid, Math.min(1, t * 1.7));
    if (t > 0.62) c.lerp(cRim, (t - 0.62) / 0.38);
    colors.push(c.r, c.g, c.b);
  }
  innerGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const innerMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    metalness: 0.2,
    side: THREE.BackSide,
    transparent: false,
  });
  const inner = new THREE.Mesh(innerGeo, innerMat);
  inner.position.y = H / 2;
  inner.receiveShadow = true;
  group.add(inner);

  // 外壁省略：内壁用 BackSide，从外部看是透明的，便于俯视观战
  // 顶沿
  const rimGeo = new THREE.RingGeometry(R - 0.0005, R + T, radialSegs, 1);
  const rimMat = new THREE.MeshStandardMaterial({ color: '#4a3520', roughness: 0.45, metalness: 0.25 });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = H;
  rim.castShadow = true;
  group.add(rim);

  // 金色细环（釉口线）
  const ringGeo = new THREE.TorusGeometry(R + T * 0.4, T * 0.22, 6, radialSegs);
  const ringMat = new THREE.MeshStandardMaterial({ color: '#b9964f', roughness: 0.3, metalness: 0.75 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = H - 0.0008;
  group.add(ring);
  return group;
}

/** 罐外桌面 */
function buildTable(arena) {
  const geo = new THREE.RingGeometry(arena.radius + arena.wallThickness, 6.0, 96, 1);
  const mat = new THREE.MeshStandardMaterial({ color: '#100c08', roughness: 0.95, metalness: 0.03 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.0005;
  mesh.receiveShadow = true;
  return mesh;
}

export function createArena(arena) {
  const root = new THREE.Group();
  const ground = buildGround(arena);
  root.add(ground);
  root.add(buildWall(arena));
  root.add(buildTable(arena));

  // 远景：深色圆盘模拟"桌面之外的黑暗"
  const far = new THREE.Mesh(
    new THREE.CircleGeometry(6.5, 32),
    new THREE.MeshBasicMaterial({ color: '#070604' })
  );
  far.rotation.x = -Math.PI / 2;
  far.position.y = -0.002;
  root.add(far);
  return { root, ground };
}

export function groundHeight(arena, x, z) {
  return moundHeight(arena, x, z);
}
