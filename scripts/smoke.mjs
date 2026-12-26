// 端到端冒烟：启动临时服务 -> 校验全部 API 行为 -> 关停。
// 断言失败会以非零退出码结束，可直接作为 CI 步骤。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/index.mjs';
import { WebSocket } from 'ws';
import { readGltfPartBounds, boundsSizeMm, gltfNodeNames } from './lib/gltf-bounds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const results = [];
function check(name, fn) {
  results.push({ name, fn });
}

const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const { port, url } = await app.listen();
const base = `${url}/api/v1`;

async function api(path, opts = {}) {
  const res = await fetch(base + path, opts);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}
const post = (path, data) =>
  api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

check('meta 暴露坐标/技能/端点', async () => {
  const { status, body } = await api('/meta');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.axis.up, '+Y');
  assert.equal(body.axis.headingZero, '+X');
  assert.equal(body.skillMeta.length, 4);
  for (const s of ['state', 'intent', 'skill', 'controller', 'reset']) {
    assert.ok(body.endpoints[s], `缺少端点 ${s}`);
  }
  // 品种数量随建模迭代增长，不写死具体数字；只要求至少三款且 id 唯一
  assert.ok(body.fighters.length >= 3, `/meta.fighters 只有 ${body.fighters.length} 款`);
  assert.equal(new Set(body.fighters.map((f) => f.id)).size, body.fighters.length, '/meta.fighters 有重复 id');
});

check('arena 返回地形与高度网格', async () => {
  const { status, body } = await api('/arena');
  assert.equal(status, 200);
  assert.equal(body.arena.type, 'circular');
  assert.ok(body.arena.radius > 0.1 && body.arena.radius < 0.2);
  const g = body.arena.ground;
  assert.equal(g.kind, 'heightgrid');
  assert.equal(g.heights.length, 65 * 65);
  assert.ok(body.arena.obstacles.length >= 1);
});

check('state 快照字段完整', async () => {
  const { status, body } = await api('/state');
  assert.equal(status, 200);
  const s = body.snapshot;
  assert.ok(['countdown', 'fight', 'finished'].includes(s.state));
  assert.equal(s.fighters.length, 2);
  for (const f of s.fighters) {
    assert.ok(Number.isFinite(f.hp));
    assert.ok(Number.isFinite(f.stamina));
    assert.ok(Number.isFinite(f.balance));
    assert.equal(typeof f.fallen, 'boolean');
    assert.ok(f.skills.length === 4);
  }
  assert.ok(Number.isFinite(s.relations.A.opponentDistance));
  assert.ok(Number.isFinite(s.relations.B.opponentBearingDeg));
});

check('单侧观测对命名与对手信息', async () => {
  const { status, body } = await api('/fighters/A/observation');
  assert.equal(status, 200);
  const o = body.observation;
  assert.equal(o.side, 'A');
  assert.equal(o.opponent.side, 'B');
  assert.ok(o.opponent.distanceM > 0);
  assert.ok(Number.isFinite(o.self.headingDeg));
  assert.equal(o.skills.length, 4);
});

check('side 别名（left/right/socket）都能解析', async () => {
  for (const v of ['A', 'a', 'left', 'ququ:left']) {
    const { status, body } = await api(`/fighters/${encodeURIComponent(v)}`);
    assert.equal(status, 200, `side=${v}`);
    assert.equal(body.fighter.side, 'A');
  }
});

check('暂停后仿真时间冻结', async () => {
  await post('/pause', { paused: true });
  const t1 = (await api('/state')).body.snapshot.durationMs;
  await new Promise((r) => setTimeout(r, 400));
  const t2 = (await api('/state')).body.snapshot.durationMs;
  assert.equal(t1, t2, '暂停时 durationMs 不应变化');
  await post('/pause', { paused: false });
});

check('重置并锁定手动控制可推进对局', async () => {
  const r = await post('/reset', {
    seed: 7,
    countdownMs: 600,
    timeLimitMs: 20000,
    autoRematch: false,
    controllers: { A: { kind: 'manual' }, B: { kind: 'none' } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.round, 1);
  await new Promise((r2) => setTimeout(r2, 900));
  const s1 = (await api('/state')).body.snapshot;
  assert.equal(s1.state, 'fight');
  await post('/intent', { side: 'A', intent: { moveX: 1, moveZ: 0, sprint: true } });
  await new Promise((r2) => setTimeout(r2, 600));
  const s2 = (await api('/state')).body.snapshot;
  assert.ok(s2.relations.A.x > s1.relations.A.x + 0.005, `A 应向 +X 移动：${s1.relations.A.x} -> ${s2.relations.A.x}`);
  await post('/intent', { side: 'A', intent: { moveX: 0, moveZ: 0, sprint: false } });
});

check('技能：错误码、冷却、体力、天平', async () => {
  // 未知技能
  const bad = await post('/skill', { side: 'A', skill: 'nope' });
  assert.equal(bad.status, 409);
  assert.equal(bad.body.error.code, 'SKILL_NOT_FOUND');
  // 未知 side
  const noSide = await post('/intent', { intent: { moveX: 1, moveZ: 0 } });
  assert.equal(noSide.status, 400);
  assert.equal(noSide.body.error.code, 'MISSING_SIDE');
  // 非法数值
  const badNum = await post('/intent', { side: 'A', intent: { moveX: 'x' } });
  assert.equal(badNum.status, 409);
  assert.equal(badNum.body.error.code, 'BAD_INTENT');
});

check('技能在冷却中会被拒绝并返回 retryAfterMs', async () => {
  const r = await post('/reset', {
    countdownMs: 500,
    timeLimitMs: 15000,
    autoRematch: false,
    controllers: { A: { kind: 'none' }, B: { kind: 'none' } },
  });
  assert.equal(r.status, 200);
  await new Promise((r2) => setTimeout(r2, 800));
  const first = await post('/skill', { side: 'A', skill: 'charge' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await new Promise((r2) => setTimeout(r2, 900)); // 等动作完全结束
  const second = await post('/skill', { side: 'A', skill: 'charge' });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'SKILL_COOLDOWN');
  assert.ok(second.body.error.retryAfterMs > 500);
});

check('移动方向：heading=0 面向 +X，faceDeg 生效', async () => {
  await post('/reset', {
    countdownMs: 400,
    timeLimitMs: 15000,
    controllers: { A: { kind: 'none' }, B: { kind: 'none' } },
  });
  await new Promise((r2) => setTimeout(r2, 700));
  await post('/intent', { side: 'A', intent: { moveX: 0, moveZ: 0, faceDeg: 90 } });
  await new Promise((r2) => setTimeout(r2, 400));
  const s = (await api('/state')).body.snapshot;
  // heading 90 -> -Z
  assert.ok(Math.abs(((s.relations.A.headingDeg - 90 + 540) % 360) - 180) < 25, `heading=${s.relations.A.headingDeg}`);
});

check('幽灵输入：moveX/moveZ 超范围自动归一化', async () => {
  const r = await post('/intent', { side: 'B', intent: { moveX: 5, moveZ: 5 } });
  assert.equal(r.status, 200);
  const f = (await api('/fighters/B')).body.fighter;
  assert.ok(Math.abs(Math.hypot(f.intent.moveX, f.intent.moveZ) - 1) < 1e-6);
});

check('手动操控的蛐蛐不会自动出招（避免抢走玩家动作）', async () => {
  await post('/reset', { seed: 11, countdownMs: 400, timeLimitMs: 20000, autoRematch: false, controllers: { A: { kind: 'manual' }, B: { kind: 'none' } } });
  await new Promise((r) => setTimeout(r, 900));
  // 把 A 贴到 B 身上（自动攻击的触发距离），但只给 autoAttack=true 的 intent
  await post('/intent', { side: 'A', intent: { moveX: 1, moveZ: 0, autoAttack: true } });
  await new Promise((r) => setTimeout(r, 2000));
  const events = (await api('/events?after=0&limit=200')).body.events;
  const autoSkills = events.filter((e) => e.type === 'skill_start' && e.payload.side === 'A');
  assert.equal(autoSkills.length, 0, `手动操控不应自动出招，但出现了 ${autoSkills.length} 次：${JSON.stringify(autoSkills[0]?.payload)}`);
  // 对照：手动主动出招仍然可以成功
  const cast = await post('/skill', { side: 'A', skill: 'bump' });
  assert.equal(cast.status, 200, JSON.stringify(cast.body));
});

check('事件游标只返回新增', async () => {
  const a = (await api('/events?after=0&limit=200')).body;
  assert.ok(a.events.length > 0);
  const last = a.lastEventId;
  const b = (await api(`/events?after=${last}&limit=200`)).body;
  // 可能已经有新增事件；但绝不能把旧事件再返回
  for (const e of b.events) assert.ok(e.id > last);
});

check('重置可切换蛐蛐品种', async () => {
  const r = await post('/reset', { variantA: 'assassin', variantB: 'tiger', autoRematch: false });
  assert.equal(r.status, 200);
  const s = (await api('/state')).body.snapshot;
  assert.equal(s.fighters[0].variant, 'assassin');
  assert.equal(s.fighters[1].variant, 'tiger');
});

check('第三品种 ironfrost 可被 /reset 装载并被 /meta 暴露', async () => {
  // 新增品种时最容易漏的两处：模型已生成但服务端没注册（/reset 报 BAD_VARIANT），
  // 或注册了但 /meta 的 fighters 列表没带上（前端 paletteOf 找不到配色，
  // 蛐蛐会用兜底色，画面看着像"另一款"）。两边都断言。
  const meta = (await api('/meta')).body;
  const def = meta.fighters.find((f) => f.id === 'ironfrost');
  assert.ok(def, '/meta.fighters 未暴露 ironfrost');
  assert.ok(def.name && def.tagline && def.stats, 'ironfrost 的 /meta 字段不全');
  assert.ok(def.palette && def.palette.body, 'ironfrost 缺少 palette.body');

  const r = await post('/reset', { variantA: 'ironfrost', variantB: 'ironfrost', autoRematch: false });
  assert.equal(r.status, 200);
  const s = (await api('/state')).body.snapshot;
  assert.equal(s.fighters[0].variant, 'ironfrost');
  assert.equal(s.fighters[1].variant, 'ironfrost');

  // 用中文显示名解析（resolveVariantKey 支持 displayName）
  const r2 = await post('/reset', { variantA: '铁甲霜虬', variantB: 'tiger', autoRematch: false });
  assert.equal(r2.status, 200, '中文显示名未能解析为 ironfrost');
  const s2 = (await api('/state')).body.snapshot;
  assert.equal(s2.fighters[0].variant, 'ironfrost');
});

check('三款模型文件都可通过静态路由获取', async () => {
  for (const v of ['tiger', 'assassin', 'ironfrost']) {
    const r = await fetch(`${url}/assets/models/cricket_${v}.glb`);
    assert.equal(r.status, 200, `${v} 模型 404`);
    // 不要看 content-length：静态路由可能用 chunked 传输而不带这个头
    // （实测返回 0，导致误判"残包"）。直接量实际字节数并校验 GLB 魔数。
    const buf = Buffer.from(await r.arrayBuffer());
    assert.ok(buf.length > 100_000, `${v} 模型只有 ${buf.length} 字节，可能是残包`);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${v} 模型不是合法 GLB（魔数不对）`);
    assert.equal(buf.readUInt32LE(8), buf.length, `${v} 模型文件长度与 GLB 头声明不一致`);
  }
});

check('WebSocket：welcome / state / ack', async () => {
  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const seen = new Set();
    const timer = setTimeout(() => fail(), 4000);
    const fail = (msg) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      reject(new Error(msg || `超时，已收到：${[...seen].join(',')}`));
    };
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      seen.add(msg.kind);
      if (msg.kind === 'welcome') {
        assert.equal(msg.protocol, 1);
        assert.ok(msg.meta && msg.snapshot && msg.arena);
        ws.send(JSON.stringify({ action: 'intent', side: 'A', intent: { moveX: 0, moveZ: 0, faceDeg: 0 } }));
      } else if (msg.kind === 'ack') {
        if (!seen.has('ackIntent')) {
          seen.add('ackIntent');
          assert.equal(msg.action, 'intent');
          ws.send(JSON.stringify({ action: 'ping' }));
        }
      } else if (seen.has('ackIntent') && msg.kind === 'state') {
        clearTimeout(timer);
        ws.close();
        resolve();
      }
      if (msg.kind === 'error') fail('WS 返回错误：' + JSON.stringify(msg));
    });
    ws.on('error', (e) => fail(e.message));
  });
});

check('并发读请求稳定', async () => {
  const reqs = await Promise.all(
    Array.from({ length: 20 }, (_, i) => api(i % 2 ? '/state' : '/fighters/A/observation'))
  );
  for (const r of reqs) assert.equal(r.status, 200);
});

check('静态首页与资源可达', async () => {
  for (const p of ['/', '/css/style.css', '/js/main.js', '/assets/models/cricket_tiger.glb', '/assets/models/cricket_assassin.glb', '/src/skills.mjs']) {
    const res = await fetch(url + p);
    assert.equal(res.status, 200, p);
    assert.ok((await res.arrayBuffer()).byteLength > 0, p);
  }
  // three 通过 import map 加载
  const tres = await fetch(url + '/vendor/three/build/three.module.js');
  assert.equal(tres.status, 200);
  const gl = await fetch(url + '/vendor/three/examples/jsm/loaders/GLTFLoader.js');
  assert.equal(gl.status, 200);
});

check('模型部件命名完整（腿部动画依赖这些名字）', async () => {
  const { body } = await api('/meta');
  // 前端 animateLegs 按固定命名查找部件；GLB 改名会让腿静默失效（曾经发生过）
  const g = await fetch(url + '/assets/models/cricket_tiger.glb');
  const buf = Buffer.from(await g.arrayBuffer());
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
  const names = new Set(gltf.nodes.map((n) => n.name));
  const required = [];
  for (const pos of ['fore', 'mid', 'hind']) {
    for (const side of ['l', 'r']) {
      for (const seg of ['a', 'b', 'c', 'd']) required.push(`femur_${pos}_${side}_${seg}`);
      for (const seg of ['a', 'b', 'c']) required.push(`tibia_${pos}_${side}_${seg}`);
      // 跗节在模型里是单段，不带 _a 后缀
      required.push(`tarsus_${pos}_${side}`);
    }
  }
  const missing = required.filter((n) => !names.has(n));
  assert.equal(missing.length, 0, `GLB 缺少部件：${missing.slice(0, 6).join(', ')}`);
});

check('模型比例合理（像蛐蛐而不是别的虫子）', async () => {
  // 把「长得像蛐蛐」变成可回归的断言。真实蟋蟀的比例区间：
  //   体长 / 体宽 ≈ 2.5~4.5、头宽 / 胸宽 ≈ 0.5~0.85、头长 / 体长 ≈ 0.15~0.35
  // 偏离这些区间通常意味着建模改坏了（例如头做得比胸还大）。
  // 品种列表从模型目录发现：新增品种不该需要手改这里（曾经写死两款，
  // 第三款上线后这项断言对它静默跳过）。
  const variants = fs
    .readdirSync(path.join(ROOT, 'assets/models'))
    .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
    .map((f) => f.replace(/^cricket_|\.glb$/g, ''));
  assert.ok(variants.length >= 3, `模型目录里只有 ${variants.length} 款，至少应有三款`);
  for (const variant of variants) {
    const res = await fetch(`${url}/assets/models/cricket_${variant}.glb`);
    const buf = Buffer.from(await res.arrayBuffer());
    const b = readGltfPartBounds(buf, ['body', 'head', 'pronotum', 'neck']);
    assert.ok(b.body, `${variant}: 缺少 body`);
    assert.ok(b.head, `${variant}: 缺少 head`);
    assert.ok(b.neck, `${variant}: 缺少 neck（头胸之间的过渡）`);

    const [bodyLen, bodyW] = boundsSizeMm(b.body);
    const [headLen, headW] = boundsSizeMm(b.head);
    const aspect = bodyLen / bodyW;
    const headWide = headW / bodyW;
    const headLong = headLen / bodyLen;

    assert.ok(aspect > 2.2 && aspect < 5.0, `${variant}: 体长宽比 ${aspect.toFixed(2)} 不在 2.2~5.0`);
    assert.ok(headWide > 0.45 && headWide < 0.9, `${variant}: 头宽/胸宽 ${headWide.toFixed(2)} 不在 0.45~0.9`);
    assert.ok(headLong > 0.12 && headLong < 0.4, `${variant}: 头长/体长 ${headLong.toFixed(2)} 不在 0.12~0.4`);

    // 头必须嵌进前胸/颈部区间（不能头身分离）
    const neckMaxX = b.neck.max[0];
    const headMinX = b.head.min[0];
    assert.ok(headMinX <= neckMaxX + 0.001, `${variant}: 头与前胸未衔接（head.minX=${headMinX} neck.maxX=${neckMaxX}）`);
  }
});

check('各款模型剪影两两可区分（体长宽比差异 > 15%）', async () => {
  // 从"两颗模型"改成"任意两款模型"：三款上线后，"玩家能不能一眼分出谁是谁"
  // 就不能只靠 tiger vs assassin 这一对来保证 —— 必须所有配对都拉开。
  const read = async (v) => {
    const res = await fetch(`${url}/assets/models/cricket_${v}.glb`);
    return Buffer.from(await res.arrayBuffer());
  };
  const ratio = (buf) => {
    const b = readGltfPartBounds(buf, ['body']);
    const [len, w] = boundsSizeMm(b.body);
    return len / w;
  };
  const variants = fs
    .readdirSync(path.join(ROOT, 'assets/models'))
    .filter((f) => /^cricket_[a-z0-9_-]+\.glb$/.test(f))
    .map((f) => f.replace(/^cricket_|\.glb$/g, ''));
  const ratios = {};
  for (const v of variants) ratios[v] = ratio(await read(v));
  const bad = [];
  for (let i = 0; i < variants.length; i++) {
    for (let j = i + 1; j < variants.length; j++) {
      const a = variants[i], b = variants[j];
      const diff = Math.abs(ratios[a] - ratios[b]) / Math.min(ratios[a], ratios[b]);
      if (diff <= 0.15) bad.push(`${a} ${ratios[a].toFixed(2)} vs ${b} ${ratios[b].toFixed(2)} 差 ${(diff * 100).toFixed(1)}%`);
    }
  }
  assert.equal(bad.length, 0, `剪影差异不足 15%：${bad.join('；')}`);
});

check('未知端点返回 404 JSON', async () => {
  const { status, body } = await api('/nope');
  assert.equal(status, 404);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'NOT_FOUND');
});

let failed = 0;
for (const { name, fn } of results) {
  try {
    await fn();
    process.stdout.write(`  ✓ ${name}\n`);
  } catch (err) {
    failed += 1;
    process.stdout.write(`  ✗ ${name}\n    ${err.message}\n`);
  }
}

await app.close();
console.log(
  failed === 0 ? `\n全部 ${results.length} 项通过。` : `\n${failed}/${results.length} 项失败。`
);
process.exit(failed === 0 ? 0 : 1);
