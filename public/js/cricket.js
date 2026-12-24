// 蛐蛐模型：从本地 GLB 加载（由 sculta 生成），按品种染材质并做程序化动作。
// 已核对 GLB 轴向：+X 为头尾长轴（头在 +X），+Y 为向上，脚底在 y≈0，单位米。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL_URL = '/assets/models/cricket.glb';

const MATERIAL_RULES = {
  body: { body: true },
  head: { body: true, darken: 0.06 },
  eye: { color: '#141010', roughness: 0.16, metalness: 0.7 },
  antenna: { darken: 0.55 },
  cerci: { darken: 0.5 },
  leg: { darken: 0.45 },
  wing: { wing: true },
};

function tint(baseMat, rule, palette) {
  const mat = baseMat.clone();
  mat.vertexColors = false;
  const pBody = new THREE.Color(palette.body);
  const pWing = new THREE.Color(palette.wing);
  if (rule.body) {
    mat.color.copy(pBody);
    if (rule.darken) mat.color.lerp(new THREE.Color('#000000'), rule.darken);
    mat.roughness = 0.78;
    mat.metalness = 0.04;
  } else if (rule.wing) {
    mat.color.copy(pWing).multiplyScalar(0.75);
    mat.roughness = 0.72;
    mat.metalness = 0.12;
  } else if (rule.color) {
    mat.color.set(rule.color);
    mat.roughness = rule.roughness ?? 0.3;
    mat.metalness = rule.metalness ?? 0.4;
  } else {
    mat.color.copy(pBody).lerp(new THREE.Color('#000000'), rule.darken ?? 0.45);
    mat.roughness = 0.78;
    mat.metalness = 0.04;
  }
  mat.side = THREE.DoubleSide;
  return mat;
}

export async function loadCricketTemplate() {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(MODEL_URL);
  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const parts = [];
  let triangles = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      const geo = o.geometry.clone();
      triangles += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
      parts.push({ name: o.name, geometry: geo, baseMaterial: Array.isArray(o.material) ? o.material[0] : o.material });
    }
  });
  return {
    parts,
    size,
    box,
    triangles,
    groundOffsetY: -box.min.y, // 让脚正好落在 y=0
    lengthM: size.x,
    widthM: size.z,
    heightM: size.y,
  };
}

/**
 * 组装蛐蛐的层级：
 *   outer      —— 位置 (x,y,z) + yaw（朝向）
 *   pitchGroup —— pitch（俯仰/翻倒时用）
 *   bodyGroup  —— 模型本体（已把脚对齐到 y=0）
 */
function buildRig(template, palette, scale) {
  const outer = new THREE.Group();
  const pitchGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const model = new THREE.Group();
  const shared = new Map();
  const meshes = {};
  for (const part of template.parts) {
    const base = part.baseMaterial;
    const key = base.name || base.uuid;
    let mat = shared.get(key);
    if (!mat) {
      mat = tint(base, MATERIAL_RULES[key] || {}, palette);
      shared.set(key, mat);
    }
    const mesh = new THREE.Mesh(part.geometry, mat);
    mesh.name = part.name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    meshes[part.name] = mesh;
    model.add(mesh);
  }
  model.position.y = template.groundOffsetY;
  bodyGroup.add(model);
  // 接触阴影：贴在脚下的柔和椭圆
  const shadowTex = contactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.55, depthWrite: false, color: 0x000000 });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(template.lengthM * 1.05, template.widthM * 1.9), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0004;
  shadow.renderOrder = -1;
  pitchGroup.add(shadow);
  const holder = new THREE.Object3D();
  pitchGroup.add(bodyGroup);
  outer.add(pitchGroup);
  // 整体缩放到目标体型
  outer.scale.setScalar(scale);
  return { outer, pitchGroup, bodyGroup, model, meshes, template, scale, contactShadow: shadow };
}

/** 按蛐蛐的边长/宽/高比例，生成"体型缩放到 ~lengthM"的 rig */
export function createCricketRig(template, palette, targetLengthM) {
  const scale = targetLengthM / template.lengthM;
  return buildRig(template, palette, scale);
}

let _contactTex = null;
function contactShadowTexture() {
  if (_contactTex) return _contactTex;
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.85)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  _contactTex = new THREE.CanvasTexture(cv);
  return _contactTex;
}

/** 翅膀开合：0 = 收拢，1 = 完全张开 */
export function setWingSpread(meshes, spread01, fan = 0) {
  const l = meshes.wing_l;
  const r = meshes.wing_r;
  if (!l || !r) return;
  const s = Math.max(0, Math.min(1, spread01));
  l.rotation.z = -0.06 - s * 0.9;
  r.rotation.z = 0.06 + s * 0.9;
  l.rotation.x = fan * 0.55;
  r.rotation.x = -fan * 0.55;
}

/** 走路：六条腿按相位交替摆动 */
export function animateLegs(meshes, t, speed01, fallen = false) {
  const legs = ['fl_l', 'fl_r', 'ml_l', 'ml_r', 'hl_l', 'hl_r'];
  const phases = [0, Math.PI, Math.PI * 0.6, Math.PI * 1.6, 0.35, Math.PI * 1.35];
  const s = Math.max(0, Math.min(1, speed01));
  const amp = s * 0.22;
  for (let i = 0; i < legs.length; i++) {
    const m = meshes[legs[i]];
    if (!m) continue;
    if (fallen) {
      m.rotation.z = 0;
      continue;
    }
    m.rotation.z = Math.sin(t * 15 + phases[i]) * amp;
  }
}

/** 触角轻颤：体力越低越躁动 */
export function animateAntennae(meshes, t, intensity = 1) {
  const l = meshes.ant_l;
  const r = meshes.ant_r;
  if (!l || !r) return;
  l.rotation.y = Math.sin(t * 3.7) * 0.05 * intensity;
  r.rotation.y = Math.sin(t * 3.2 + 1.1) * 0.05 * intensity;
  l.rotation.x = Math.sin(t * 2.3) * 0.03 * intensity;
  r.rotation.x = Math.sin(t * 2.1 + 0.4) * 0.03 * intensity;
}
