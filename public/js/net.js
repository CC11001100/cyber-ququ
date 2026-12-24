// 前端网络层：WebSocket 实时状态 + REST 控制。
// 页面本身也只走公开 API，和外部 agent 用同一套接口。

const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
const API = '/api/v1';

export class QuquClient {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.reconnectDelay = 500;
    this.state = null;
    this.meta = null;
    this.arenaDesc = null;
    this.welcome = null;
    this.eventCursor = 0;
    this.connected = false;
    this._pendingAcks = new Map();
  }

  on(kind, fn) {
    if (!this.handlers.has(kind)) this.handlers.set(kind, new Set());
    this.handlers.get(kind).add(fn);
    return () => this.handlers.get(kind).delete(fn);
  }

  _emit(kind, data) {
    for (const fn of this.handlers.get(kind) || []) {
      try {
        fn(data);
      } catch (err) {
        console.error('[handler]', kind, err);
      }
    }
  }

  connect() {
    const ws = new WebSocket(WS_URL);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.reconnectDelay = 500;
      this._emit('status', { connected: true });
    };
    ws.onclose = () => {
      this.connected = false;
      this._emit('status', { connected: false });
      setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(4000, this.reconnectDelay * 1.7);
    };
    ws.onerror = () => {};
    ws.onmessage = (msg) => {
      let data;
      try {
        data = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (data.kind === 'welcome') {
        this.welcome = data;
        this.meta = data.meta;
        this.arenaDesc = data.arena;
        this.state = data.snapshot;
        this._emit('welcome', data);
      } else if (data.kind === 'state') {
        this.state = data.snapshot;
        this._emit('state', data.snapshot);
      } else if (data.kind === 'reset') {
        this.state = data.snapshot;
        this.arenaDesc = data.arena;
        this._emit('reset', data);
      } else if (data.kind === 'event') {
        this._emit('event', data);
      } else if (data.kind === 'ack' || data.kind === 'error') {
        this._emit('ack', data);
      }
    };
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  async post(path, body) {
    const res = await fetch(ApiUrl(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = { ok: false, error: { code: 'NETWORK', message: `HTTP ${res.status}` } };
    }
    if (!res.ok || !data.ok) {
      throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), {
        code: data?.error?.code || 'ERROR',
        retryAfterMs: data?.error?.retryAfterMs,
      });
    }
    return data;
  }

  async get(path) {
    const res = await fetch(ApiUrl(path));
    return res.json();
  }

  setIntent(side, intent) {
    return this.send({ action: 'intent', side, intent });
  }

  skill(side, id, faceDeg = null) {
    return this.send({ action: 'skill', side, skill: id, ...(faceDeg !== null ? { faceDeg } : {}) });
  }

  setController(side, controller) {
    return this.post('/controller', { side, controller });
  }

  pause(paused) {
    return this.post('/pause', { paused });
  }

  reset(body = {}) {
    return this.post('/reset', body);
  }
}

function ApiUrl(p) {
  return `${API}${p}`;
}
