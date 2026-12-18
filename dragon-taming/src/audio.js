// DRAGON TAMER — Web Audio 효과음 합성기
export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.muted = false;
    try { this.muted = localStorage.getItem('dragon.muted') === '1'; } catch { /* ignore */ }
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);

    const len = Math.floor(this.ctx.sampleRate * 1.0);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }

  setMuted(m) {
    this.muted = !!m;
    try { localStorage.setItem('dragon.muted', this.muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.02);
  }

  tone(freq, dur, { to = freq, type = 'sine', vol = 0.2, delay = 0, attack = 0.006 } = {}) {
    if (!this.ctx || this.muted) return;
    try {
      const t = this.ctx.currentTime + delay;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (to !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.06);
    } catch { /* ignore */ }
  }

  noise(dur, { vol = 0.2, freq = 800, q = 1, to = freq, type = 'bandpass', delay = 0 } = {}) {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
    try {
      const t = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter();
      f.type = type; f.Q.value = q;
      f.frequency.setValueAtTime(Math.max(30, freq), t);
      if (to !== freq) f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.0002, vol), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t); src.stop(t + dur + 0.06);
    } catch { /* ignore */ }
  }

  click() { this.tone(620, 0.07, { to: 860, type: 'triangle', vol: 0.11 }); }
  open() { this.tone(440, 0.08, { to: 660, type: 'sine', vol: 0.1 }); }

  step(big = false) {
    if (big) {
      this.tone(72, 0.2, { to: 38, type: 'sine', vol: 0.36 });
      this.noise(0.14, { vol: 0.12, freq: 220, q: 0.8, type: 'lowpass' });
    } else {
      this.noise(0.05, { vol: 0.06, freq: 520, q: 0.7, type: 'lowpass' });
    }
  }

  throw_() { this.noise(0.18, { vol: 0.12, freq: 600, to: 1900, q: 1.2 }); }
  eat() {
    this.tone(250, 0.09, { to: 140, type: 'square', vol: 0.07 });
    this.noise(0.09, { vol: 0.1, freq: 900, q: 0.7, delay: 0.05 });
  }
  bond() {
    this.tone(520, 0.16, { to: 780, type: 'sine', vol: 0.13 });
    this.tone(780, 0.22, { to: 1040, type: 'sine', vol: 0.09, delay: 0.09 });
  }
  hit() {
    this.noise(0.1, { vol: 0.2, freq: 320, q: 0.6, type: 'lowpass' });
    this.tone(140, 0.1, { to: 70, type: 'square', vol: 0.09 });
  }
  hurt() { this.tone(320, 0.2, { to: 120, type: 'sawtooth', vol: 0.11 }); }
  bite() {
    this.noise(0.09, { vol: 0.2, freq: 1200, q: 1.5 });
    this.tone(180, 0.08, { to: 90, type: 'square', vol: 0.07 });
  }

  roar(big = 1) {
    const base = 115 / Math.max(0.6, big);
    this.tone(base, 0.9, { to: base * 0.5, type: 'sawtooth', vol: 0.2 });
    this.tone(base * 1.5, 0.8, { to: base * 0.7, type: 'square', vol: 0.06, delay: 0.03 });
    this.noise(0.9, { vol: 0.22, freq: 420 / big, to: 130 / big, q: 0.8 });
    this.noise(0.5, { vol: 0.1, freq: 1200, to: 300, q: 0.5, delay: 0.08 });
  }

  tame() {
    const notes = [523, 659, 784, 1047, 1319];
    notes.forEach((f, i) => {
      this.tone(f, 0.28, { type: 'triangle', vol: 0.15, delay: i * 0.09 });
      this.tone(f * 2, 0.2, { type: 'sine', vol: 0.045, delay: i * 0.09 });
    });
    this.tone(262, 0.7, { type: 'sine', vol: 0.09, delay: 0.15 });
  }

  skill(kind) {
    if (kind === 'roar') return this.roar(2.6);
    if (kind === 'stomp') {
      this.tone(60, 0.55, { to: 26, type: 'sine', vol: 0.45 });
      this.noise(0.5, { vol: 0.3, freq: 260, to: 60, q: 0.6, type: 'lowpass' });
      return;
    }
    if (kind === 'fly') {
      this.noise(0.5, { vol: 0.12, freq: 300, to: 1400, q: 0.9 });
      this.tone(240, 0.4, { to: 520, type: 'sine', vol: 0.08 });
      return;
    }
    if (kind === 'tail') {
      this.noise(0.36, { vol: 0.22, freq: 320, to: 1400, q: 1.4 });
      this.tone(160, 0.3, { to: 80, type: 'triangle', vol: 0.1 });
      return;
    }
    this.noise(0.35, { vol: 0.2, freq: 900, to: 300, q: 1.2 });
    this.tone(300, 0.3, { to: 640, type: 'sawtooth', vol: 0.08 });
  }


  // 드래곤 속성별 브레스 소리
  breath(el = 'fire') {
    if (el === 'ice') {
      this.noise(0.65, { vol: 0.2, freq: 2600, to: 900, q: 0.9 });
      this.tone(1320, 0.5, { to: 660, type: 'sine', vol: 0.06 });
    } else if (el === 'storm') {
      this.noise(0.5, { vol: 0.22, freq: 1800, to: 420, q: 1.4 });
      for (let i = 0; i < 3; i++) this.tone(180, 0.1, { to: 60, type: 'square', vol: 0.1, delay: 0.05 + i * 0.09 });
    } else if (el === 'nature') {
      this.noise(0.55, { vol: 0.14, freq: 700, to: 1500, q: 0.8 });
      this.tone(440, 0.4, { to: 660, type: 'triangle', vol: 0.07 });
    } else if (el === 'water') {
      this.noise(0.6, { vol: 0.2, freq: 500, to: 1300, q: 0.7 });
      this.tone(300, 0.45, { to: 220, type: 'sine', vol: 0.08 });
    } else if (el === 'dark' || el === 'cosmic') {
      this.tone(150, 0.6, { to: 70, type: 'sawtooth', vol: 0.12 });
      this.noise(0.6, { vol: 0.16, freq: 380, to: 140, q: 0.8 });
    } else if (el === 'gold') {
      this.tone(660, 0.5, { to: 1320, type: 'triangle', vol: 0.11 });
      this.noise(0.5, { vol: 0.12, freq: 1200, to: 2600, q: 0.8 });
    } else {
      this.noise(0.65, { vol: 0.24, freq: 520, to: 180, q: 0.7 });
      this.tone(190, 0.55, { to: 80, type: 'sawtooth', vol: 0.12 });
    }
  }
  // 드래곤 캡슐 투척 / 흔들림 / 포획 성공·실패
  capsuleThrow() { this.tone(520, 0.16, { to: 980, type: 'triangle', vol: 0.1 }); this.noise(0.14, { vol: 0.08, freq: 1400, to: 600, q: 1 }); }
  capsuleShake() { this.tone(300, 0.07, { to: 240, type: 'square', vol: 0.08 }); }
  capsuleClick() { this.tone(880, 0.08, { to: 1320, type: 'triangle', vol: 0.1 }); }
  capsuleCatch() {
    [659, 880, 1175, 1568].forEach((f, i) => this.tone(f, 0.24, { type: 'triangle', vol: 0.13, delay: i * 0.085 }));
    this.tone(330, 0.6, { type: 'sine', vol: 0.08, delay: 0.12 });
  }
  capsuleFail() { this.tone(420, 0.18, { to: 160, type: 'sawtooth', vol: 0.1 }); this.noise(0.2, { vol: 0.12, freq: 500, to: 200, q: 0.8 }); }
  evolve() {
    [392, 523, 659, 784, 1047, 1319].forEach((f, i) => {
      this.tone(f, 0.36, { type: 'triangle', vol: 0.14, delay: i * 0.1 });
      this.tone(f * 2, 0.3, { type: 'sine', vol: 0.05, delay: i * 0.1 });
    });
    this.noise(0.7, { vol: 0.12, freq: 400, to: 2400, q: 0.8 });
  }

  cooldown() { this.tone(180, 0.09, { type: 'square', vol: 0.05 }); }
  deny() { this.tone(220, 0.12, { to: 160, type: 'square', vol: 0.07 }); }
  heart() { this.tone(880, 0.12, { to: 1180, type: 'sine', vol: 0.08 }); }
}
