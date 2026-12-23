// Simulación determinista, compartida por el navegador y el servidor.
// Una partida es solo { seed, taps }: con eso se reproduce y se puntúa exactamente igual en ambos lados.
export const DURATION = 20000;           // ms
export const BPM = 144;                  // 20 s = 48 pulsos = 12 compases exactos
export const BEAT = 60000 / BPM;
export const FLIP = 110;                 // ms que tarda la nave en cruzar
export const GATE_LEN = 30;              // ms que dura el paso por una barrera
export const CLUTCH = 260, PERFECT = 120;
export const MAX_MULT = 8;

export function rng(seed) {              // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const dailySeed = (day) => hashSeed('neon-rush:' + day);

/** Distancia recorrida (unidades de mundo) en el instante t (ms). La velocidad pasa de 48 a 118 u/s. */
export const speedAt = (t) => 48 + 70 * Math.min(1, Math.max(0, t / DURATION));
export function distAt(t) {
  const s = Math.min(t, DURATION) / 1000, D = DURATION / 1000;
  const extra = Math.max(0, t - DURATION) / 1000;
  return 48 * s + (70 / D) * s * s / 2 + extra * 118;
}

/** side: -1 bloquea el suelo, +1 bloquea el techo. */
export function buildTrack(seed) {
  const r = rng(seed), gates = [], orbs = [];
  let side = -1, same = 0, halves = 0;   // la nave empieza en el suelo: la primera barrera obliga a tocar
  const add = (beat, pAlt) => {
    if (gates.length) {
      if (same >= 2 || r() < pAlt) { side = -side; same = 0; } else same++;
    }
    gates.push({ t: Math.round(beat * BEAT), side });
  };
  for (let b = 4; b < 48; b++) {
    if (b < 16) { if (b % 2 === 0) add(b, 0.75); }
    else if (b < 32) add(b, 0.62);
    else {
      add(b, 0.62);
      if (b < 47 && halves < 3 && r() < 0.42) { add(b + 0.5, 0.7); halves++; } else halves = 0;
    }
  }
  for (let i = 0; i < gates.length - 1; i++) {
    const a = gates[i], b = gates[i + 1], gap = b.t - a.t;
    if (gap < 400 || r() > 0.6) continue;
    // El orbe fácil está en el lado seguro; el arriesgado, justo donde llega la barrera.
    orbs.push({ t: a.t + Math.round(gap / 2), side: r() < 0.5 ? b.side : -b.side });
  }
  return { gates, orbs };
}

export class Run {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.track = buildTrack(this.seed);
    this.events = [
      ...this.track.gates.flatMap((g, i) => [{ t: g.t, k: 'in', g, i }, { t: g.t + GATE_LEN, k: 'out', g, i }]),
      ...this.track.orbs.map((o, i) => ({ t: o.t, k: 'orb', o, i })),
    ].sort((a, b) => a.t - b.t);
    this.ev = 0; this.t = 0; this.bonus = 0; this.combo = 0;
    this.alive = true; this.finished = false;
    this.flips = [{ t: -1e6, u0: -1, side: -1 }];
    this.taps = [];
    this.log = [];                       // sucesos para la capa visual y sonora
    this.stats = { gates: 0, clutches: 0, perfects: 0, orbs: 0, maxCombo: 0 };
  }
  get over() { return !this.alive || this.finished; }
  get mult() { return Math.min(MAX_MULT, 1 + Math.floor(this.combo / 3)); }
  get score() { return this.bonus + Math.floor(this.t / 10); }
  get side() { return this.flips[this.flips.length - 1].side; }

  /** Altura normalizada: -1 suelo, +1 techo. Vale para cualquier instante pasado. */
  uAt(t) {
    let i = this.flips.length - 1;
    while (i > 0 && this.flips[i].t > t) i--;
    const f = this.flips[i], k = Math.min(1, Math.max(0, (t - f.t) / FLIP));
    return f.u0 + (f.side - f.u0) * (1 - (1 - k) * (1 - k));
  }
  tap(ms) {
    const t = Math.max(this.t, Math.ceil(ms));
    this.advance(t);
    if (this.over) return false;
    this.flips.push({ t, u0: this.uAt(t), side: -this.side });
    this.taps.push(t);
    this.log.push({ t, k: 'flip', side: this.side });
    return true;
  }
  advance(to) {
    to = Math.min(DURATION, Math.floor(to));
    while (!this.over && this.ev < this.events.length && this.events[this.ev].t <= to) {
      const e = this.events[this.ev++];
      this.t = e.t;
      const u = this.uAt(e.t);
      if (e.k === 'orb') {
        if (u * e.o.side > 0.4) {
          const pts = 100 * this.mult;
          this.bonus += pts; this.stats.orbs++;
          this.log.push({ t: e.t, k: 'orb', i: e.i, pts, side: e.o.side });
        }
        continue;
      }
      if (u * e.g.side > 0.38) {
        this.alive = false;
        this.log.push({ t: e.t, k: 'crash', side: e.g.side });
        return;
      }
      if (e.k === 'out') this.#pass(e.g);
    }
    if (this.alive && to > this.t) this.t = to;
    if (this.alive && this.t >= DURATION && !this.finished) {
      this.finished = true;
      this.bonus += 2000;
      this.log.push({ t: this.t, k: 'finish', pts: 2000 });
    }
  }
  #pass(g) {
    this.stats.gates++;
    const n = this.flips.length, f = this.flips[n - 1], held = n > 1 ? f.t - this.flips[n - 2].t : 0;
    const late = g.t - f.t;
    let pts = 50, kind = 'pass';
    if (n > 1 && late >= 0 && late <= CLUTCH && held >= FLIP) {
      pts += 50 + Math.floor((CLUTCH - late) * 250 / CLUTCH);
      kind = late <= PERFECT ? 'perfect' : 'clutch';
      this.combo++; this.stats.clutches++;
      if (kind === 'perfect') this.stats.perfects++;
      this.stats.maxCombo = Math.max(this.stats.maxCombo, this.combo);
    }
    pts *= this.mult;
    this.bonus += pts;
    this.log.push({ t: this.t, k: kind, pts, side: g.side, mult: this.mult });
  }
}

/** Reproduce una partida grabada; sirve para repeticiones, fantasmas y validación. */
export class Replay {
  constructor(seed, taps) { this.run = new Run(seed); this.queue = taps; this.i = 0; }
  to(t) {
    while (this.i < this.queue.length && this.queue[this.i] <= t && !this.run.over) this.run.tap(this.queue[this.i++]);
    this.run.advance(t);
    return this.run;
  }
}
export function simulate(seed, taps) { return new Replay(seed, taps).to(DURATION); }

export function validTaps(taps) {
  if (!Array.isArray(taps) || taps.length > 250) return false;
  let prev = -1;
  for (const t of taps) {
    if (!Number.isInteger(t) || t < 0 || t >= DURATION || (prev >= 0 && t - prev < 15)) return false;
    prev = t;
  }
  return true;
}

/** Piloto automático (menú y pruebas). */
export function botTaps(seed, lead = 150) {
  const taps = []; let side = -1, free = 0;
  for (const g of buildTrack(seed).gates) {
    if (g.side === side) { taps.push(Math.max(free, g.t - lead)); side = -side; }
    free = g.t + GATE_LEN + 5;
  }
  return taps;
}
