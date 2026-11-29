// Computer players. The AI simulates candidate shots with the real ballistic
// code (game.traceShot), picks the best, adds difficulty-based error and then
// "turns the dials" visibly before firing.

const LEVELS = {
  // Easy only half-accounts for wind and picks one random target.
  easy: { angleStep: 6, powerStep: 5, refine: false, noiseA: 5, noiseP: 6, windFactor: 0.5, allUnits: false, think: 0.9 },
  normal: { angleStep: 4, powerStep: 4, refine: true, noiseA: 2.2, noiseP: 2.5, windFactor: 1, allUnits: false, think: 0.7 },
  hard: { angleStep: 3, powerStep: 3, refine: true, noiseA: 0.6, noiseP: 0.8, windFactor: 1, allUnits: true, think: 0.5 },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const center = u => ({ x: u.x, y: u.y - u.def.h / 2 });
function est(d, r = 14) {
  const reach = r + 6;
  return d < reach ? 45 * (1 - d / reach) : 0;
}

export class AIController {
  constructor(game, player) {
    this.game = game;
    this.player = player;
    this.cfg = LEVELS[player.level] || LEVELS.normal;
    this.state = 'idle';
    this.plan = null;
  }

  begin() {
    this.state = 'think';
    this.timer = this.cfg.think;
    this.plan = null;
    this.planned = false;
    this.moved = false;
    this.search = this.searchGen();
  }

  update(dt) {
    const g = this.game;
    switch (this.state) {
      case 'think':
        this.timer -= dt;
        if (!this.planned) this.runSearch();
        if (this.planned && this.timer <= 0) this.decide();
        break;
      case 'move': {
        const moved = g.drive(this.moveDir, dt);
        if (moved > 0) this.moveLeft -= moved;
        if (moved < 0 || this.moveLeft <= 0) {
          this.moved = true;
          this.state = 'think';
          this.timer = 0.3;
          this.planned = false;
          this.plan = null;
          this.search = this.searchGen();
        }
        break;
      }
      case 'aim': {
        const u = g.activeUnit;
        const da = this.target.angle - u.angle, dp = this.target.power - u.power;
        const sa = 70 * dt, sp = 60 * dt;
        g.adjustAngle(clamp(da, -sa, sa));
        g.adjustPower(clamp(dp, -sp, sp));
        if (Math.abs(da) <= sa && Math.abs(dp) <= sp) { this.state = 'fire'; this.timer = 0.3; }
        break;
      }
      case 'fire':
        this.timer -= dt;
        if (this.timer <= 0) { this.state = 'done'; g.fire(); }
        break;
    }
  }

  // Run the search generator for a few milliseconds per frame so the game
  // never freezes while the AI thinks. Headless tests run it to completion.
  runSearch() {
    const budget = this.game.headless ? Infinity : 6;
    const t0 = performance.now();
    for (;;) {
      const r = this.search.next();
      if (r.done) { this.plan = r.value; this.planned = true; return; }
      if (performance.now() - t0 > budget) return;
    }
  }

  *searchGen() {
    const g = this.game, cfg = this.cfg, me = this.player;
    const mine = me.units.filter(u => u.alive);
    const enemies = g.units.filter(u => u.alive && u.player !== me.id);
    if (!enemies.length || !mine.length) return null;
    const targets = me.level === 'easy' ? [g.rng.pick(enemies)] : enemies;
    const candidates = cfg.allUnits ? mine : [g.activeUnit];
    const wind = g.wind * cfg.windFactor;
    let best = null;
    const consider = s => { if (s && (!best || s.score > best.score)) best = s; };
    for (const u of candidates) {
      for (let a = 4; a <= 176; a += cfg.angleStep) {
        for (let p = 12; p <= 100; p += cfg.powerStep) consider(this.evalShot(u, a, p, wind, targets, mine));
        yield;
      }
    }
    if (cfg.refine && best) {
      const u = best.unit, a0 = best.angle, p0 = best.power;
      for (let a = a0 - 3; a <= a0 + 3; a += 1) {
        if (a < 0 || a > 180) continue;
        for (let p = p0 - 3; p <= p0 + 3; p += 1) {
          if (p < 5 || p > 100) continue;
          consider(this.evalShot(u, a, p, wind, targets, mine));
        }
        yield;
      }
    }
    return best;
  }

  evalShot(u, a, p, wind, targets, mine) {
    const hit = this.game.traceShot(u, a, p, wind);
    if (!hit || hit.type === 'out') return null;
    let val = 0, minD = 1e9;
    for (const t of targets) {
      const c = center(t);
      const d = Math.hypot(c.x - hit.x, c.y - hit.y);
      if (d < minD) minD = d;
      const e = est(d);
      val += e >= t.hp ? e * 1.5 : e;
    }
    if (hit.unit && hit.unit.player !== this.player.id) val += 12;
    let self = 0;
    for (const m of mine) {
      const c = center(m);
      self += est(Math.hypot(c.x - hit.x, c.y - hit.y), 20);
    }
    if (hit.unit && hit.unit.player === this.player.id) self += 40;
    return { unit: u, angle: a, power: p, val, self, minD, x: hit.x, y: hit.y, score: val - self * 2.5 - minD * 0.04 };
  }

  decide() {
    const g = this.game, cfg = this.cfg, rng = g.rng, me = this.player;
    let plan = this.plan;
    const active = g.activeUnit;
    // No useful shot from here: drive somewhere else first (rovers only).
    if ((!plan || plan.val <= 0.5) && !this.moved && active.def.mobile && active.fuel > 10) {
      let nearest = null, nd = 1e9;
      for (const e of g.units) {
        if (!e.alive || e.player === me.id) continue;
        const d = Math.abs(e.x - active.x);
        if (d < nd) { nd = d; nearest = e; }
      }
      this.moveDir = nearest && nd > 140 ? Math.sign(nearest.x - active.x) : (rng() < 0.5 ? -1 : 1);
      this.moveLeft = Math.round(15 + rng() * 30);
      this.state = 'move';
      g.logLine(`${me.name} (AI) repositions ${this.moveDir < 0 ? 'left' : 'right'}`);
      return;
    }
    if (!plan) {
      plan = { unit: active, angle: active.angle, power: 50 + rng() * 30, val: 0, self: 0, minD: 999, x: active.x, y: active.y };
    }
    this.plan = plan;
    if (plan.unit !== g.activeUnit) g.selectUnit(plan.unit);
    this.target = {
      angle: clamp(plan.angle + rng.gauss() * cfg.noiseA, 0, 180),
      power: clamp(plan.power + rng.gauss() * cfg.noiseP, 5, 100),
    };
    const wid = this.pickWeapon(plan);
    g.selectWeapon(wid);
    this.state = 'aim';
    g.logLine(`${me.name} (AI ${me.level}) plan a=${plan.angle.toFixed(1)} p=${plan.power.toFixed(1)} est=${plan.val.toFixed(1)} self=${plan.self.toFixed(1)} weapon=${wid}`);
  }

  pickWeapon(plan) {
    const g = this.game, me = this.player, inv = me.inv, rng = g.rng;
    const has = id => inv[id] > 0;
    const at = { x: plan.x, y: plan.y };
    const dist = u => { const c = center(u); return Math.hypot(c.x - at.x, c.y - at.y); };
    const enemies = g.units.filter(u => u.alive && u.player !== me.id);
    const mine = g.units.filter(u => u.alive && u.player === me.id);
    const ownSafe = r => !mine.some(u => dist(u) < r + 8);
    const r = rng();

    if (me.level === 'easy') {
      if (r < 0.35) {
        const opts = ['heavy', 'splitter', 'hopper', 'roller', 'magma'].filter(id => has(id));
        if (opts.length && ownSafe(30)) return rng.pick(opts);
      }
      return 'shell';
    }
    // Buried or boxed in: dig out.
    if (plan.self > 5 && has('driller')) return 'driller';
    if (has('megaton') && ownSafe(55) && enemies.filter(u => dist(u) < 50).length >= 2) return 'megaton';
    if (has('megaton') && me.level === 'hard' && ownSafe(55) && plan.val > 15 && r < 0.3) return 'megaton';
    if (has('driller') && plan.minD > 18 && plan.minD < 60 && r < 0.5) return 'driller';
    if (has('heavy') && plan.val > 5 && ownSafe(22) && r < 0.6) return 'heavy';
    if (has('splitter') && ownSafe(35) && r < 0.3) return 'splitter';
    if (has('magma') && ownSafe(40) && r < 0.2) return 'magma';
    return 'shell';
  }
}
