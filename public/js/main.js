import { Run, Replay, botTaps, DURATION, dailySeed } from './sim.js';
import { World, SHIPS } from './world.js';
import { AudioEngine } from './audio.js';
import { ClipRecorder, clipSupported } from './clip.js';
import { S, save, wipe, SKINS, skinOf, missionsFor, rollDay, applyRun, api } from './store.js';

const $ = (id) => document.getElementById(id);
const num = (n) => Math.round(n).toLocaleString('es-ES');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const audio = new AudioEngine(); audio.muted = S.mute;
const freshSeed = () => (Math.random() * 0x100000000) >>> 0;
const REPLAY_BACK = 8000, POST = 700, CARD = 1900;

let world, mode = 'load', cur = null, last = null, duel = null, demo = null, rep = null, clip = null, clipFile = null, startAt = 0, postAt = 0, prev = 0;
const setMode = (m) => { mode = document.body.dataset.mode = m; };

// ---------- avisos ----------
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidePopover?.(); t.showPopover?.(); void t.offsetWidth; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800); }
const buzz = (p) => { try { if (!S.mute) navigator.vibrate?.(p); } catch {} };

// ---------- partida ----------
function start(kind = cur?.kind || 'free') {
  if (kind === 'duel' && !duel) kind = 'free';
  dropClip(); $('sheet').open && $('sheet').close();
  audio.unlock();
  const seed = kind === 'daily' ? dailySeed(rollDay()) : kind === 'duel' ? duel.seed : freshSeed();
  cur = { kind, run: new Run(seed), ghost: kind === 'duel' ? new Replay(duel.seed, duel.taps) : null, pop: null };
  world.setSkin(world.ship, skinOf(S.skin));
  if (cur.ghost) { const g = skinOf(duel.skin); world.setSkin(world.ghost, { ...g, c: '#ffffff', c2: g.c }); }
  world.load(cur.run);
  audio.start({ seed });
  startAt = performance.now();
  $('hint').classList.toggle('on', S.plays < 3);
  $('rival').textContent = cur.ghost ? `${duel.name}: ${num(duel.score)}` : '';
  $('mult').textContent = ''; $('pop').classList.remove('on'); shown = -1;
  setMode('play');
}
const LABEL = { clutch: ['Clutch', '#ffffff'], perfect: ['Perfecto', '#f4ff3a'], orb: ['Orbe', '#ffe98a'] };
/** Convierte los sucesos de la simulación en luz, sonido y texto. Lo comparten el juego y la repetición. */
function react(run, t, ghost, live, holder) {
  const skin = skinOf(live ? S.skin : last?.skin || S.skin);
  for (const e of run.log) {
    const [x, y] = world.shipPos(run, e.t, ghost);
    audio.combo = run.combo;
    if (e.k === 'flip') { world.burst(x, y, 0.6, 12, skin.c2, 7, 0.4, -e.side * 5, 6); audio.play('flip', e.side); if (live) buzz(8); }
    else if (e.k === 'pass') world.kick = Math.max(world.kick, 0.15);
    else if (e.k === 'clutch' || e.k === 'perfect') {
      const p = e.k === 'perfect';
      world.kick = p ? 1 : 0.6; world.shake = p ? 0.22 : 0.1;
      world.burst(x, e.side * 1.6, 0, p ? 60 : 28, p ? '#f4ff3a' : skin.c, p ? 17 : 11, 0.6, 0, 8);
      audio.play(e.k, run.combo); if (live) buzz(p ? 22 : 12);
    } else if (e.k === 'orb') { world.takeOrb(e.i); world.burst(x, y, 0, 26, '#ffe23a', 10, 0.5, 0, 6); audio.play('orb'); }
    else if (e.k === 'crash') {
      for (const c of [skin.c, skin.c2, '#ffffff']) world.burst(x, y, 0, 110, c, 24, 1.3, -e.side * 3, 7);
      world.shake = 1.1; audio.stop(0.12); audio.play('crash'); if (live) { buzz([60, 40, 120]); flash('#ff1f63', 0.4); }
    } else if (e.k === 'finish') { for (const c of ['#f4ff3a', '#63dcff']) world.burst(x, y, 0, 100, c, 20, 1.2, 0, 6); world.kick = 1.6; audio.play('finish'); if (live) { buzz([30, 30, 30, 30, 90]); flash('#f4ff3a', 0.3); } }
    const l = LABEL[e.k];
    if (l) { const text = `${l[0]} +${num(e.pts)}`; holder.pop = { text, color: l[1], at: t }; if (live) pop(text, l[1]); }
  }
  run.log.length = 0;
}
function flash(c, a) { if (!reduced) { const f = $('flash'); f.style.setProperty('--c', c); f.animate([{ opacity: a }, { opacity: 0 }], 320); } }
function pop(text, color) { const p = $('pop'); p.textContent = text; p.style.color = color; p.classList.remove('on'); void p.offsetWidth; p.classList.add('on'); }
let shown = -1;
function hud(run) {
  const s = run.score; if (s === shown) return; shown = s;
  $('score').textContent = num(s); $('bar').firstElementChild.style.transform = `scaleX(${run.t / DURATION})`;
  const m = run.mult > 1 ? `x${run.mult}` : ''; if ($('mult').textContent !== m) $('mult').textContent = m;
}
function finishRun() {
  const { run, kind } = cur, won = kind === 'duel' && !duel.mine && run.score > duel.score, prevBest = kind === 'daily' ? S.daily.best : S.best;
  const { record, news } = applyRun(run, kind, won);
  const mine = last = { seed: run.seed, taps: run.taps, score: run.score, kind, end: run.t, finished: run.finished, skin: S.skin, id: null };
  postAt = performance.now(); setMode('post'); $('hint').classList.remove('on');

  const secs = (run.t / 1000).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  let head = run.finished ? '¡20 segundos completos!' : `Aguantaste ${secs} segundos`;
  if (kind === 'duel' && !duel.mine) head = won ? `¡Has superado a ${duel.name}!` : `${duel.name} te gana por ${num(duel.score - run.score)}`;
  else if (record || (kind === 'daily' && run.score > prevBest && prevBest)) head = kind === 'daily' && !record ? 'Tu mejor marca de hoy' : '¡Nuevo récord!';
  else if (prevBest && run.score > prevBest * 0.8) head = `A ${num(prevBest - run.score)} puntos de tu récord`;
  $('r-head').textContent = head; $('r-score').textContent = num(run.score);
  $('result').classList.toggle('record', record || won);
  $('r-sub').textContent = `${run.stats.clutches} clutch, combo máximo ${run.stats.maxCombo}`;
  $('r-news').innerHTML = news.map((n) => `<li>${esc(n)}</li>`).join('');
  mine.sent = api.submit({ seed: run.seed, taps: run.taps, score: run.score, ...(kind === 'duel' && { duel: duel.code }) })
    .then((r) => { mine.id = r.id; if (last === mine) $('r-sub').textContent = `Puesto ${num(r.rank)} de ${num(r.total)} ${r.daily ? 'en el reto de hoy' : 'en el mundo'}`; })
    .catch((e) => { if (last === mine) $('r-sub').textContent = e.offline ? 'Sin conexión: tu mejor partida se enviará después' : e.message; });
}

// ---------- repetición y clip ----------
function showResult() {
  setMode('result'); $('sheet').open && $('sheet').close();
  beginReplay(true);
}
function beginReplay(record) {
  const r = new Replay(last.seed, last.taps), from = Math.max(0, last.end - REPLAY_BACK);
  world.load(r.run); r.to(from); for (const e of r.run.log) if (e.k === 'orb') world.takeOrb(e.i); r.run.log.length = 0;
  rep = { r, t: from, from, dead: -1, pop: null, record: false };
  clipFile = record ? null : clipFile;
  if (record && clipSupported()) {
    try {
      audio.unlock(); clip = new ClipRecorder(audio.tapOut?.stream); rep.record = true;
      audio.start({ offset: from, seed: last.seed, gain: 0.8 });
      const c = clip; c.done.then((f) => { if (clip !== c) return; clip = null; clipFile = f; clipUI(f ? 'ready' : 'fail'); });
      clipUI('busy');
    } catch (e) { console.warn(e); clip = null; clipUI('fail'); }
  } else if (record) clipUI('none');
}
function dropClip() { quiet = false; const c = clip; clip = null; c?.cancel(); clipFile = null; }
function clipUI(s) {
  const b = $('clip'); b.classList.toggle('ready', s === 'ready'); b.style.setProperty('--p', 0); b.disabled = s === 'none';
  b.lastElementChild.textContent = { ready: 'Compartir clip', busy: 'Creando clip', fail: 'Crear clip', none: 'Clip no disponible' }[s];
}
function replayFrame(dt, now) {
  const { r } = rep, run = r.run;
  if (rep.dead < 0) {
    rep.t += dt; r.to(rep.t); react(run, rep.t, false, false, rep);
    if (run.over) rep.dead = 0;
  } else rep.dead += dt;
  const crashed = run.over && !run.finished;
  world.frame({ t: crashed ? run.t : rep.dead >= 0 ? DURATION + rep.dead : rep.t, run, dead: crashed ? rep.dead : -1, dt, bass: audio.bass() });
  const len = last.end - rep.from + 900 + CARD, at = rep.t - rep.from + Math.max(0, rep.dead);
  if (rep.record && clip) {
    const card = rep.dead - 900;
    clip.draw($('gl'), { score: run.score, mult: run.mult, progress: run.t / DURATION, pop: rep.pop && { ...rep.pop, age: rep.t + Math.max(0, rep.dead) - rep.pop.at }, end: card > 0 ? card / 1000 : null, name: S.name || 'Piloto', host: location.host });
    $('clip').style.setProperty('--p', Math.min(1, at / len));
  }
  if (rep.dead > 900 + (rep.record ? CARD : 300)) {
    if (rep.record) { clip?.stop(); audio.stop(0.3); }
    beginReplay(false); quiet = true;
  }
}
let quiet = false;                       // las vueltas siguientes de la repetición van en silencio

// ---------- compartir ----------
const copy = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
async function share(data, link) {
  if (navigator.share && (!data.files || navigator.canShare?.(data))) {
    try { await navigator.share(data); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  shareSheet(data.text, link);
}
function shareSheet(text, link) {
  const u = encodeURIComponent(`${text} ${link}`);
  sheet('Lanza el reto', `<p>Quien abra este enlace jugará tu misma pista contra tu fantasma.</p><input id="lnk" readonly value="${esc(link)}" aria-label="Enlace del duelo"><button class="go" id="cp">Copiar enlace</button><a class="quiet" href="https://wa.me/?text=${u}" target="_blank" rel="noopener">Enviar por WhatsApp</a>`);
  $('cp').onclick = async () => { if (await copy(`${text} ${link}`)) toast('Enlace copiado'); else { $('lnk').select(); toast('Mantén pulsado el enlace para copiarlo'); } };
}
async function brag(useLast) {
  audio.unlock(); audio.play('ui');
  if (!S.best) return toast('Juega una partida y tendrás un récord que defender');
  try {
    if (useLast) await last?.sent;
    const own = useLast && last?.id, d = await api.createDuel(own || null), link = `${location.origin}/d/${d.code}`;
    const pts = own ? last.score : S.best;
    await share({ title: 'NEON RUSH', text: `Hice ${num(pts)} puntos en NEON RUSH. ¿Puedes superar mi récord?`, url: link }, link);
  } catch (e) { toast(e.message); }
}
async function clipAction() {
  if (clip) return toast('El clip estará listo en unos segundos');
  if (!clipFile) { audio.stop(); return beginReplay(true); }
  const f = clipFile, text = `${num(last.score)} puntos en NEON RUSH. ¿Puedes superar mi récord? ${location.origin}`;
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000); toast('Clip guardado. Ya puedes subirlo a TikTok o Instagram');
}

// ---------- menú ----------
function menu() {
  dropClip(); audio.stop(); cur = null; rep = null; rollDay();
  if (audio.ctx) audio.start({ loop: true, seed: 2, gain: 0.55 });
  newDemo(); paintMenu(); setMode('menu');
}
function newDemo() { const seed = freshSeed(); demo = { r: new Replay(seed, botTaps(seed, 170)), t: 600 }; world.setSkin(world.ship, skinOf(S.skin)); world.load(demo.r.run); }
function paintMenu() {
  $('play').textContent = duel && !duel.mine ? 'Aceptar duelo' : 'Jugar';
  $('tag').textContent = duel && !duel.mine ? `${duel.name} te reta: supera ${num(duel.score)} puntos en su pista` : S.best ? `Tu récord: ${num(S.best)}` : '20 segundos. Un toque. Dos ciudades.';
  $('brag').hidden = !S.best || (duel && !duel.mine);
  $('mute').innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/>${S.mute ? '<path d="M17 9l5 6M22 9l-5 6"/>' : '<path d="M17 8.5a5 5 0 010 7M19.5 6a9 9 0 010 12"/>'}</svg>`;
  $('mute').setAttribute('aria-label', S.mute ? 'Activar sonido' : 'Silenciar');
}

// ---------- paneles ----------
function sheet(title, html) { $('sh-t').textContent = title; $('sh-b').innerHTML = html; if (!$('sheet').open) $('sheet').showModal(); $('sheet').scrollTop = 0; }
const row = (r) => `<li class="${r.me ? 'me' : ''}"><span>${num(r.rank)}</span><span>${esc(r.name)}</span><b>${num(r.score)}</b></li>`;
let boardReq = 0;
async function loadBoard(scope, box) {
  const id = ++boardReq; box.innerHTML = '<p>Cargando…</p>';
  try {
    const b = await api.board(scope); if (id !== boardReq || !box.isConnected) return;
    box.innerHTML = b.rows.length ? `<ol class="rows">${b.rows.map(row).join('')}${b.me && !b.rows.some((r) => r.me) ? row({ ...b.me, me: true }) : ''}</ol>` : '<p>Nadie ha puntuado todavía. El primer puesto está libre.</p>';
  } catch (e) { if (id === boardReq) box.innerHTML = `<p>${esc(e.message)}</p>`; }
}
function shipSvg(s) {
  const f = SHIPS[s.hull](), pts = [];
  for (let i = 0; i < f.length; i += 3) pts.push(`<path d="M${f.slice(i, i + 3).map(([x, y, z]) => `${(x * 20).toFixed(1)} ${(z * 17 - y * 9).toFixed(1)}`).join('L')}Z"/>`);
  return `<svg viewBox="-45 -35 90 58" fill="${s.c2}" fill-opacity=".3" stroke="${s.c}" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">${pts.join('')}</svg>`;
}
const SHEETS = {
  board(scope = 'all') {
    sheet('Ranking mundial', `<div class="tabs">${[['all', 'Siempre'], ['week', 'Semana'], ['daily', 'Hoy']].map(([k, n]) => `<button data-k="${k}" aria-pressed="${k === scope}">${n}</button>`).join('')}</div><div id="bd"></div>`);
    for (const b of $('sh-b').querySelectorAll('[data-k]')) b.onclick = () => SHEETS.board(b.dataset.k);
    loadBoard(scope, $('bd'));
  },
  daily() {
    const day = rollDay(), n = S.streak.n && Date.parse(day) - Date.parse(S.streak.day) <= 864e5 ? S.streak.n : 0;
    sheet('Reto diario', `<p>La misma pista para todo el mundo. Cambia a medianoche UTC.</p>
      <button class="go" id="dg">Jugar el reto</button>
      <p>${S.daily.best ? `Tu marca de hoy: <b>${num(S.daily.best)}</b>. ` : ''}Racha: ${n} ${n === 1 ? 'día' : 'días'}</p>
      <ul class="mis">${missionsFor(day).map((m, i) => `<li class="${S.mis.p[i] >= m.n ? 'ok' : ''}"><div><span>${m.text}</span><span>${S.mis.p[i] >= m.n ? '+25 orbes' : `${num(S.mis.p[i])}/${num(m.n)}`}</span></div><i style="--p:${S.mis.p[i] / m.n * 100}%"></i></li>`).join('')}</ul>
      <h2>Clasificación de hoy</h2><div id="bd"></div>`);
    $('dg').onclick = () => start('daily'); loadBoard('daily', $('bd'));
  },
  skins() {
    sheet('Naves', `<p>Tienes <b>${num(S.shards)}</b> orbes. Recógelos en la pista o gánalos con las misiones.</p><div class="ships">${SKINS.map((s) => {
      const own = S.owned.includes(s.id);
      return `<button data-id="${s.id}" class="${own ? '' : 'lock'}" aria-pressed="${S.skin === s.id}">${shipSvg(s)}<b>${s.name}</b><small>${S.skin === s.id ? 'En uso' : own ? 'Usar' : s.cost ? `${s.cost} orbes` : s.how}</small></button>`; }).join('')}</div>`);
    for (const b of $('sh-b').querySelectorAll('[data-id]')) b.onclick = () => {
      const s = skinOf(b.dataset.id);
      if (!S.owned.includes(s.id)) {
        if (!s.cost) return toast(s.how);
        if (S.shards < s.cost) return toast(`Te faltan ${num(s.cost - S.shards)} orbes`);
        S.shards -= s.cost; S.owned.push(s.id); toast(`${s.name} es tuya`);
      }
      S.skin = s.id; save(); world.setSkin(world.ship, s); audio.play('orb'); if (S.token) api.update({ skin: s.id }).catch(() => {});
      const y = $('sheet').scrollTop; SHEETS.skins(); $('sheet').scrollTop = y;
    };
  },
  async duels() {
    sheet('Duelos', '<p>Comparte tu mejor partida. Tu rival correrá la misma pista contra tu fantasma.</p><button class="alt" id="nd">¿Puedes superar mi récord?</button><div id="dl"><p>Cargando…</p></div>');
    $('nd').onclick = () => brag(false); const box = $('dl');
    try {
      const { duels } = await api.duels(); if (!box.isConnected) return;
      box.innerHTML = duels.map((d) => `<div class="duel"><h3><span>${d.mine ? 'Tu reto' : 'Reto de ' + esc(d.name)}: ${num(d.score)}</span><button data-c="${d.code}">${d.mine ? 'Copiar enlace' : 'Revancha'}</button></h3>${d.attempts.length ? `<ol class="rows">${d.attempts.map((a, i) => row({ ...a, rank: i + 1 })).join('')}</ol>` : '<p>Nadie lo ha intentado aún.</p>'}</div>`).join('') || '<p>Todavía no tienes duelos.</p>';
      duels.forEach((d, i) => { box.querySelectorAll('[data-c]')[i].onclick = async () => {
        if (d.mine) return toast(await copy(`${location.origin}/d/${d.code}`) ? 'Enlace copiado' : `${location.origin}/d/${d.code}`);
        try { duel = await api.duel(d.code); start('duel'); } catch (e) { toast(e.message); }
      }; });
    } catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; }
  },
  me() {
    sheet('Tu perfil', `<form id="nf"><label for="nm">Nombre en el ranking<input id="nm" maxlength="14" autocomplete="nickname" value="${esc(S.name)}" placeholder="Piloto"></label></form><button class="go" id="ns">Guardar nombre</button>
      <p>${num(S.plays)} partidas, récord de ${num(S.best)} puntos.</p>
      <p>No pedimos registro. Guardamos en el servidor solo tu nombre, tu nave y tus partidas, y en este dispositivo tu progreso.</p><button class="quiet" id="del">Borrar mis datos</button>`);
    const go = async (e) => { e?.preventDefault(); try { await api.update({ name: $('nm').value }); toast('Nombre guardado'); $('sheet').close(); } catch (err) { toast(err.message); } };
    $('nf').onsubmit = go; $('ns').onclick = go;
    $('del').onclick = () => {
      if ($('del').dataset.sure) return api.forget().then(() => { wipe(); location.href = '/'; }).catch((e) => toast(e.message));
      $('del').dataset.sure = 1; $('del').textContent = 'Pulsa otra vez para borrar récords, naves y duelos para siempre';
    };
  },
};

// ---------- entrada ----------
function hit(ts) {
  if (mode === 'play') {
    const n = performance.now(), at = ts > 0 && ts <= n && n - ts < 200 ? ts : n;
    if (cur.run.tap(at - startAt)) { react(cur.run, cur.run.t, cur.ghost, true, cur); $('hint').classList.remove('on'); }
  } else if (mode === 'post' && performance.now() - postAt > 380) start();
}
addEventListener('pointerdown', (e) => { if ((mode === 'play' || mode === 'post') && e.button === 0) { e.preventDefault(); hit(e.timeStamp); } }, { passive: false });
addEventListener('keydown', (e) => {
  if (e.repeat || $('sheet').open || !['Space', 'Enter', 'ArrowUp', 'ArrowDown'].includes(e.code)) return;
  if (mode === 'play' || mode === 'post') { e.preventDefault(); hit(e.timeStamp); }
  else if (document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); if (mode === 'result') start(); else if (mode === 'menu') $('play').click(); }
});
addEventListener('contextmenu', (e) => mode === 'play' && e.preventDefault());
$('play').onclick = () => start(duel && !duel.mine ? 'duel' : 'free');
$('again').onclick = () => start();
$('home').onclick = () => { if (location.pathname !== '/') history.replaceState(null, '', '/'); duel = null; menu(); };
$('brag').onclick = () => brag(false); $('r-brag').onclick = () => brag(true); $('clip').onclick = clipAction;
$('me').onclick = () => { audio.unlock(); SHEETS.me(); };
$('mute').onclick = () => { S.mute = !S.mute; save(); audio.unlock(); audio.setMuted(S.mute); if (!audio.s) audio.start({ loop: true, seed: 2, gain: 0.55 }); paintMenu(); };
for (const b of document.querySelectorAll('[data-sheet]')) b.onclick = () => { audio.unlock(); audio.play('ui'); SHEETS[b.dataset.sheet](); };
$('sh-x').onclick = () => $('sheet').close();
$('sheet').onclick = (e) => { if (e.target === $('sheet')) $('sheet').close(); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mode === 'play') menu(); else if (clip) { dropClip(); clipUI('fail'); if (rep) rep.record = false; } audio.stop(); audio.ctx?.suspend(); }
  else audio.ctx?.resume().then(() => { if (mode === 'menu' && !audio.s) audio.start({ loop: true, seed: 2, gain: 0.55 }); }).catch(() => {});
});
let rz; addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => world?.resize()); });

// ---------- bucle ----------
let acc = 0, cnt = 0, before = 0, locked = false;
function tune(dt) {                      // baja la calidad solo si eso acelera de verdad
  if (locked) return;
  if (document.hidden || dt > 400) { acc = cnt = 0; return; }
  acc += dt; if (++cnt < 50) return;
  const avg = acc / cnt; acc = cnt = 0;
  if (before && avg > before * 0.88) {   // el límite no es la GPU (ahorro de batería, pantalla a 30 Hz): se deshace
    world.setLevel(world.level - 1); locked = true;
  } else if (avg > 23 && world.level < 4) { before = avg; world.setLevel(world.level + 1); return; }
  before = 0; S.level = world.level; save();
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.max(0, now - prev); prev = now; tune(dt);
  if (mode === 'play') {
    const t = now - startAt, { run } = cur;
    run.advance(t); react(run, run.t, cur.ghost, true, cur);
    if (cur.ghost) { cur.ghost.to(t); cur.ghost.run.log.length = 0; }
    hud(run); if (run.over) finishRun();
    world.frame({ t: Math.max(0, run.alive ? Math.min(t, DURATION) : run.t), run, ghost: cur.ghost?.run, dead: run.alive ? -1 : 0, dt, bass: audio.bass() });
  } else if (mode === 'post') {
    const p = now - postAt, { run } = cur;
    world.frame({ t: run.finished ? DURATION + Math.max(0, p) : run.t, run, dead: run.finished ? -1 : Math.max(0, p), dt, bass: audio.bass() });
    if (p > POST) showResult();
  } else if (mode === 'result') { const m = quiet && !rep.record, f = audio.fx; if (f) f.gain.value = m ? 0 : 0.55; replayFrame(Math.min(dt, 100), now); }
  else if (mode === 'menu') {
    demo.t += Math.min(dt, 100); const run = demo.r.to(demo.t);
    for (const e of run.log) if (e.k === 'orb') world.takeOrb(e.i); run.log.length = 0;
    world.frame({ t: demo.t, run, dt, bass: audio.bass() });
    if (demo.t > DURATION + 300) newDemo();
  }
  if (mode === 'play' && audio.fx) audio.fx.gain.value = 0.55;
}

// ---------- arranque ----------
async function boot() {
  try { world = new World($('gl'), { reduced, level: S.level ?? (navigator.maxTouchPoints > 1 ? 1 : 0) }); }
  catch (e) { console.error(e); $('boot-t').textContent = 'Este navegador no puede mostrar gráficos 3D. Activa WebGL o abre el juego en Chrome o Safari.'; return; }
  $('gl').addEventListener('webglcontextlost', (e) => { e.preventDefault(); location.reload(); });
  world.setSkin(world.ghost, SKINS[0]);
  const code = location.pathname.match(/^\/d\/([A-Za-z0-9]{7})$/)?.[1];
  if (code) try { duel = await api.duel(code); } catch (e) { toast(e.message); }
  document.fonts?.load('800 40px Saira'); document.fonts?.load('40px "Tilt Neon"');
  newDemo(); world.ghost.group.visible = world.ghost.trail.visible = true; world.gl.compile(world.scene, world.cam);
  prev = performance.now(); requestAnimationFrame(frame); menu();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
