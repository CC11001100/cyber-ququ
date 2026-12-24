// DOM HUD：血条、体力、架势、技能冷却、对局提示、API 面板。
import { SKILLS } from '/src/skills.mjs';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(client) {
    this.client = client;
    this.skills = new Map(); // side -> Map(id -> element)
    this.lastSnapshot = null;
    this.apiTab = 'obs';
    this.lastEvents = [];
    this.sel = {
      hpA: $('hpA'), hpB: $('hpB'),
      hpTextA: $('hpTextA'), hpTextB: $('hpTextB'),
      stA: $('stA'), stB: $('stB'),
      balA: $('balA'), balB: $('balB'),
    };
    this.hudA = $('hudA');
    this.hudB = $('hudB');
    this._buildSkills('A', $('skillsA'));
    this._buildSkills('B', $('skillsB'));
    this._wireTabs();
    this._wireButtons();
  }

  _buildSkills(side, root) {
    root.innerHTML = '';
    const map = new Map();
    for (const [i, id] of Object.keys(SKILLS).entries()) {
      const sk = SKILLS[id];
      const btn = document.createElement('button');
      btn.className = 'skill';
      btn.dataset.skill = id;
      btn.title = `${sk.name} — ${sk.desc}`;
      btn.innerHTML = `<span class="key">${i + 1}</span><span class="ic">${sk.icon}</span><span class="nm">${sk.name}</span><span class="cd"></span>`;
      btn.addEventListener('click', () => this.client.skill(side, id));
      root.appendChild(btn);
      map.set(id, { btn, cd: btn.querySelector('.cd'), name: sk.name });
    }
    this.skills.set(side, map);
  }

  _wireTabs() {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach((t) => {
      t.addEventListener('click', () => {
        tabs.forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        this.apiTab = t.dataset.tab;
        this.renderApi();
      });
    });
  }

  _wireButtons() {
    const copyBtn = $('copyBtn');
    copyBtn?.addEventListener('click', async () => {
      const text = this._curlText();
      try {
        await navigator.clipboard.writeText(text);
        toast('已复制 curl 示例');
      } catch {
        toast('复制失败，请手动选择');
      }
    });
    $('pauseBtn')?.addEventListener('click', async () => {
      const paused = !(this.lastSnapshot?.paused ?? false);
      try {
        await this.client.pause(paused);
        $('pauseBtn').textContent = paused ? '继续对局' : '暂停对局';
      } catch (err) {
        toast(err.message);
      }
    });
    const wake = () => this.client._emit?.('userGesture', {});
    document.addEventListener('pointerdown', wake, { once: true });
  }

  setControllerLabels(snap) {
    // 每局开头从快照同步一次控制模式（reset 后 AI/手动会变）
    if (!snap) return;
    for (const f of snap.fighters) {
      const tag = document.getElementById('ctrl' + f.side);
      if (tag) {
        const kind = f.controller?.kind || 'ai';
        tag.textContent = kind === 'ai' ? `AI · ${diffLabel(f.controller?.difficulty)}` : kind === 'manual' ? '遥控' : '静止';
        tag.classList.toggle('manual', this.manualSide === f.side);
      }
    }
  }

  setNames(a, b) {
    $('nameA').textContent = a;
    $('nameB').textContent = b;
  }

  setSideMeta(meta, snap = null) {
    const s = snap || this.lastSnapshot || this.client.state;
    if (!meta?.fighters || !s) return;
    for (const f of s.fighters) {
      const def = meta.fighters.find((x) => x.id === f.variant);
      const el = document.getElementById('variant' + f.side);
      if (el) el.textContent = def?.tagline || '';
    }
  }

  /** 每帧只做数值更新（便宜） */
  applySnapshot(snap, manualSide = null) {
    if (!snap) return;
    this.manualSide = manualSide;
    this.lastSnapshot = snap;
    const [fA, fB] = snap.fighters;
    if (fA) {
      this.sel.hpA.style.width = `${clamp01(fA.hpPct)}%`;
      this.sel.hpTextA.textContent = `${Math.ceil(fA.hp)} / ${fA.maxHp}`;
      this.sel.stA.style.width = `${clamp01(fA.stamina)}%`;
      this.sel.balA.style.width = `${Math.min(100, fA.balance)}%`;
      this.sel.balA.classList.toggle('high', fA.balance > 62);
      this.sel.hpA.parentElement.classList.toggle('low', fA.hpPct < 25);

      this.hudA.classList.toggle('fallen', !!fA.fallen);
    }
    if (fB) {
      this.sel.hpB.style.width = `${clamp01(fB.hpPct)}%`;
      this.sel.hpTextB.textContent = `${Math.ceil(fB.hp)} / ${fB.maxHp}`;
      this.sel.stB.style.width = `${clamp01(fB.stamina)}%`;
      this.sel.balB.style.width = `${Math.min(100, fB.balance)}%`;
      this.sel.balB.classList.toggle('high', fB.balance > 62);
      this.sel.hpB.parentElement.classList.toggle('low', fB.hpPct < 25);
      this.hudB.classList.toggle('fallen', !!fB.fallen);
    }
    for (const f of snap.fighters) this._applySkills(f);
    // 中央倒计时
    if (snap.state === 'countdown') {
      const s = Math.ceil((snap.countdownMs || 0) / 1000);
      this.countdown(s > 0 ? String(s) : '斗');
    } else {
      this.countdown('');
    }
    // 顶部
    $('clock').textContent = formatTime(snap.remainingMs);
    $('roundLabel').textContent = `第 ${snap.round + 1} 局`;
    const phaseMap = { countdown: '准备', fight: '交锋', finished: '终局' };
    $('phaseLabel').textContent = snap.paused ? '已暂停' : phaseMap[snap.state] || '';
    // 操作标签
    const pcA = $('ctrlA');
    const pcB = $('ctrlB');
    if (pcA) pcA.textContent = this._ctrlText(fA);
    if (pcB) pcB.textContent = this._ctrlText(fB);
    for (const [side, f] of [['A', fA], ['B', fB]]) {
      if (!f) continue;
      const isHuman = this.manualSide === side;
      document.getElementById('takeover' + side).hidden = isHuman;
      document.getElementById('restore' + side).hidden = !isHuman;
      const tag = document.getElementById('ctrl' + side);
      if (tag) tag.classList.toggle('manual', isHuman);
    }
    if (this.apiTab === 'obs') this.renderApi();
  }

  _ctrlText(f) {
    if (!f) return '';
    if (this.manualSide === f.side) return '人类';
    if (f.controller?.kind === 'ai') return `AI · ${diffLabel(f.controller.difficulty)}`;
    if (f.controller?.kind === 'manual') return '遥控';
    return '静止';
  }

  _applySkills(f) {
    const map = this.skills.get(f.side);
    if (!map) return;
    for (const [id, el] of map) {
      const cdLeft = f.cooldownsMs?.[id] ?? 0;
      const ready = cdLeft <= 0 && !f.action && !f.fallen;
      el.btn.classList.toggle('ready', ready);
      el.btn.classList.toggle('active', !!f.action && f.action.id === id);
      if (cdLeft > 0.05) {
        el.cd.style.display = 'grid';
        el.cd.textContent = cdLeft >= 1 ? `${Math.ceil(cdLeft)}` : `${cdLeft.toFixed(1)}`;
        el.cd.style.transform = `scaleY(${Math.min(1, cdLeft / (SKILLS[id].cooldownMs / 1000))})`;
      } else {
        el.cd.style.display = 'none';
      }
    }
  }

  renderApi() {
    const el = $('apiJson');
    if (this.apiTab === 'obs') {
      const snap = this.lastSnapshot;
      const obs = {
        schema: 'ququ.observation/v1（页面内精简展示，完整数据见 /api/v1/fighters/:side/observation）',
        state: snap?.state,
        remainingMs: snap?.remainingMs,
        A: pickObs(snap, 'A'),
        B: pickObs(snap, 'B'),
      };
      el.textContent = JSON.stringify(obs, null, 2);
    } else if (this.apiTab === 'events') {
      el.textContent = this.lastEvents.length
        ? this.lastEvents.map((e) => `${padTime(e.tMs)} ${e.type.padEnd(9)} ${formatEvent(e)}`).join('\n')
        : '等待事件…';
    } else {
      el.textContent = this._curlText();
    }
  }

  _curlText() {
    return `# 1) 看双方位置与对手信息
curl -s http://127.0.0.1:8787/api/v1/fighters/A/observation | jq

# 2) 接管左侧并由脚本控制
curl -s -X POST http://127.0.0.1:8787/api/v1/controller \\
  -H 'content-type: application/json' \\
  -d '{"side":"A","controller":{"kind":"manual"}}'

# 3) 每帧下发移动意图（moveX/moveZ 单位向量，faceDeg 0=+X）
curl -s -X POST http://127.0.0.1:8787/api/v1/intent \\
  -H 'content-type: application/json' \\
  -d '{"side":"A","intent":{"moveX":0.8,"moveZ":0.2,"sprint":true,"faceDeg":0}}'

# 4) 出招：bump / charge / swipe / guard
curl -s -X POST http://127.0.0.1:8787/api/v1/skill \\
  -H 'content-type: application/json' \\
  -d '{"side":"A","skill":"charge","faceDeg":0}'

# 5) WebSocket：/ws 连接后推 30Hz state + 事件；发送同上 action`;
  }

  pushEvent(evt) {
    this.lastEvents.push(evt);
    if (this.lastEvents.length > 12) this.lastEvents.shift();
    if (this.apiTab === 'events') this.renderApi();
  }

  setManual(side) {
    this.manualSide = side;
    if (this.lastSnapshot) this.applySnapshot(this.lastSnapshot, side);
  }

  setConnection(connected) {
    $('apiStatus').textContent = connected ? '已连接 · 30Hz 状态推送' : '断开，重连中…';
    $('led').classList.toggle('err', !connected);
  }

  countdown(text) {
    const el = $('countdown');
    if (!text) {
      el.classList.remove('show');
      return;
    }
    if (el.textContent !== text) el.textContent = text;
    el.classList.add('show');
  }

  banner(title, reason, show = true) {
    const b = $('banner');
    $('bannerTitle').textContent = title;
    $('bannerReason').textContent = reason;
    b.classList.toggle('show', show);
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(100, v ?? 0));
}
function formatTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function diffLabel(d) {
  return { easy: '初级', normal: '中级', hard: '高级' }[d] || d;
}
function padTime(ms) {
  const s = (ms / 1000).toFixed(2);
  return `${'0'.repeat(Math.max(0, 5 - s.length))}${s}`;
}
function pickObs(snap, side) {
  if (!snap) return null;
  const f = snap.fighters.find((x) => x.side === side);
  const rel = snap.relations[side];
  if (!f) return null;
  return {
    hp: f.hp,
    stamina: f.stamina,
    balance: f.balance,
    fallen: f.fallen,
    action: f.action?.id || null,
    x: rel.x,
    z: rel.z,
    headingDeg: rel.headingDeg,
    opponentDistance: rel.opponentDistance,
    opponentBearingDeg: rel.opponentBearingDeg,
    facingOpponentErrDeg: rel.facingOpponentErrDeg,
    wallDistance: rel.wallDistance,
  };
}
function formatEvent(e) {
  const p = e.payload || {};
  switch (e.type) {
    case 'hit': return `${p.attacker}→${p.defender} ${p.skill?.name} -${p.damage}hp / +${p.balance}失衡`;
    case 'skill_start': return `${p.side} 出招 ${p.skill?.name}`;
    case 'fall': return `${p.side} 被顶翻`;
    case 'ko': return `${p.side} 败北（${p.reason}）`;
    case 'match_start': return '开始';
    case 'match_end': return `${p.winnerName} 胜 · ${p.reason}`;
    case 'wall_bump': return `${p.side} 撞到罐壁`;
    case 'shield': return `${p.side} 开局护盾生效`;
    default: return JSON.stringify(p).slice(0, 60);
  }
}

let toastTimer = null;
export function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
