// 程序化音效：全部用 WebAudio 合成，无外部音频文件。
let ctx = null;
let master = null;
let enabled = true;

export function initAudio() {
  if (ctx) return ctx;
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);
  return ctx;
}

export function resumeAudio() {
  if (ctx && ctx.state === 'suspended') ctx.resume();
}

export function setAudioEnabled(v) {
  enabled = !!v;
  if (master) master.gain.value = enabled ? 0.5 : 0;
}
export function audioEnabled() {
  return enabled;
}

function noiseBuffer(seconds = 0.3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function env(gain, t0, attack, decay, peak = 1) {
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

function burst(freq, dur, kind = 'hit') {
  if (!ctx || !enabled) return;
  const t0 = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(dur + 0.05);
  const filt = ctx.createBiquadFilter();
  filt.type = kind === 'hit' ? 'bandpass' : 'lowpass';
  filt.frequency.setValueAtTime(freq, t0);
  filt.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.25), t0 + dur);
  filt.Q.value = kind === 'hit' ? 1.2 : 1;
  const g = ctx.createGain();
  env(g, t0, 0.004, dur, kind === 'hit' ? 0.9 : 0.4);
  src.connect(filt).connect(g).connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.06);
}

function tone(freq, dur, type = 'sine', gainPeak = 0.2, delay = 0) {
  if (!ctx || !enabled) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  const g = ctx.createGain();
  env(g, t0, 0.01, dur, gainPeak);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + delay + 0.05);
}

export const sfx = {
  impact(strength = 1) {
    burst(900 + 600 * Math.min(1.5, strength), 0.06, 'hit');
    tone(120 + Math.random() * 30, 0.12, 'triangle', 0.2 * Math.min(1.2, strength));
  },
  dash() {
    burst(260, 0.16, 'woosh');
    tone(70, 0.16, 'sine', 0.12);
  },
  guard() {
    tone(880, 0.2, 'sine', 0.08);
    tone(1320, 0.15, 'sine', 0.05, 0.03);
    burst(300, 0.2, 'woosh');
  },
  swipe() {
    burst(450, 0.12, 'woosh');
  },
  bump() {
    tone(90, 0.08, 'square', 0.08);
    burst(400, 0.04, 'hit');
  },
  fall() {
    tone(60, 0.4, 'sawtooth', 0.2);
    burst(120, 0.4, 'woosh');
    tone(200, 0.3, 'triangle', 0.15, 0.1);
  },
  ko() {
    tone(220, 0.8, 'sawtooth', 0.14);
    tone(110, 1.0, 'sine', 0.18, 0.05);
    burst(150, 0.6, 'woosh');
  },
  count() {
    tone(660, 0.15, 'sine', 0.12);
    tone(990, 0.1, 'sine', 0.06, 0.02);
  },
  fight() {
    tone(330, 0.25, 'triangle', 0.16);
    tone(440, 0.35, 'triangle', 0.14, 0.12);
    tone(550, 0.5, 'triangle', 0.12, 0.26);
  },
  win() {
    tone(523, 0.3, 'triangle', 0.15);
    tone(659, 0.35, 'triangle', 0.14, 0.14);
    tone(784, 0.6, 'triangle', 0.13, 0.3);
  },
};
