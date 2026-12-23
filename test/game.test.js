import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, botTaps, buildTrack, Run, DURATION, dailySeed, utcDay, validTaps } from '../public/js/sim.js';
import { createApp, cleanName } from '../server.js';

test('toda pista es superable y dura 20 s', () => {
  for (let s = 0; s < 3000; s++) for (const lead of [80, 150]) {
    const r = simulate(s, botTaps(s, lead));
    assert.ok(r.finished, `pista ${s} con margen ${lead}`);
    assert.equal(r.t, DURATION);
  }
});
test('la dificultad aumenta', () => {
  const g = buildTrack(7).gates, n = (a, b) => g.filter((x) => x.t >= a && x.t < b).length;
  assert.ok(n(0, 6667) < n(6667, 13333) && n(6667, 13333) < n(13333, 20000));
});
test('sin tocar se choca', () => assert.equal(simulate(1, []).alive, false));
test('jugar por fotogramas irregulares da la misma puntuación que la simulación', () => {
  for (let s = 1; s < 200; s++) {
    const run = new Run(s), taps = botTaps(s, 60 + s); let t = 0, i = 0, x = s;
    while (!run.over) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      t += 5 + x % 60 + 0.37;
      run.advance(t);
      while (i < taps.length && taps[i] <= t) run.tap(taps[i++] + 0.4);
    }
    const again = simulate(s, run.taps);
    assert.equal(again.score, run.score); assert.deepEqual(again.stats, run.stats); assert.ok(validTaps(run.taps));
  }
});
test('apurar puntúa más', () => assert.ok(simulate(5, botTaps(5, 80)).score > simulate(5, botTaps(5, 170)).score));

test('API: ranking validado, reto diario, duelos y borrado', async (t) => {
  const srv = createApp(); await new Promise((r) => srv.listen(0, r));
  t.after(() => { srv.close(); srv.closeAllConnections(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, tok, body) => {
    const r = await fetch(base + path, { method, headers: { ...(tok && { authorization: 'Bearer ' + tok }) }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const ana = await call('POST', '/api/player', null, { name: 'Ana' }), leo = await call('POST', '/api/player', null, { name: '<b>Leo' });
  assert.equal(leo.name, 'bLeo');
  const seed = dailySeed(utcDay(Date.now())), taps = botTaps(seed, 100);
  const r1 = await call('POST', '/api/run', ana.token, { seed, taps, score: 99999999 });
  assert.equal(r1.score, simulate(seed, taps).score); assert.equal(r1.rank, 1); assert.equal(r1.daily, true);
  assert.equal((await call('POST', '/api/run', leo.token, { seed, taps })).status, 409);
  assert.equal((await call('POST', '/api/run', leo.token, { seed, taps: [5, 3] })).status, 400);
  assert.equal((await call('POST', '/api/run', null, { seed, taps })).status, 401);
  assert.equal((await call('PATCH', '/api/player', leo.token, { name: 'Leo' })).name, 'Leo');
  assert.equal((await call('PATCH', '/api/player', leo.token, { skin: 'manta' })).skin, 'manta');
  const { code } = await call('POST', '/api/duel', ana.token, { run: r1.id });
  assert.equal((await call('POST', '/api/duel', leo.token, { run: r1.id })).status, 404);
  const d = await call('GET', '/api/duel/' + code); assert.deepEqual(d.taps, taps); assert.equal(d.name, 'Ana');
  await call('POST', '/api/run', leo.token, { seed, taps: botTaps(seed, 85), duel: code });
  const mine = await call('GET', '/api/duels', ana.token); assert.equal(mine.duels[0].attempts[0].name, 'Leo');
  for (const s of ['all', 'week', 'daily']) assert.equal((await call('GET', '/api/leaderboard?scope=' + s, ana.token)).me.rank, 2);
  const html = await (await fetch(base + '/d/' + code)).text(); assert.match(html, /Ana hizo/);
  assert.equal((await fetch(base + '/../server.js')).status, 404);
  assert.equal((await call('DELETE', '/api/player', ana.token)).ok, true);
  assert.equal((await call('GET', '/api/leaderboard')).total, 1);
});
test('nombres', () => { assert.equal(cleanName('a'), null); assert.equal(cleanName('  Zoé  9 '), 'Zoé 9'); });
