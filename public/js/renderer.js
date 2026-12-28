// 渲染器：场景、光照、镜头、后处理（雾/暗角/镜头特效）。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.66;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0d0a07');
  scene.fog = new THREE.Fog('#0d0a07', 0.5, 1.9);

  const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.002, 12);
  camera.position.set(0.0, 0.21, 0.22);
  camera.lookAt(0, 0.02, 0);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enabled = true;
  controls.dampingFactor = 0.075;
  controls.target.set(0, 0.018, 0);
  controls.minDistance = 0.035;
  controls.maxDistance = 2.1;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minPolarAngle = Math.PI * 0.06;
  controls.autoRotateSpeed = 0.5;
  controls.enablePan = false;

  // ---- 灯光：主光（暖）+ 补光（冷）+ 边缘光 + 顶部聚光 ----
  const hemi = new THREE.HemisphereLight('#56707e', '#120d09', 0.4);
  scene.add(hemi);

  const key = new THREE.DirectionalLight('#ffebd2', 2.2);
  key.position.set(-0.28, 0.62, 0.3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -0.35;
  key.shadow.camera.right = 0.35;
  key.shadow.camera.top = 0.35;
  key.shadow.camera.bottom = -0.35;
  key.shadow.camera.near = 0.05;
  key.shadow.camera.far = 2;
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.002;
  scene.add(key);

  const fill = new THREE.DirectionalLight('#5f8fb8', 0.9);
  fill.position.set(0.36, 0.34, -0.34);
  scene.add(fill);

  const rim = new THREE.DirectionalLight('#ff9450', 1.5);
  rim.position.set(0.05, 0.22, -0.5);
  scene.add(rim);

  // 罐口上方的一盏"舞台灯"，制造中心亮、四周暗
  const spot = new THREE.SpotLight('#ffe9cf', 5.5, 1.4, Math.PI * 0.24, 1.0, 1.0);
  spot.position.set(0.01, 0.75, 0.05);
  spot.target.position.set(0, 0, 0);
  scene.add(spot);
  scene.add(spot.target);

  // 极弱的暖侧光，只用于让罐壁有立体感，不给蛐蛐染色
  const accentA = new THREE.PointLight('#ffcf9a', 0.12, 0.45, 2.2);
  accentA.position.set(-0.10, 0.10, 0.08);
  scene.add(accentA);
  const accentB = new THREE.PointLight('#ffd7b0', 0.10, 0.45, 2.2);
  accentB.position.set(0.10, 0.10, -0.08);
  scene.add(accentB);

  // 罐底反光（T9）不在这里：蛐蛐每帧在场地里移动，固定位置的点光只对
  // 走过原点的个体有效。它挂在 rig 自身（public/js/cricket.js 的 buildRig），
  // 跟着蛐蛐走，任何位置都有同样的腹侧兜光。

  const BASE_FOV = 36;
  const BASE_ASPECT = 1.6;
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 竖屏/窄屏时增大纵向 FOV，保持横向可视范围大致不变，避免两侧被裁
    const halfH = Math.tan((BASE_FOV * Math.PI) / 360) * BASE_ASPECT;
    const vFov = camera.aspect >= BASE_ASPECT
      ? BASE_FOV
      : (2 * Math.atan(halfH / camera.aspect) * 180) / Math.PI;
    camera.fov = Math.min(78, vFov);
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);

  return { renderer, scene, camera, controls, lights: { key, fill, rim, spot, hemi, accentA, accentB } };
}
