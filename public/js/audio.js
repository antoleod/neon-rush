// Música electrónica generada en vivo a 144 BPM. Las capas entran con cada tramo y el filtro se abre con el combo.
import { BEAT, rng } from './sim.js';

const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const CHORDS = [[0, 3, 7, 10], [-4, 0, 3, 7], [3, 7, 10, 14], [-2, 2, 5, 9]];   // i, VI, III, VII

export class AudioEngine {
  constructor() { this.ctx = null; this.muted = false; this.combo = 0; }
  unlock() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      const c = this.ctx = new C({ latencyHint: 'interactive' });
      this.master = c.createDynamicsCompressor(); this.master.threshold.value = -14; this.master.ratio.value = 5;
      this.speakers = c.createGain(); this.speakers.gain.value = this.muted ? 0 : 0.8;
      this.an = c.createAnalyser(); this.an.fftSize = 256; this.an.smoothingTimeConstant = 0.6; this.bins = new Uint8Array(128);
      this.master.connect(this.speakers).connect(c.destination); this.master.connect(this.an);
      if (c.createMediaStreamDestination) { this.tapOut = c.createMediaStreamDestination(); this.master.connect(this.tapOut); }
      const n = this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate), d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.fx = c.createGain(); this.fx.gain.value = 0.55; this.fx.connect(this.master);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  setMuted(m) { this.muted = m; if (this.ctx) this.speakers.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.02); }
  bass() {
    if (!this.ctx || this.ctx.state !== 'running') return 0;
    this.an.getByteFrequencyData(this.bins);
    return (this.bins[0] + this.bins[1] + this.bins[2]) / 765;
  }

  start({ offset = 0, seed = 0, loop = false, gain = 1 } = {}) {
    this.stop();
    if (!this.ctx) return;
    const c = this.ctx, bus = c.createGain(), duck = c.createGain(), lp = c.createBiquadFilter(), dl = c.createDelay(1), fb = c.createGain();
    bus.gain.value = gain; lp.type = 'lowpass'; lp.frequency.value = loop ? 700 : 18000; lp.connect(bus).connect(this.master);
    duck.connect(lp); dl.delayTime.value = BEAT * 0.75 / 1000; fb.gain.value = 0.34; dl.connect(fb).connect(dl); fb.connect(duck);
    const s = this.s = { bus, duck, lp, dl, loop, root: 41 + seed % 5, r: rng(seed), step: Math.ceil(offset / (BEAT / 4)), t0: c.currentTime + 0.04 - offset / 1000 };
    this.combo = 0;
    const pump = () => {
      while (this.s === s && (s.loop || s.step < 196)) {
        const at = s.t0 + s.step * BEAT / 4000;
        if (at > c.currentTime + 0.16) break;
        if (at > c.currentTime - 0.02) this.#step(s, s.step, Math.max(at, c.currentTime));
        s.step++;
      }
    };
    pump(); s.timer = setInterval(pump, 40);
  }
  stop(fade = 0.05) {
    const s = this.s; if (!s) return;
    this.s = null; clearInterval(s.timer);
    s.bus.gain.setTargetAtTime(0, this.ctx.currentTime, fade);
    setTimeout(() => { s.bus.disconnect(); s.dl.disconnect(); }, 1000 + fade * 5000);
  }

  #step(s, n, t) {
    const q = s.loop ? n % 64 : n, beat = q >> 2, sub = q & 3, bar = q >> 4, part = s.loop ? 0 : Math.min(2, q / 64 | 0);
    if (!s.loop && q >= 192) { if (q === 192) for (const k of CHORDS[0]) this.#tone(s.duck, 'sawtooth', midi(s.root + 24 + k), t, 1.4, 0.07, 3500); return; }
    const ch = CHORDS[bar % 4], fill = !s.loop && (q % 64) >= 56 && q < 184;
    if (sub === 0 && !(fill && beat % 2)) this.#kick(s, t);
    if (fill && part < 2) this.#noise(s.bus, t, 0.05, 0.05 + (q % 64 - 56) * 0.018, 'bandpass', 1800 + (q % 8) * 500);
    if (q % 64 === 0 && q > 0) this.#noise(s.bus, t, 1.6, 0.22, 'highpass', 5000);
    if (sub === 2) this.#noise(s.bus, t, 0.07, 0.13, 'highpass', 8500);
    else if (part > 0) this.#noise(s.bus, t, 0.025, 0.05, 'highpass', 10000);
    if (sub !== 0) this.#tone(s.duck, 'sawtooth', midi(s.root - 12 + ch[0] + (sub === 3 && s.r() < 0.35 ? 12 : 0)), t, 0.11, 0.3, 380 + part * 420 + this.combo * 45, 6);
    if (part > 0 && sub === 0 && beat % 2) this.#noise(s.bus, t, 0.16, 0.3, 'bandpass', 1900);
    const arp = ch[(q * 3 + (q >> 3)) % 4] + (q % 3 === 0 ? 12 : 0);
    if (part > 0 || sub % 2 === 0) {
      const f = Math.min(9000, 900 + part * 900 + this.combo * 420);
      this.#tone(s.duck, 'square', midi(s.root + 24 + arp), t, 0.1, 0.06 + part * 0.012, f, 4);
      if (part > 0 && sub === 0) this.#tone(s.dl, 'sawtooth', midi(s.root + 36 + arp), t, 0.09, 0.05, f, 3);
    }
    if (part === 2 && (q & 7) === 0) for (const k of ch) for (const d of [-7, 8]) this.#tone(s.duck, 'sawtooth', midi(s.root + 24 + k), t, 0.42, 0.028, 2600 + this.combo * 200, 1, d);
    if (part < 1 && q % 16 === 0) for (const k of ch) this.#tone(s.duck, 'sawtooth', midi(s.root + 12 + k), t, 1.5, 0.03, 900, 1, 5);
  }
  #kick(s, t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    g.gain.setValueAtTime(0.85, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    o.connect(g).connect(s.bus); o.start(t); o.stop(t + 0.28);
    s.duck.gain.setValueAtTime(0.25, t); s.duck.gain.linearRampToValueAtTime(1, t + 0.17);
  }
  #noise(out, t, len, vol, type, f) {
    const c = this.ctx, b = c.createBufferSource(), g = c.createGain(), q = c.createBiquadFilter();
    b.buffer = this.noise; b.loop = true; q.type = type; q.frequency.value = f;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    b.connect(q).connect(g).connect(out); b.start(t, Math.random() * 0.8); b.stop(t + len + 0.02);
  }
  #tone(out, type, f, t, len, vol, cut, Q = 1, det = 0) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), q = c.createBiquadFilter();
    o.type = type; o.frequency.value = f; o.detune.value = det; q.type = 'lowpass'; q.Q.value = Q;
    q.frequency.setValueAtTime(cut, t); q.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.35), t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(q).connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
    return o;
  }
  play(k, x = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, f = this.fx, root = (this.s?.root ?? 41) + 36;
    if (k === 'flip') this.#tone(f, 'triangle', x > 0 ? 330 : 220, t, 0.09, 0.3, 4000).frequency.exponentialRampToValueAtTime(x > 0 ? 880 : 110, t + 0.08);
    else if (k === 'clutch' || k === 'perfect') {
      const n = [0, 3, 7, 10, 12, 15, 19, 22, 24][Math.min(8, x % 9)];
      this.#tone(f, 'square', midi(root + n), t, 0.16, 0.2, 6000);
      if (k === 'perfect') this.#tone(f, 'sine', midi(root + n + 12), t + 0.05, 0.3, 0.32, 9000);
    } else if (k === 'orb') { this.#tone(f, 'sine', 1320, t, 0.12, 0.3, 9000); this.#tone(f, 'sine', 1980, t + 0.06, 0.2, 0.3, 9000); }
    else if (k === 'crash') {
      this.#noise(f, t, 1.1, 1.3, 'lowpass', 900); this.#noise(f, t, 0.25, 0.8, 'highpass', 2500);
      this.#tone(f, 'sawtooth', 160, t, 0.8, 0.9, 900).frequency.exponentialRampToValueAtTime(28, t + 0.7);
    } else if (k === 'finish') [0, 7, 12, 15, 19, 24].forEach((n, i) => this.#tone(f, 'square', midi(root + n), t + i * 0.06, 0.5, 0.2, 7000));
    else if (k === 'ui') this.#tone(f, 'sine', 620, t, 0.05, 0.18, 5000);
  }
}
