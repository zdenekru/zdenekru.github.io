// Headless logic tests. Open tests/index.html via a local web server, or run
// tools/game-test.sh to execute them in headless Chromium.

import { Game, ballisticStep } from '../js/game.js';
import { Terrain } from '../js/terrain.js';
import { makeRng, seedFromString } from '../js/rng.js';
import { DT, W, H, WEAPONS, UNIT_TYPES } from '../js/config.js';

const lines = [];
let failures = 0;
let checks = 0;

function assert(cond, msg) {
  checks++;
  if (!cond) throw new Error(msg);
}

function test(name, fn) {
  const t0 = performance.now();
  try {
    const info = fn();
    lines.push(`ok    ${name} (${(performance.now() - t0).toFixed(0)} ms)${info ? ' - ' + info : ''}`);
  } catch (e) {
    failures++;
    lines.push(`FAIL  ${name}: ${e.message}\n${String(e.stack || '').split('\n').slice(1, 4).join('\n')}`);
  }
}

const COLORS = ['#e8483f', '#3f7fe8', '#45c24a', '#f0d030'];
function player(i, control = 'ai', level = 'normal', units = 2, mobile = 1) {
  return { name: `P${i + 1}`, color: COLORS[i], control, level, units, mobile };
}
function settings(over = {}) {
  return {
    players: [player(0), player(1)],
    rounds: 1, wind: 'normal', walls: 'open', terrain: 'hills', theme: 'meadow',
    ammo: 'normal', turnTime: 0, seed: 1, ...over,
  };
}

function invariants(g) {
  for (const u of g.units) {
    assert(Number.isFinite(u.x) && Number.isFinite(u.y), `unit ${u.id} position not finite`);
    assert(u.hp <= u.maxHp + 1e-9, `unit ${u.id} hp above max`);
    assert(!u.alive || u.hp > 0, `unit ${u.id} alive with hp ${u.hp}`);
    assert(u.y <= H, `unit ${u.id} below the world`);
  }
  for (const p of g.projectiles) assert(Number.isFinite(p.x) && Number.isFinite(p.y), 'projectile position not finite');
  assert(['aim', 'resolve', 'roundOver', 'gameOver'].includes(g.phase), `bad phase ${g.phase}`);
}

function runToEnd(g, maxTicks) {
  g.headless = true;
  let t = 0;
  while (g.phase !== 'gameOver' && t < maxTicks) {
    g.update(DT);
    g.drainEvents();
    if (g.phase === 'roundOver') g.continueRound();
    t++;
    if (t % 30 === 0) invariants(g);
  }
  return t;
}

function stepUntil(g, cond, maxTicks = 60 * 40) {
  let t = 0;
  while (!cond() && t < maxTicks) { g.update(DT); t++; }
  return t;
}

// Columns must not contain floating dirt once settled.
function assertSettled(t) {
  for (let x = 0; x < t.w; x++) {
    let seen = false;
    for (let y = 0; y < t.h; y++) {
      const s = t.mask[y * t.w + x];
      if (s) seen = true;
      else assert(!seen, `floating dirt in column ${x} at y=${y}`);
    }
  }
}

// ---------------------------------------------------------------- tests

test('rng is deterministic', () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 100; i++) assert(a() === b(), 'sequences differ');
  assert(seedFromString('abc') === seedFromString('abc'), 'string seed unstable');
  assert(seedFromString('123') === 123, 'numeric seed not used as-is');
});

test('terrain generation stays in bounds for every style', () => {
  for (const style of ['hills', 'mountains', 'plains', 'canyon']) {
    for (let s = 1; s <= 5; s++) {
      const t = new Terrain(W, H);
      t.generate(makeRng(s), style);
      for (let x = 0; x < W; x++) {
        const y = t.surfaceY(x);
        assert(y >= 40 && y <= H - 28, `${style} seed ${s}: surface ${y} at x=${x}`);
      }
      assertSettled(t);
    }
  }
});

test('carved overhangs collapse and settle', () => {
  const t = new Terrain(W, H);
  t.generate(makeRng(7), 'hills');
  for (let i = 0; i < 12; i++) t.carveCircle(40 + i * 45, t.surfaceY(40 + i * 45) + 25, 14);
  t.addCircle(320, 60, 20);
  let n = 0;
  while (t.dirtyCount && n < 2000) { t.settle(3); n++; }
  assert(t.dirtyCount === 0, 'did not settle');
  assertSettled(t);
  return `${n} steps`;
});

test('AI trace predicts the real shot exactly', () => {
  let n = 0;
  for (const seed of [3, 4, 5]) {
    for (const [angle, power] of [[45, 60], [70, 80], [120, 50], [160, 90], [90, 30]]) {
      const g = new Game(settings({ seed, players: [player(0, 'human'), player(1, 'human')] }), { headless: true });
      const u = g.activeUnit;
      u.angle = angle;
      u.power = power;
      const predicted = g.traceShot(u, angle, power);
      g.fire();
      let hit = null;
      stepUntil(g, () => {
        for (const e of g.drainEvents()) if (e.type === 'explosion' && !hit) hit = e;
        return hit || g.phase === 'aim';
      }, 60 * 20);
      if (!predicted || predicted.type === 'out') { assert(!hit, `seed ${seed} a=${angle}: predicted miss but exploded`); continue; }
      assert(hit, `seed ${seed} a=${angle} p=${power}: predicted impact but none happened`);
      assert(Math.hypot(hit.x - predicted.x, hit.y - predicted.y) < 0.01, `seed ${seed} a=${angle} p=${power}: trace (${predicted.x.toFixed(1)},${predicted.y.toFixed(1)}) vs real (${hit.x.toFixed(1)},${hit.y.toFixed(1)})`);
      n++;
    }
  }
  return `${n} shots matched`;
});

test('every weapon fires and the turn resolves', () => {
  const report = [];
  for (const w of WEAPONS) {
    for (const walls of ['open', 'bounce', 'wrap']) {
      const g = new Game(settings({ seed: 11, walls, players: [player(0, 'human', 'normal', 3, 2), player(1, 'human', 'normal', 3, 1)] }), { headless: true });
      g.debugRefill();
      const p0 = g.currentPlayer;
      assert(g.selectWeapon(w.id), `cannot select ${w.id}`);
      g.activeUnit.angle = 60;
      g.activeUnit.power = 55;
      assert(g.fire(), `fire failed for ${w.id}`);
      const ticks = stepUntil(g, () => g.phase !== 'resolve', 60 * 30);
      assert(g.phase !== 'resolve', `${w.id} (${walls}) never resolved`);
      invariants(g);
      if (w.stock !== Infinity) assert(p0.inv[w.id] === 8, `${w.id} stock not decremented`);
      if (walls === 'open') report.push(`${w.id}:${(ticks / 60).toFixed(1)}s`);
    }
  }
  return report.join(' ');
});

test('mud ball adds dirt, magma burns', () => {
  const g = new Game(settings({ seed: 5, wind: 'none', players: [player(0, 'human', 'normal', 1, 1), player(1, 'human', 'normal', 1, 0)] }), { headless: true });
  const before = g.terrain.mask.reduce((a, b) => a + b, 0);
  g.selectWeapon('mudball');
  g.fire();
  stepUntil(g, () => g.phase !== 'resolve');
  const after = g.terrain.mask.reduce((a, b) => a + b, 0);
  assert(after > before + 300, `mud ball added only ${after - before} px`);

  // Magma dropped straight onto an enemy fort must hurt it.
  const g2 = new Game(settings({ seed: 6, wind: 'none', players: [player(0, 'human', 'normal', 1, 1), player(1, 'human', 'normal', 1, 0)] }), { headless: true });
  const target = g2.units.find(u => u.player !== g2.cur);
  g2.spawnLava(target.x, target.y - target.def.h - 4, 40, g2.cur);
  g2.phase = 'resolve';
  stepUntil(g2, () => g2.phase !== 'resolve');
  assert(target.hp < target.maxHp, 'magma did no damage');
  return `+${after - before}px dirt, magma dealt ${(target.maxHp - target.hp).toFixed(0)}`;
});

test('rovers drive, forts do not', () => {
  const g = new Game(settings({ seed: 9, terrain: 'plains', players: [player(0, 'human', 'normal', 2, 1), player(1, 'human', 'normal', 2, 1)] }), { headless: true });
  const p = g.currentPlayer;
  const rover = p.units.find(u => u.type === 'rover'), fort = p.units.find(u => u.type === 'fort');
  g.selectUnit(rover);
  const x0 = rover.x;
  const dir = rover.x < W / 2 ? 1 : -1;
  for (let i = 0; i < 60; i++) { g.drive(dir, DT); g.update(DT); }
  assert(rover.x !== x0, 'rover did not move');
  assert(rover.fuel < UNIT_TYPES.rover.fuel, 'fuel not used');
  g.selectUnit(fort);
  const fx = fort.x;
  assert(g.drive(1, 0.5) === -1 && fort.x === fx, 'fort moved');
  return `rover moved ${Math.abs(rover.x - x0)}px`;
});

test('falling units take damage', () => {
  const g = new Game(settings({ seed: 12, players: [player(0, 'human', 'normal', 1, 1), player(1, 'human', 'normal', 1, 1)] }), { headless: true });
  const u = g.units[0];
  // Remove a deep shaft under the unit.
  for (let y = u.y; y < u.y + 60 && y < H - 2; y++) for (let x = u.x - 8; x <= u.x + 8; x++) if (x >= 0 && x < W) g.terrain.mask[y * W + x] = 0;
  g.terrain.markDirty(u.x - 8, u.x + 8);
  const hp = u.hp;
  g.phase = 'resolve';
  stepUntil(g, () => g.phase !== 'resolve');
  assert(u.hp < hp, `no fall damage (hp ${u.hp})`);
  return `-${(hp - u.hp).toFixed(0)} hp`;
});

test('same seed gives the same game (determinism)', () => {
  const cfg = settings({ seed: 2024, rounds: 2, players: [player(0, 'ai', 'hard', 2, 1), player(1, 'ai', 'normal', 2, 2), player(2, 'ai', 'easy', 1, 0)] });
  const a = new Game(cfg), b = new Game(cfg);
  const ta = runToEnd(a, 60 * 60 * 20), tb = runToEnd(b, 60 * 60 * 20);
  assert(ta === tb, `tick counts differ ${ta} vs ${tb}`);
  const sig = g => g.players.map(p => `${p.roundWins}/${p.kills}/${p.damage.toFixed(3)}`).join(' ');
  assert(sig(a) === sig(b), `results differ: ${sig(a)} vs ${sig(b)}`);
  return sig(a);
});

test('full CPU games always finish', () => {
  const levels = ['easy', 'normal', 'hard'];
  const winds = ['none', 'light', 'normal', 'strong', 'wild'];
  const walls = ['open', 'bounce', 'wrap'];
  const styles = ['hills', 'mountains', 'plains', 'canyon', 'random'];
  const ammo = ['normal', 'plenty', 'shells'];
  let turns = 0, rounds = 0, draws = 0, secs = 0;
  const rng = makeRng(99);
  const N = 18;
  for (let i = 0; i < N; i++) {
    const np = 2 + (i % 3);
    const players = [];
    for (let k = 0; k < np; k++) {
      const units = 1 + rng.int(0, 3);
      players.push(player(k, 'ai', rng.pick(levels), units, rng.int(0, units)));
    }
    const g = new Game(settings({
      seed: 1000 + i, rounds: 2, players,
      wind: rng.pick(winds), walls: rng.pick(walls), terrain: rng.pick(styles), theme: 'random', ammo: rng.pick(ammo),
    }));
    let roundTurns = 0;
    const origEnd = g.endRound.bind(g);
    g.endRound = w => { roundTurns += g.turnCount; rounds++; if (!w) draws++; origEnd(w); };
    const ticks = runToEnd(g, 60 * 60 * 40);
    assert(g.phase === 'gameOver', `game ${i} (seed ${1000 + i}) did not finish: phase ${g.phase}, round ${g.round}, turn ${g.turnCount}`);
    turns += roundTurns;
    secs += ticks / 60;
  }
  return `${N} games, ${rounds} rounds, ${draws} draws, avg ${(turns / rounds).toFixed(1)} turns & ${(secs / rounds).toFixed(0)}s game-time per round`;
});

test('hard CPU beats easy CPU more often than not', () => {
  let hardWins = 0, easyWins = 0;
  for (let i = 0; i < 10; i++) {
    const g = new Game(settings({ seed: 500 + i, rounds: 1, terrain: 'random', players: [player(0, 'ai', 'hard', 2, 1), player(1, 'ai', 'easy', 2, 1)] }));
    runToEnd(g, 60 * 60 * 30);
    if (g.players[0].roundWins) hardWins++;
    if (g.players[1].roundWins) easyWins++;
  }
  assert(hardWins > easyWins, `hard ${hardWins} vs easy ${easyWins}`);
  return `hard ${hardWins} - easy ${easyWins}`;
});

test('ballistic step handles wall modes', () => {
  const world = { wind: 0, walls: 'bounce', terrain: new Terrain(W, H), unitAt: () => null };
  const p = { x: W - 2, y: 100, vx: 300, vy: 0, age: 0 };
  ballisticStep(p, DT, world);
  assert(p.vx < 0, 'bounce wall did not reflect');
  world.walls = 'wrap';
  const q = { x: W - 1, y: 100, vx: 300, vy: 0, age: 0 };
  ballisticStep(q, DT, world);
  assert(q.x >= 0 && q.x < W, `wrap left x=${q.x}`);
  world.walls = 'open';
  const r = { x: W - 1, y: 100, vx: 3000, vy: 0, age: 0 };
  let res = null;
  for (let i = 0; i < 10 && !res; i++) res = ballisticStep(r, DT, world);
  assert(res && res.type === 'out', 'open wall did not report out');
});

// ---------------------------------------------------------------- report

const summary = failures ? `TESTS FAILED: ${failures} failing, ${checks} checks` : `TESTS PASSED (${checks} checks)`;
lines.push('', summary);
const out = document.getElementById('out');
out.textContent = lines.join('\n');
out.className = failures ? 'fail' : 'pass';
document.title = summary;
