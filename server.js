// NEON RUSH: servidor sin dependencias (Node >= 24): estáticos, ranking validado y duelos.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { randomBytes, createHash, randomInt } from 'node:crypto';
import { simulate, validTaps, dailySeed, utcDay } from './public/js/sim.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const sha = (s) => createHash('sha256').update(s).digest('hex');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BANNED = /puta|puto|mierda|nazi|hitler|fuck|nigg|cunt|faggot|maric[oó]n|rape|porn/i;

export function cleanName(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14).trim();
  return s.length >= 2 && !BANNED.test(s) ? s : null;
}
function weekOf(ms) {                    // lunes UTC de la semana
  const d = new Date(ms);
  return utcDay(ms - ((d.getUTCDay() + 6) % 7) * 864e5);
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export function createApp({ dbPath = ':memory:', now = Date.now, publicUrl = process.env.PUBLIC_URL, trustProxy = process.env.TRUST_PROXY === '1' } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, name TEXT NOT NULL, skin TEXT NOT NULL DEFAULT 'vector', at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, seed INTEGER NOT NULL, taps TEXT NOT NULL, sig TEXT NOT NULL, score INTEGER NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS runs_sig ON runs(sig);
    CREATE INDEX IF NOT EXISTS runs_player ON runs(player);
    CREATE TABLE IF NOT EXISTS best(player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, scope TEXT NOT NULL, score INTEGER NOT NULL, run INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(player, scope));
    CREATE INDEX IF NOT EXISTS best_scope ON best(scope, score DESC, at);
    CREATE TABLE IF NOT EXISTS duels(code TEXT PRIMARY KEY, run INTEGER NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE, player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(duel TEXT NOT NULL REFERENCES duels(code) ON DELETE CASCADE, player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, score INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(duel, player));`);
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };

  // Estáticos en memoria, comprimidos una sola vez.
  const files = new Map();
  for (const rel of readdirSync(join(ROOT, 'public'), { recursive: true, withFileTypes: true })) {
    if (!rel.isFile()) continue;
    const abs = join(rel.parentPath, rel.name), type = MIME[extname(rel.name)];
    if (!type) continue;
    const body = readFileSync(abs), url = '/' + abs.slice(join(ROOT, 'public').length + 1).replaceAll('\\', '/');
    files.set(url, { type, body, gz: /text|manifest|svg/.test(type) ? gzipSync(body) : null, etag: `"${sha(body).slice(0, 20)}"` });
  }
  const index = files.get('/index.html').body.toString();

  const hits = new Map();
  const limit = (key, max, win = 60000) => {
    const t = now(), h = hits.get(key);
    if (!h || h.reset < t) return void hits.set(key, { n: 1, reset: t + win });
    if (++h.n > max) throw new HttpError(429, 'Demasiadas peticiones. Espera un minuto.');
  };
  const cleanup = () => {
    for (const [k, h] of hits) if (h.reset < now()) hits.delete(k);
    q(`DELETE FROM best WHERE scope LIKE 'd:%' AND at < ?`).run(now() - 30 * 864e5);
    q(`DELETE FROM runs WHERE at < ? AND id NOT IN (SELECT run FROM best) AND id NOT IN (SELECT run FROM duels)`).run(now() - 7 * 864e5);
  };
  const timer = setInterval(cleanup, 36e5); timer.unref();

  const auth = (req, need = true) => {
    const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
    const p = tok ? q('SELECT * FROM players WHERE token=?').get(sha(tok)) : null;
    if (!p && need) throw new HttpError(401, 'Jugador desconocido.');
    return p;
  };
  const rankOf = (scope, score, at) => q('SELECT COUNT(*) n FROM best WHERE scope=? AND (score>? OR (score=? AND at<?))').get(scope, score, score, at).n + 1;
  const getDuel = (code) => {
    const d = q(`SELECT d.code, d.player, r.seed, r.taps, r.score, p.name, p.skin FROM duels d JOIN runs r ON r.id=d.run JOIN players p ON p.id=d.player WHERE d.code=?`).get(String(code).toUpperCase());
    if (!d) throw new HttpError(404, 'Este duelo no existe.');
    return d;
  };
  const scopeOf = (s) => s === 'daily' ? 'd:' + utcDay(now()) : s === 'week' ? 'w:' + weekOf(now()) : 'all';

  const routes = {
    'POST /api/player': (req, b, ip) => {
      limit('new:' + ip, 10, 36e5);
      const token = randomBytes(24).toString('base64url');
      const name = cleanName(b.name) || 'Piloto ' + randomInt(1000, 9999);
      q('INSERT INTO players(token,name,at) VALUES(?,?,?)').run(sha(token), name, now());
      return { token, name };
    },
    'PATCH /api/player': (req, b) => {
      const p = auth(req);
      const name = b.name === undefined ? p.name : cleanName(b.name);
      if (!name) throw new HttpError(400, 'Usa entre 2 y 14 letras o números.');
      const skin = typeof b.skin === 'string' && /^[a-z]{2,12}$/.test(b.skin) ? b.skin : p.skin;
      q('UPDATE players SET name=?, skin=? WHERE id=?').run(name, skin, p.id);
      return { name, skin };
    },
    'DELETE /api/player': (req) => { q('DELETE FROM players WHERE id=?').run(auth(req).id); return { ok: true }; },

    'POST /api/run': (req, b) => {
      const p = auth(req);
      limit('run:' + p.id, 60);
      if (!Number.isInteger(b.seed) || b.seed < 0 || b.seed > 0xffffffff || !validTaps(b.taps)) throw new HttpError(400, 'Partida no válida.');
      const sim = simulate(b.seed, b.taps), t = now();
      if (sim.taps.length !== b.taps.length) throw new HttpError(400, 'Partida no válida.');
      const taps = JSON.stringify(b.taps), sig = sha(b.seed + taps), score = sim.score;
      let run = q('SELECT id, player FROM runs WHERE sig=? ORDER BY id LIMIT 1').get(sig);
      if (run && run.player !== p.id && b.taps.length >= 8) throw new HttpError(409, 'Esta partida ya la jugó otra persona.');
      let duel = null;
      if (b.duel) {
        duel = getDuel(b.duel);
        if (duel.seed !== b.seed) throw new HttpError(400, 'La pista no es la del duelo.');
      }
      const scopes = ['all', 'w:' + weekOf(t)];
      const today = utcDay(t), prev = utcDay(t - 6e5);          // 10 min de margen al cambiar de día
      const day = b.seed === dailySeed(today) ? today : b.seed === dailySeed(prev) ? prev : null;
      if (day) scopes.push('d:' + day);
      db.exec('BEGIN');
      try {
        const id = run?.player === p.id ? run.id : Number(q('INSERT INTO runs(player,seed,taps,sig,score,at) VALUES(?,?,?,?,?,?)').run(p.id, b.seed, taps, sig, score, t).lastInsertRowid);
        for (const s of scopes) q(`INSERT INTO best(player,scope,score,run,at) VALUES(?,?,?,?,?) ON CONFLICT(player,scope) DO UPDATE SET score=excluded.score, run=excluded.run, at=excluded.at WHERE excluded.score > best.score`).run(p.id, s, score, id, t);
        if (duel && duel.player !== p.id) q(`INSERT INTO attempts(duel,player,score,at) VALUES(?,?,?,?) ON CONFLICT(duel,player) DO UPDATE SET score=excluded.score, at=excluded.at WHERE excluded.score > attempts.score`).run(duel.code, p.id, score, t);
        db.exec('COMMIT');
        const scope = day ? 'd:' + day : 'all', mine = q('SELECT score, at FROM best WHERE player=? AND scope=?').get(p.id, scope);
        return { id, score, best: mine.score, rank: rankOf(scope, mine.score, mine.at), total: q('SELECT COUNT(*) n FROM best WHERE scope=?').get(scope).n, daily: !!day };
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },

    'GET /api/leaderboard': (req, b, ip, url) => {
      const me = auth(req, false), scope = scopeOf(url.searchParams.get('scope'));
      const rows = q('SELECT b.player, b.score, p.name, p.skin FROM best b JOIN players p ON p.id=b.player WHERE b.scope=? ORDER BY b.score DESC, b.at LIMIT 50').all(scope)
        .map((r, i) => ({ rank: i + 1, name: r.name, skin: r.skin, score: r.score, me: r.player === me?.id }));
      const m = me && q('SELECT score, at FROM best WHERE player=? AND scope=?').get(me.id, scope);
      return { rows, total: q('SELECT COUNT(*) n FROM best WHERE scope=?').get(scope).n, me: m ? { rank: rankOf(scope, m.score, m.at), score: m.score, name: me.name } : null };
    },

    'POST /api/duel': (req, b) => {
      const p = auth(req);
      limit('duel:' + p.id, 20);
      const run = b.run ? q('SELECT id FROM runs WHERE id=? AND player=?').get(Number(b.run), p.id)
        : q(`SELECT run id FROM best WHERE player=? AND scope='all'`).get(p.id);
      if (!run) throw new HttpError(404, 'Juega una partida antes de retar a alguien.');
      let d = q('SELECT code FROM duels WHERE run=?').get(run.id);
      if (!d) {
        const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
        d = { code: Array.from({ length: 7 }, () => abc[randomInt(abc.length)]).join('') };
        q('INSERT INTO duels(code,run,player,at) VALUES(?,?,?,?)').run(d.code, run.id, p.id, now());
      }
      return { code: d.code };
    },
    'GET /api/duels': (req) => {
      const p = auth(req);
      const rows = q(`SELECT d.code, r.score, p.name, d.player=? mine FROM duels d JOIN runs r ON r.id=d.run JOIN players p ON p.id=d.player
        WHERE d.player=? OR d.code IN (SELECT duel FROM attempts WHERE player=?) ORDER BY d.at DESC LIMIT 20`).all(p.id, p.id, p.id);
      return { duels: rows.map((d) => ({ ...d, mine: !!d.mine, attempts: attemptsOf(d.code, p.id) })) };
    },
  };
  const attemptsOf = (code, me) => q('SELECT a.player, a.score, p.name FROM attempts a JOIN players p ON p.id=a.player WHERE a.duel=? ORDER BY a.score DESC, a.at LIMIT 10').all(code)
    .map((a) => ({ name: a.name, score: a.score, me: a.player === me }));

  const readBody = (req) => new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on('data', (c) => { n += c.length; if (n > 8192) { no(new HttpError(413, 'Petición demasiado grande.')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { const v = n ? JSON.parse(Buffer.concat(parts)) : {}; v && typeof v === 'object' ? ok(v) : no(new HttpError(400, 'JSON no válido.')); } catch { no(new HttpError(400, 'JSON no válido.')); } });
    req.on('error', no);
  });

  const server = http.createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
        'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'", ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      const url = new URL(req.url, 'http://x');
      const ip = (trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
      if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');
      if (url.pathname.startsWith('/api/')) {
        limit('ip:' + ip, 300);
        const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readBody(req);
        const m = url.pathname.match(/^\/api\/duel\/([A-Za-z0-9]{7})$/);
        let out;
        if (m && req.method === 'GET') {
          const { player, taps, ...d } = getDuel(m[1]), me = auth(req, false);
          out = { ...d, taps: JSON.parse(taps), mine: player === me?.id, attempts: attemptsOf(d.code, me?.id) };
        } else {
          const h = routes[`${req.method} ${url.pathname}`];
          if (!h) throw new HttpError(404, 'No encontrado.');
          out = h(req, body, ip, url);
        }
        return send(200, 'application/json', JSON.stringify(out), { 'cache-control': 'no-store' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', '');
      const dm = url.pathname.match(/^\/d\/([A-Za-z0-9]{7})$/);
      if (url.pathname === '/' || url.pathname === '/index.html' || dm) {
        let title = 'NEON RUSH: 20 segundos, un solo toque', desc = 'Esquiva a velocidad extrema entre dos ciudades de neón. Gratis y sin registro.';
        if (dm) try {
          const d = getDuel(dm[1]);
          title = `${d.name} hizo ${d.score.toLocaleString('es-ES')} puntos. ¿Puedes superar su récord?`; desc = 'Misma pista, 20 segundos, un solo toque. Acepta el duelo en NEON RUSH.';
        } catch {}
        const base = publicUrl?.replace(/\/$/, '') || `${trustProxy && req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
        const og = `<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website"><meta property="og:image" content="${esc(base)}/og.png"><meta property="og:url" content="${esc(base + url.pathname)}"><meta name="twitter:card" content="summary_large_image"><meta name="description" content="${esc(desc)}">`;
        return send(200, MIME['.html'], index.replace('<!--OG-->', () => og), { 'cache-control': 'no-cache' });
      }
      const f = files.get(url.pathname);
      if (!f) return send(404, 'text/plain; charset=utf-8', 'No encontrado');
      const h = { etag: f.etag, vary: 'accept-encoding', 'cache-control': /^\/(vendor|fonts)\//.test(url.pathname) ? 'public, max-age=604800' : 'no-cache' };
      if (req.headers['if-none-match'] === f.etag) return send(304, f.type, undefined, h);
      if (f.gz && /gzip/.test(req.headers['accept-encoding'] || '')) return send(200, f.type, f.gz, { ...h, 'content-encoding': 'gzip' });
      return send(200, f.type, f.body, h);
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(e.status || 500, 'application/json', JSON.stringify({ error: e.status ? e.message : 'Error del servidor.' }));
    }
  });
  server.on('close', () => { clearInterval(timer); db.close(); });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.DATA_DIR || join(ROOT, 'data');
  mkdirSync(dir, { recursive: true });
  const port = Number(process.env.PORT) || 8080;
  const server = createApp({ dbPath: join(dir, 'neon-rush.db') }).listen(port, () => console.log(`NEON RUSH en http://localhost:${port}`));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
}
