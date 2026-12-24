// 赛博斗蛐蛐 — HTTP + WebSocket 服务
// 仅监听 127.0.0.1（默认），所有能力都通过 REST / WebSocket 暴露给外部 agent。
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Fight } from '../src/fight.mjs';
import { SIM_DT, SIM_HZ, BROADCAST_HZ, DEFAULT_PORT, HOST_DEFAULT, PROTOCOL_VERSION, API_VERSION, MATCH_DEFAULTS } from '../src/config.mjs';
import { describeArena, groundHeightGrid } from '../src/arena.mjs';
import { SKILLS, SKILL_LIST } from '../src/skills.mjs';
import { FIGHTER_VARIANTS, resolveVariantKey, fighterSnapshot } from '../src/fighters.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');

const SOCKET_TO_SIDE = { 'ququ:left': 'A', 'ququ:right': 'B', left: 'A', right: 'B' };
const SIDE_TO_SOCKET = { A: 'ququ:left', B: 'ququ:right' };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
};

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(data);
}

function fail(res, status, code, message, extra = {}) {
  json(res, status, { ok: false, error: { code, message, ...extra } });
}

async function readJsonBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > limit) {
        reject(Object.assign(new Error('payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sideFromParam(v) {
  if (!v) return null;
  const s = String(v).toLowerCase();
  if (s === 'a' || s === 'left' || s === 'ququ:left') return 'A';
  if (s === 'b' || s === 'right' || s === 'ququ:right') return 'B';
  return null;
}

/** 单侧观测：给 agent 看的"我能看到什么" */
function observationScene(state, side) {
  const snap = state;
  const rel = snap.relations[side];
  const f = snap.fighters.find((x) => x.side === side);
  const opp = snap.fighters.find((x) => x.side !== side);
  const skillIds = f.skills.map((sk) => (typeof sk === 'string' ? sk : sk.id));
  const maxRange = Math.max(...skillIds.map((id) => SKILLS[id]?.rangeM || 0));
  return {
    schema: 'ququ.observation/v1',
    side,
    socket: SIDE_TO_SOCKET[side],
    state: snap.state,
    paused: snap.paused,
    countdownMs: snap.countdownMs,
    remainingMs: snap.remainingMs,
    self: {
      hp: f.hp,
      maxHp: f.maxHp,
      hpPct: f.hpPct,
      stamina: f.stamina,
      balance: f.balance,
      fallen: f.fallen,
      action: f.action,
      cooldownsMs: f.cooldownsMs,
      x: rel.x,
      z: rel.z,
      y: rel.y,
      headingDeg: rel.headingDeg,
      groundY: rel.ground,
      wallDistance: rel.wallDistance,
      facingOpponentErrDeg: rel.facingOpponentErrDeg,
    },
    opponent: {
      side: opp.side,
      name: opp.name,
      hp: opp.hp,
      hpPct: opp.hpPct,
      fallen: opp.fallen,
      distanceM: rel.opponentDistance,
      bearingDeg: rel.opponentBearingDeg,
      headingDeg: rel.opponentHeadingDeg,
      facingMeErrDeg: rel.opponentRelBearingDeg,
      action: opp.action,
    },
    arena: snap.arena,
    skills: skillIds.map((id, i) => {
      const sk = SKILLS[id];
      const cd = f.cooldownsMs?.[id] ?? 0;
      return {
        id,
        name: sk.name,
        icon: sk.icon,
        desc: sk.desc,
        cooldownMs: Math.round(cd * 1000),
        ready: cd <= 0 && !f.action && !f.fallen && snap.state === 'fight',
        staminaCost: sk.staminaCost,
        rangeM: sk.rangeM,
        arcDeg: sk.arcDeg,
      };
    }),
    hint: `maxRangeM=${maxRange}; bearingDeg 从 +X 起算；faceDeg 与 headingDeg 同一坐标系`,
  };
}

function observation(fight, side) {
  return observationScene(fight.snapshot(), side);
}

export function createApp(options = {}) {
  const opts = {
    host: options.host || HOST_DEFAULT,
    port: options.port ?? DEFAULT_PORT,
    seed: options.seed ?? MATCH_DEFAULTS.seed,
    autoRematch: options.autoRematch ?? MATCH_DEFAULTS.autoRematch,
    quiet: !!options.quiet,
  };

  let fight; // 当前对局
  let fightOptions; // 复用参数
  const wsClients = new Set();
  let lastBroadcast = 0;
  let lastStatsDump = 0;
  let tickTimer = null;
  let lastRealMs = null;

  function startFight(extra = {}) {
    fightOptions = {
      ...fightOptions,
      ...extra,
      now: Date.now(),
    };
    // 品种发生变化时，清掉上一局显式设定但没有对应到新产品的名字
    if (extra.variantA) fightOptions.names = { ...fightOptions.names, A: extra.names?.A };
    if (extra.variantB) fightOptions.names = { ...fightOptions.names, B: extra.names?.B };
    const prev = fight;
    fight = new Fight({
      ...fightOptions,
      seed: fightOptions.seed ?? opts.seed,
    });
    fight.round = (prev?.round ?? -1) + 1;
    const instance = fight;
    fight.subscribe((evt) => {
      // 高频视觉特效类事件（spark）只做服务端记录，不推前端以免打断 UI
      if (evt.type !== 'spark') broadcast('event', { type: evt.type, tMs: evt.tMs, payload: evt.payload, id: evt.id });
      if (evt.type === 'match_end' && (fightOptions.autoRematch ?? opts.autoRematch)) {
        const delay = fight.options.rematchDelayMs ?? 9000;
        const timer = setTimeout(() => {
          if (fight === instance && fight.state === 'finished' && (fightOptions.autoRematch ?? opts.autoRematch)) startFight({});
        }, delay);
        timer.unref?.();
      }
    });
    // 告诉所有前端：环境可能变了（品种/地形/种子），需要重建场景
    broadcast('reset', {
      round: fight.round,
      snapshot: fight.snapshot(),
      arena: describeArena(fight.arena, null),
      fighters: [publicFighter(fight.A), publicFighter(fight.B)],
    });
    return instance;
  }

  fightOptions = {
    seed: opts.seed,
    variantA: options.variantA || 'tiger',
    variantB: options.variantB || 'assassin',
    controllers: options.controllers || structuredClone(MATCH_DEFAULTS.controllers),
    names: {}, // 默认空：由品种自带名字；用户显式传入才覆盖
    arena: options.arena || {},
    timeLimitMs: options.timeLimitMs || MATCH_DEFAULTS.timeLimitMs,
    autoRematch: opts.autoRematch,
  };
  startFight({});

  function metaPayload() {
    return {
      ok: true,
      name: 'cyber-ququ',
      title: '赛博斗蛐蛐',
      version: '1.0.0',
      protocol: PROTOCOL_VERSION,
      apiVersion: API_VERSION,
      simulation: { hz: SIM_HZ, deterministic: true, units: { length: 'm', time: 's', angle: 'deg' } },
      axis: { up: '+Y', headingZero: '+X', headingPositive: 'turn toward -Z (top view counter-clockwise)' },
      sockets: [
        { id: 'ququ:left', side: 'A', label: '左位' },
        { id: 'ququ:right', side: 'B', label: '右位' },
      ],
      skillMeta: SKILL_LIST.map((s) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        desc: s.desc,
        cooldownMs: s.cooldownMs,
        rangeM: s.rangeM,
        arcDeg: s.arcDeg,
        windupMs: s.windupMs,
        staminaCost: s.staminaCost,
        damage: s.damage,
        balance: s.balance,
      })),
      fighters: Object.values(FIGHTER_VARIANTS).map((v) => ({
        id: v.id,
        name: v.displayName,
        tagline: v.tagline,
        archetype: v.archetype,
        stats: v.stats,
        palette: v.palette,
      })),
      endpoints: {
        state: 'GET /api/v1/state',
        arena: 'GET /api/v1/arena',
        fighters: 'GET /api/v1/fighters',
        observation: 'GET /api/v1/fighters/:side/observation',
        events: 'GET /api/v1/events?after=<eventId>&limit=<n>',
        intent: 'POST /api/v1/intent  { side|socket, intent:{moveX,moveZ,sprint,faceDeg,skill,autoAttack} }',
        skill: 'POST /api/v1/skill    { side|socket, skill, faceDeg? }',
        controller: 'POST /api/v1/controller  { side|socket, controller:{kind:"ai"|"manual"|"none", difficulty?} }',
        pause: 'POST /api/v1/pause    { paused: true|false }',
        reset: 'POST /api/v1/reset    { variantA?, variantB?, seed?, arena?, controllers?, autoRematch? }',
        ws: 'WS /ws — 连接后推 welcome / state(30Hz) / event；发送 {action:"intent"|"skill"|"controller"|"pause"|"reset", ...}',
      },
      examples: {
        curlMove: 'curl -s -X POST http://127.0.0.1:8787/api/v1/intent -H "content-type: application/json" -d \'{"socket":"ququ:left","intent":{"moveX":0.6,"moveZ":0.2,"sprint":true}}\'',
        curlSkill: 'curl -s -X POST http://127.0.0.1:8787/api/v1/skill -H "content-type: application/json" -d \'{"side":"A","skill":"charge","faceDeg":0}\'',
        curlObserve: 'curl -s http://127.0.0.1:8787/api/v1/fighters/A/observation',
      },
    };
  }

  const instance = { fight: () => fight, startFight, meta: metaPayload, opts };

  function broadcast(type, data) {
    if (!wsClients.size) return;
    const payload = JSON.stringify({ kind: type, ...data });
    for (const ws of wsClients) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(payload);
        } catch {
          // ignore
        }
      }
    }
  }

  function stateMessage() {
    const snap = fight.snapshot();
    return {
      kind: 'state',
      protocol: PROTOCOL_VERSION,
      serverTime: Date.now(),
      snapshot: snap,
    };
  }

  // ---------------- 仿真循环 ----------------
  lastRealMs = performance.now();
  let accumulator = 0; // 跨 tick 累积的仿真时间，保证低负载下仍按真实时间推进
  tickTimer = setInterval(() => {
    const nowReal = performance.now();
    const elapsed = Math.max(0, (nowReal - lastRealMs) / 1000);
    lastRealMs = nowReal;
    if (fight.paused || fight.state === 'finished' && false) {
      // 暂停时不累积时间，避免恢复瞬间爆步
      accumulator = 0;
    } else {
      accumulator += Math.min(elapsed, 0.25); // 卡顿时丢弃多余积压
    }
    let steps = Math.min(36, Math.floor(accumulator / SIM_DT));
    if (steps > 0) {
      accumulator -= steps * SIM_DT;
      for (let i = 0; i < steps; i++) fight.step(SIM_DT, Date.now());
    }
    const nowWs = Date.now();
    if (nowWs - lastBroadcast > 1000 / BROADCAST_HZ) {
      lastBroadcast = nowWs;
      broadcast('state', stateMessage());
    }
  }, 4);
  tickTimer.unref?.();

  // ---------------- HTTP 路由 ----------------
  async function handleApi(req, res, url) {
    const p = url.pathname;
    if (req.method === 'OPTIONS') {
      json(res, 204, {});
      return;
    }
    // 统一入口解析：/api/v1/agents/ququ:left/... 也支持
    let apiPath = p.replace(/^\/api\/v1(?:\/agents)?/, '') || '/';

    if (req.method === 'GET' && (apiPath === '/health' || apiPath === '/')) {
      json(res, 200, {
        ok: true,
        service: 'cyber-ququ',
        state: fight.state,
        round: fight.round,
        uptimeMs: Math.round(process.uptime() * 1000),
      });
      return;
    }
    if (req.method === 'GET' && apiPath === '/meta') {
      json(res, 200, metaPayload());
      return;
    }
    if (req.method === 'GET' && apiPath === '/arena') {
      const ground = groundHeightGrid(fight.arena, 64);
      json(res, 200, {
        ok: true,
        arena: describeArena(fight.arena, ground),
        activeObstacles: fight.arena.obstacles.map((o) => ({ id: o.id, center: o.center, radius: o.radius })),
      });
      return;
    }
    if (req.method === 'GET' && apiPath === '/state') {
      json(res, 200, { ok: true, snapshot: fight.snapshot(), lastEventId: fight.lastEventId });
      return;
    }
    if (req.method === 'GET' && apiPath === '/events') {
      const after = Number(url.searchParams.get('after') || 0);
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 100)));
      const events = fight.eventsSince(after, limit);
      json(res, 200, { ok: true, events, lastEventId: fight.lastEventId });
      return;
    }
    if (req.method === 'GET' && apiPath === '/fighters') {
      json(res, 200, { ok: true, fighters: fight.fighters.map((f) => publicFighter(f)), relations: fight.relations() });
      return;
    }
    if (req.method === 'GET' && apiPath === '/match') {
      json(res, 200, { ok: true, state: fight.state, result: fight.result, round: fight.round });
      return;
    }
    // /fighters/:side 与 /fighters/:side/observation
    const fm = apiPath.match(/^\/fighters\/([^/]+)(?:\/(observation|skills))?$/);
    if (req.method === 'GET' && fm) {
      const side = sideFromParam(decodeURIComponent(fm[1]) === 'ququ:left' ? 'A' : decodeURIComponent(fm[1]) === 'ququ:right' ? 'B' : fm[1]);
      if (!side) {
        fail(res, 404, 'SIDE_NOT_FOUND', `没有这个蛐蛐：${fm[1]}`);
        return;
      }
      if (fm[2] === 'observation') {
        json(res, 200, { ok: true, observation: observation(fight, side) });
        return;
      }
      if (fm[2] === 'skills') {
        const f = fight.fighter(side);
        json(res, 200, {
          ok: true,
          side,
          skills: f.skills.map((id) => {
            const sk = SKILLS[id];
            return {
              ...sk,
              cooldownRemainingMs: Math.max(0, Math.ceil((f.cooldowns[id] || 0) - fight.matchTimeMs)),
              ready:
                (f.cooldowns[id] || 0) <= fight.matchTimeMs &&
                !f.action &&
                f.stamina >= sk.staminaCost &&
                fight.state === 'fight',
            };
          }),
        });
        return;
      }
      json(res, 200, { ok: true, fighter: publicFighter(fight.fighter(side)), relations: fight.relations()[side] });
      return;
    }

    if (req.method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        fail(res, err.statusCode || 400, 'BAD_BODY', err.message);
        return;
      }
      const side = resolveSideFromBody(body);
      if (apiPath === '/intent') {
        if (!side) return fail(res, 400, 'MISSING_SIDE', '需要 side 或 socket（A/B 或 ququ:left/ququ:right）');
        const result = fight.setIntent(side, body.intent ?? {});
        if (!result.ok) return fail(res, 409, result.code, result.message, pickRetry(result));
        json(res, 200, { ok: true, side, applied: body.intent ?? {}, state: fight.state });
        return;
      }
      if (apiPath === '/skill') {
        if (!side) return fail(res, 400, 'MISSING_SIDE', '需要 side 或 socket');
        if (!body.skill) return fail(res, 400, 'MISSING_SKILL', '需要 skill 字段，例如 "charge"');
        const result = fight.queueSkill(side, body.skill, { faceDeg: body.faceDeg });
        if (!result.ok) return fail(res, 409, result.code, result.message, pickRetry(result));
        json(res, 200, { ok: true, side, ...result });
        return;
      }
      if (apiPath === '/controller') {
        if (!side) return fail(res, 400, 'MISSING_SIDE', '需要 side 或 socket');
        const result = fight.setController(side, body.controller || { kind: 'ai' });
        if (!result.ok) return fail(res, 400, result.code, result.message);
        json(res, 200, { ok: true, side, controller: result.controller });
        return;
      }
      if (apiPath === '/pause') {
        const paused = fight.setPaused(body.paused ?? true);
        json(res, 200, { ok: true, paused });
        return;
      }
      if (apiPath === '/reset') {
        const resetOpts = {};
        if (body.seed !== undefined) resetOpts.seed = Number(body.seed) >>> 0;
        if (body.variantA) {
          const v = resolveVariantKey(body.variantA);
          if (!v) return fail(res, 400, 'BAD_VARIANT', `未知蛐蛐品种：${body.variantA}`);
          resetOpts.variantA = v;
        }
        if (body.variantB) {
          const v = resolveVariantKey(body.variantB);
          if (!v) return fail(res, 400, 'BAD_VARIANT', `未知蛐蛐品种：${body.variantB}`);
          resetOpts.variantB = v;
        }
        if (body.arena && typeof body.arena === 'object') resetOpts.arena = body.arena;
        if (body.controllers && typeof body.controllers === 'object') resetOpts.controllers = body.controllers;
        if (body.names && typeof body.names === 'object') resetOpts.names = { ...fightOptions.names, ...body.names };
        if (body.autoRematch !== undefined) resetOpts.autoRematch = !!body.autoRematch;
        if (body.countdownMs !== undefined) {
          const c = Number(body.countdownMs);
          if (!Number.isFinite(c) || c < 0 || c > 10000) {
            return fail(res, 400, 'BAD_COUNTDOWN', 'countdownMs 需要在 0..10000 之间');
          }
          resetOpts.countdownMs = c;
        }
        if (body.timeLimitMs !== undefined) {
          const t = Number(body.timeLimitMs);
          if (!Number.isFinite(t) || t < 3000 || t > 600000) {
            return fail(res, 400, 'BAD_TIMELIMIT', 'timeLimitMs 需要在 3000..600000 之间');
          }
          resetOpts.timeLimitMs = t;
        }
        const newFight = startFight(resetOpts);
        json(res, 200, {
          ok: true,
          round: newFight.round,
          state: newFight.state,
          fighters: [publicFighter(newFight.A), publicFighter(newFight.B)],
          arena: describeArena(newFight.arena, null),
        });
        return;
      }
      fail(res, 404, 'NOT_FOUND', `未知的 POST 端点：${p}`);
      return;
    }
    fail(res, 404, 'NOT_FOUND', `未知端点：${p}`);
  }

  function pickRetry(r) {
    return r.retryAfterMs ? { retryAfterMs: r.retryAfterMs } : {};
  }

  function resolveSideFromBody(body) {
    if (!body) return null;
    return (
      sideFromParam(body.side) ||
      (body.socket ? SOCKET_TO_SIDE[String(body.socket)] : null) ||
      (body.agent ? SOCKET_TO_SIDE[String(body.agent)] : null)
    );
  }

  function publicFighter(f) {
    const snap = fighterSnapshot(f, Math.round(fight.matchTimeMs));
    const rel = fight.relations()[f.side];
    return {
      ...snap,
      position: { x: rel.x, z: rel.z, y: rel.y },
      headingDeg: rel.headingDeg,
      controller: f.controller,
      paused: f._paused,
      bodySpec: f.bodySpec,
      scale: f.scale,
      palette: FIGHTER_VARIANTS[f.variantId]?.palette,
      tagline: FIGHTER_VARIANTS[f.variantId]?.tagline,
      intent: { ...f.intent },
    };
  }

  async function serveStatic(req, res, url) {
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const candidates = [];
    if (p.startsWith('/vendor/three/')) {
      // GLTFLoader 内部用 '../utils/xxx.js' 相对引用，这里把 '..' 段压缩掉即可正确落到 examples/jsm/utils/
      let rel = p.slice('/vendor/three/'.length).replace(/\/\.\.\//g, '/');
      if (rel.startsWith('../')) rel = rel.slice(3);
      candidates.push(path.join(THREE_DIR, rel));
    } else if (p.startsWith('/src/')) {
      candidates.push(path.join(ROOT, p));
    } else if (p === '/__insp') {
      // 开发期模型检视页（scripts/inspect-model.mjs 会用到），仅在存在时提供
      candidates.push(path.join(ROOT, 'scripts', 'model-inspector.html'));
    } else if (p.startsWith('/assets/models/')) {
      candidates.push(path.join(ROOT, p));
    } else {
      candidates.push(path.join(PUBLIC_DIR, p));
    }
    if (!path.extname(p) && p.startsWith('/vendor/three/examples/jsm/')) {
      // 浏览器 import 'three/addons/xxx' 没写 .js 时补上
      candidates.push(path.join(THREE_DIR, p.slice('/vendor/three/'.length) + '.js'));
    }
    for (const file of candidates) {
      const normalized = path.normalize(file);
      if (!normalized.startsWith(ROOT) && !normalized.startsWith(THREE_DIR)) continue;
      try {
        const st = await stat(normalized);
        if (!st.isFile()) continue;
        const ext = path.extname(normalized);
        res.writeHead(200, {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': 'no-cache',
        });
        createReadStream(normalized).pipe(res);
        return;
      } catch {
        // try next
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      return await serveStatic(req, res, url);
    } catch (err) {
      if (!opts.quiet) console.error('[request]', url.pathname, err);
      if (!res.headersSent) fail(res, 500, 'INTERNAL', err.message);
      else res.end();
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    wsClients.add(ws);
    ws.send(
      JSON.stringify({
        kind: 'welcome',
        protocol: PROTOCOL_VERSION,
        meta: metaPayload(),
        snapshot: fight.snapshot(),
        arena: describeArena(fight.arena, null),
      })
    );
    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        ws.send(JSON.stringify({ kind: 'error', code: 'BAD_JSON', message: '消息必须是 JSON' }));
        return;
      }
      try {
        const { action } = msg;
        const side = resolveSideFromBody(msg) || sideFromParam(msg.side);
        let reply = { kind: 'ack', action };
        if (action === 'intent') {
          if (!side) throw Object.assign(new Error('缺少 side/socket'), { code: 'MISSING_SIDE' });
          const r = fight.setIntent(side, msg.intent ?? {});
          if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code, retryAfterMs: r.retryAfterMs });
          reply.side = side;
        } else if (action === 'skill') {
          if (!side) throw Object.assign(new Error('缺少 side/socket'), { code: 'MISSING_SIDE' });
          const r = fight.queueSkill(side, msg.skill, { faceDeg: msg.faceDeg });
          if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code, retryAfterMs: r.retryAfterMs });
          reply.side = side;
          reply.skill = r.skill;
        } else if (action === 'controller') {
          if (!side) throw Object.assign(new Error('缺少 side/socket'), { code: 'MISSING_SIDE' });
          const r = fight.setController(side, msg.controller || { kind: 'ai' });
          if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code });
          reply.side = side;
        } else if (action === 'pause') {
          fight.setPaused(msg.paused ?? true);
          reply.paused = fight.paused;
        } else if (action === 'observe') {
          if (!side) throw Object.assign(new Error('缺少 side/socket'), { code: 'MISSING_SIDE' });
          reply.observation = observation(fight, side);
        } else if (action === 'ping') {
          reply.serverTime = Date.now();
        } else {
          throw Object.assign(new Error(`未知 action：${action}`), { code: 'BAD_ACTION' });
        }
        ws.send(JSON.stringify(reply));
      } catch (err) {
        ws.send(JSON.stringify({ kind: 'error', code: err.code || 'ERROR', message: err.message, retryAfterMs: err.retryAfterMs }));
      }
    });
    ws.on('close', () => wsClients.delete(ws));
    ws.on('error', () => wsClients.delete(ws));
  });

  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts.port, opts.host, () => {
        const addr = server.address();
        const port = typeof addr === 'object' ? addr.port : opts.port;
        const url = `http://${opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host}:${port}`;
        if (!opts.quiet) {
          console.log(`赛博斗蛐蛐已启动 ${url}  (WebSocket: ws://${opts.host}:${port}/ws)`);
        }
        resolve({ port, host: opts.host, url });
      });
    });
  }

  function close() {
    clearInterval(tickTimer);
    for (const ws of wsClients) try { ws.close(); } catch {}
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return Object.assign(instance, { server, wss, listen, close, getOptions: () => opts });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const host = process.env.HOST || HOST_DEFAULT;
  const app = createApp({ port, host, seed: Number(process.env.SEED || MATCH_DEFAULTS.seed), autoRematch: true });
  app.listen().then(({ url }) => {
    console.log(`入口：${url}/   观测：${url}/api/v1/fighters/A/observation`);
  });
  const shutdown = async () => {
    console.log('\n关闭中…');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
