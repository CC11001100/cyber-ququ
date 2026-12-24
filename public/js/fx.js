// 视觉特效：火花粒子、尘土、打击数字、震屏、慢动作。
import * as THREE from 'three';

const SPARK_COUNT = 220;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.clock = 0;
    this.sparkGeo = new THREE.BufferGeometry();
    const pos = new Float32Array(SPARK_COUNT * 3);
    const col = new Float32Array(SPARK_COUNT * 3);
    const sizes = new Float32Array(SPARK_COUNT);
    for (let i = 0; i < SPARK_COUNT; i++) {
      pos[i * 3 + 1] = -10; // 隐藏
      sizes[i] = 0.0016;
    }
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // 用普通混合而非加法混合：加色在暖色砂地上会糊成一大片亮点
    this.sparkMat = new THREE.PointsMaterial({
      size: 0.0012,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sparks = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
    this.sparkVel = [];
    this.sparkLife = [];
    for (let i = 0; i < SPARK_COUNT; i++) {
      this.sparkVel.push(new THREE.Vector3());
      this.sparkLife.push(0);
    }
    this.sparkCursor = 0;

    // 浮空伤害数字用 CanvasTexture 精灵
    this.damagePool = [];
    this.damageActive = [];
    for (let i = 0; i < 14; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.scale.set(0.007, 0.007, 1);
      sprite.renderOrder = 50;
      scene.add(sprite);
      this.damagePool.push({ canvas, tex, mat, sprite, life: 0 });
    }

    // 尘土环：冲击时的地面扩散
    this.rings = [];
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.RingGeometry(0.004, 0.0055, 32, 1);
      const mat = new THREE.MeshBasicMaterial({
        color: '#c7a671',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.001;
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, mat, life: 0, dur: 0.42, maxR: 0.03 });
    }

    this.shake = 0;
    this.shakeDecay = 6;
    this.slowMo = 0;
    this.slowMoAll = 0;
  }

  burst(x, z, y, strength = 1, color = new THREE.Color('#ffcf88')) {
    const n = Math.round(8 + 12 * Math.min(1.4, strength));
    for (let i = 0; i < n; i++) {
      const idx = this.sparkCursor++ % SPARK_COUNT;
      const p = this.sparkGeo.attributes.position.array;
      const c = this.sparkGeo.attributes.color.array;
      p[idx * 3] = x;
      p[idx * 3 + 1] = y;
      p[idx * 3 + 2] = z;
      const ang = Math.random() * Math.PI * 2;
      const up = 0.2 + Math.random() * 0.8;
      const sp = (0.004 + Math.random() * 0.011) * (0.6 + strength * 0.7);
      this.sparkVel[idx].set(Math.cos(ang) * sp, up * 0.02 * (0.5 + strength * 0.6), Math.sin(ang) * sp);
      this.sparkLife[idx] = 0.35 + Math.random() * 0.35;
      const tint = color.clone().lerp(new THREE.Color('#fff3cf'), Math.random() * 0.55);
      c[idx * 3] = tint.r;
      c[idx * 3 + 1] = tint.g;
      c[idx * 3 + 2] = tint.b;
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkGeo.attributes.color.needsUpdate = true;
    this.shake = Math.min(1.2, this.shake + 0.25 * strength);
  }

  dustRing(x, z, y = 0.001, size = 1) {
    const r = this.rings.find((it) => it.life <= 0) || this.rings[0];
    r.life = r.dur;
    r.maxR = 0.016 + 0.022 * size;
    r.mesh.position.set(x, y, z);
    r.mesh.visible = true;
    r.mat.opacity = 0.6;
    r.mesh.scale.setScalar(1);
  }

  damageNumber(x, z, y, text, tint = '#ffe1a6', big = false) {
    const slot = this.damagePool.find((d) => d.life <= 0) || this.damagePool[0];
    slot.life = 0.85;
    slot.text = text;
    slot.tint = tint;
    slot.big = big;
    slot.sprite.visible = true;
    slot.sprite.position.set(x, y + 0.012, z);
    this.drawDamage(slot);
  }

  drawDamage(slot) {
    const ctx = slot.canvas.getContext('2d');
    const size = 128;
    ctx.clearRect(0, 0, size, size);
    ctx.font = `700 ${slot.big ? 64 : 48}px "DIN Alternate", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = slot.tint;
    ctx.fillText(slot.text, size / 2, size / 2);
    slot.tex.needsUpdate = true;
  }

  update(dt) {
    // 火花
    const p = this.sparkGeo.attributes.position.array;
    let any = false;
    for (let i = 0; i < SPARK_COUNT; i++) {
      if (this.sparkLife[i] <= 0) continue;
      any = true;
      this.sparkLife[i] -= dt;
      const v = this.sparkVel[i];
      v.y -= 0.05 * dt; // 重力
      v.multiplyScalar(1 - 2.2 * dt);
      p[i * 3] += v.x * dt;
      p[i * 3 + 1] += v.y * dt;
      p[i * 3 + 2] += v.z * dt;
      if (p[i * 3 + 1] < 0.0002) {
        p[i * 3 + 1] = 0.0005;
        v.y *= -0.3;
      }
      if (this.sparkLife[i] <= 0) p[i * 3 + 1] = -10;
    }
    if (any) this.sparkGeo.attributes.position.needsUpdate = true;

    // 浮动数字
    for (const slot of this.damagePool) {
      if (slot.life <= 0) continue;
      slot.life -= dt;
      const t = 1 - Math.max(0, slot.life) / 0.85;
      slot.sprite.position.y += dt * 0.016;
      const sc = (slot.big ? 0.011 : 0.008) * (0.85 + 0.25 * Math.min(1, t * 5));
      slot.sprite.scale.set(sc, sc, 1);
      slot.mat.opacity = 1 - Math.pow(t, 3);
      if (slot.life <= 0) slot.sprite.visible = false;
    }

    // 尘土环
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      const t = 1 - Math.max(0, r.life) / r.dur;
      const s = 1 + t * (r.maxR / 0.0055);
      r.mesh.scale.set(s, s, 1);
      r.mat.opacity = 0.32 * (1 - t);
      if (r.life <= 0) r.mesh.visible = false;
    }

    this.shake = Math.max(0, this.shake - this.shakeDecay * dt * (1 + this.shake));
    if (this.slowMo > 0) this.slowMo = Math.max(0, this.slowMo - dt);
  }

  get timeScale() {
    // 慢动作只用于表现层的"KO"瞬间
    return this.slowMoAll > 0 ? 0.35 : 1;
  }
}
