// Progreso local (sin registro) y cliente de la API.
import { utcDay, hashSeed, rng } from './sim.js';

export const SKINS = [
  { id: 'vector', name: 'Vector', hull: 'dart', c: '#f4ff3a', c2: '#ff1f63', how: 'Tuya desde el inicio' },
  { id: 'manta', name: 'Manta', hull: 'manta', c: '#4dffd2', c2: '#1450ff', cost: 60 },
  { id: 'prisma', name: 'Prisma', hull: 'shard', c: '#d9a8ff', c2: '#12c8ff', cost: 140 },
  { id: 'brasa', name: 'Brasa', hull: 'dart', c: '#ff7a1a', c2: '#ff1030', cost: 240 },
  { id: 'gemela', name: 'Gemela', hull: 'fork', c: '#ffffff', c2: '#a020ff', cost: 400 },
  { id: 'intocable', name: 'Intocable', hull: 'manta', c: '#ffd23a', c2: '#ff5a00', feat: 'finish', how: 'Completa los 20 segundos' },
  { id: 'duelista', name: 'Duelista', hull: 'fork', c: '#ff3a5e', c2: '#ffffff', feat: 'duel', how: 'Gana un duelo' },
  { id: 'eclipse', name: 'Eclipse', hull: 'shard', c: '#5a4bff', c2: '#ff1fc7', feat: 'streak', how: 'Juega el reto diario 3 días seguidos' },
];
const POOL = [
  { k: 'clutches', n: 15, text: 'Logra 15 clutch en una partida' }, { k: 'perfects', n: 6, text: 'Logra 6 perfectos en una partida' },
  { k: 'orbs', n: 5, text: 'Recoge 5 orbes en una partida' }, { k: 'maxCombo', n: 12, text: 'Encadena un combo de 12' },
  { k: 'gates', n: 25, text: 'Supera 25 barreras en una partida' }, { k: 'score', n: 15000, text: 'Llega a 15.000 puntos' },
  { k: 'plays', n: 8, sum: true, text: 'Juega 8 partidas' }, { k: 'orbs', n: 20, sum: true, text: 'Recoge 20 orbes en total' },
];
export function missionsFor(day) {
  const r = rng(hashSeed('m:' + day)), p = [...POOL.keys()], out = [];
  while (out.length < 3) out.push(POOL[p.splice(Math.floor(r() * p.length), 1)[0]]);
  return out;
}

const KEY = 'neon-rush-1';
const base = { token: null, name: '', best: 0, shards: 0, owned: ['vector'], skin: 'vector', plays: 0, mute: false, level: null, daily: { day: '', best: 0 }, mis: { day: '', p: [0, 0, 0] }, streak: { day: '', n: 0 }, pending: null };
let raw = null; try { raw = JSON.parse(localStorage.getItem(KEY)); } catch {}
export const S = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
export const wipe = () => { try { localStorage.removeItem(KEY); } catch {} };
export const skinOf = (id) => SKINS.find((s) => s.id === id) || SKINS[0];
export function rollDay() {
  const day = utcDay(Date.now());
  if (S.mis.day !== day) S.mis = { day, p: [0, 0, 0] };
  if (S.daily.day !== day) S.daily = { day, best: 0 };
  return day;
}
/** Aplica una partida al progreso y devuelve las novedades que hay que enseñar. */
export function applyRun(run, mode, wonDuel) {
  const day = rollDay(), news = [], st = { ...run.stats, score: run.score, plays: 1 };
  S.plays++; S.shards += run.stats.orbs + (run.finished ? 5 : 0);
  const record = run.score > S.best && S.best > 0; S.best = Math.max(S.best, run.score);
  if (mode === 'daily') {
    S.daily.best = Math.max(S.daily.best, run.score);
    if (S.streak.day !== day) S.streak = { day, n: S.streak.day === utcDay(Date.now() - 864e5) ? S.streak.n + 1 : 1 };
  }
  missionsFor(day).forEach((m, i) => {
    const before = S.mis.p[i], v = Math.min(m.n, m.sum ? before + st[m.k] : Math.max(before, st[m.k]));
    S.mis.p[i] = v;
    if (before < m.n && v >= m.n) { S.shards += 25; news.push(`Misión cumplida: +25 orbes`); }
  });
  const feat = { finish: run.finished, duel: wonDuel, streak: S.streak.n >= 3 };
  for (const s of SKINS) if (s.feat && feat[s.feat] && !S.owned.includes(s.id)) { S.owned.push(s.id); news.push(`Nave desbloqueada: ${s.name}`); }
  save();
  return { record, news };
}

async function call(method, path, body, token = S.token) {
  let r;
  try {
    r = await fetch('/api' + path, { method, headers: { ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(9000) });
  } catch { throw Object.assign(new Error('Sin conexión. Tu progreso sigue guardado en este dispositivo.'), { offline: true }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'El servidor no responde. Prueba de nuevo.'), { status: r.status, offline: r.status >= 500 });
  return j;
}
let joining = null;
async function join() {
  if (S.token) return;
  joining ??= call('POST', '/player', S.name ? { name: S.name } : {}, null).then((p) => { S.token = p.token; S.name = p.name; save(); if (S.skin !== 'vector') call('PATCH', '/player', { skin: S.skin }).catch(() => {}); }).finally(() => { joining = null; });
  return joining;
}
async function authed(method, path, body) {
  await join();
  try { return await call(method, path, body); }
  catch (e) { if (e.status !== 401) throw e; S.token = null; await join(); return call(method, path, body); }
}
export const api = {
  board: (scope) => call('GET', '/leaderboard?scope=' + scope),
  duel: (code) => call('GET', '/duel/' + code),
  duels: () => (S.token ? call('GET', '/duels') : Promise.resolve({ duels: [] })),
  createDuel: (run) => authed('POST', '/duel', run ? { run } : {}),
  update: async (v) => { const r = await authed('PATCH', '/player', v); S.name = r.name; save(); return r; },
  forget: () => (S.token ? call('DELETE', '/player') : Promise.resolve()),
  async submit(run) {
    try {
      const r = await authed('POST', '/run', run);
      const p = S.pending; if (p) { S.pending = null; save(); authed('POST', '/run', p).catch(() => {}); }
      return r;
    } catch (e) {
      if (e.offline && run.score > (S.pending?.score || 0)) { S.pending = run; save(); }
      throw e;
    }
  },
};
