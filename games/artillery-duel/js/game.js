// Game rules and simulation. No DOM access here, so the same code runs in the
// browser and in the headless test page. The renderer and audio react to the
// events this class emits (see emit()).

import {
  W, H, DT, GRAVITY, MAX_SPEED, MAX_TURNS_PER_ROUND, SETTLE_STEPS,
  UNIT_TYPES, WEAPONS, WEAPON_BY_ID, BOMBLET, WIND_LEVELS, THEMES, TERRAIN_STYLES,
} from './config.js';
import { makeRng } from './rng.js';
import { Terrain } from './terrain.js';
import { AIController } from './ai.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Advance a ballistic projectile by dt. Shared by real shots and AI/preview
// traces so both follow exactly the same path. Returns null while flying.
export function ballisticStep(p, dt, world) {
  p.age += dt;
  p.vx += world.wind * dt;
  p.vy += GRAVITY * dt;
  const dx = p.vx * dt, dy = p.vy * dt;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const sx = dx / steps, sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const px = p.x, py = p.y;
    let nx = px + sx;
    const ny = py + sy;
    if (nx < 0 || nx >= W) {
      if (world.walls === 'bounce') {
        if ((nx < 0 && sx < 0) || (nx >= W && sx > 0)) { p.vx = -p.vx * 0.75; return null; }
      } else if (world.walls === 'wrap') {
        nx = (nx + W) % W;
      } else if (nx < -40 || nx > W + 40) {
        return { type: 'out', x: nx, y: ny, px, py };
      }
    }
    p.x = nx;
    p.y = ny;
    if (ny >= H) return { type: 'terrain', x: clamp(nx, 0, W - 1), y: H - 1, px, py };
    const u = world.unitAt(nx, ny, p.age < 0.3 ? p.ignoreUnit : null);
    if (u) return { type: 'unit', x: nx, y: ny, unit: u, px, py };
    if (world.terrain.solid(nx, ny)) return { type: 'terrain', x: nx, y: ny, px, py };
  }
  return null;
}

export function normalizeSettings(s) {
  const out = { ...s };
  out.players = (s.players || [])
    .filter(p => p && p.control !== 'off')
    .map((p, i) => {
      const units = clamp(Math.round(Number(p.units) || 1), 1, 4);
      return {
        name: String(p.name || `Player ${i + 1}`).slice(0, 12),
        color: p.color || '#ffffff',
        control: p.control === 'human' ? 'human' : 'ai',
        level: ['easy', 'normal', 'hard'].includes(p.level) ? p.level : 'normal',
        units,
        mobile: clamp(Math.round(Number(p.mobile) || 0), 0, units),
      };
    });
  out.rounds = clamp(Math.round(Number(s.rounds) || 1), 1, 99);
  out.wind = WIND_LEVELS[s.wind] !== undefined ? s.wind : 'normal';
  out.walls = ['open', 'bounce', 'wrap'].includes(s.walls) ? s.walls : 'open';
  out.terrain = s.terrain || 'random';
  out.theme = s.theme || 'random';
  out.ammo = ['normal', 'plenty', 'shells'].includes(s.ammo) ? s.ammo : 'normal';
  out.turnTime = Math.max(0, Number(s.turnTime) || 0);
  out.seed = (Number(s.seed) >>> 0);
  return out;
}

export class Game {
  constructor(settings, opts = {}) {
    this.settings = normalizeSettings(settings);
    if (this.settings.players.length < 2) throw new Error('Need at least 2 players');
    this.headless = !!opts.headless;
    this.seed = this.settings.seed;
    this.rng = makeRng(this.seed);
    this.events = [];
    this.log = [];
    this.players = this.settings.players.map((p, i) => ({
      id: i, name: p.name, color: p.color, control: p.control, level: p.level,
      unitCount: p.units, mobileCount: p.mobile,
      roundWins: 0, kills: 0, damage: 0, shots: 0,
      units: [], inv: {}, weapon: 'shell', unitCursor: -1, ai: null,
    }));
    this.hasHumans = this.players.some(p => p.control === 'human');
    this.walls = this.settings.walls;
    this.round = 0;
    this.cur = -1;
    this.phase = 'init';
    this.time = 0;
    this.logLine(`New game seed=${this.seed} players=${this.players.map(p => `${p.name}(${p.control === 'ai' ? 'ai-' + p.level : 'human'} ${p.unitCount}u/${p.mobileCount}m)`).join(', ')}`);
    this.startRound();
  }

  // ---------------------------------------------------------------- utilities

  emit(type, data = {}) { this.events.push({ type, ...data }); }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  logLine(msg) {
    this.log.push(`[R${this.round} T${this.turnCount || 0} ${this.time.toFixed(1)}s] ${msg}`);
    if (this.log.length > 500) this.log.splice(0, 100);
  }

  get currentPlayer() { return this.players[this.cur]; }

  inventoryOf(p) { return p.inv; }

  // ------------------------------------------------------------- round setup

  makeInventory() {
    const inv = {};
    for (const w of WEAPONS) {
      let n = w.stock;
      if (this.settings.ammo === 'plenty' && n !== Infinity) n = w.id === 'megaton' ? 2 : n * 3;
      if (this.settings.ammo === 'shells' && w.id !== 'shell') n = 0;
      inv[w.id] = n;
    }
    return inv;
  }

  startRound() {
    this.round++;
    const s = this.settings, rng = this.rng;
    const themeIds = Object.keys(THEMES);
    this.themeId = themeIds.includes(s.theme) ? s.theme : rng.pick(themeIds);
    this.terrainStyle = TERRAIN_STYLES.includes(s.terrain) ? s.terrain : rng.pick(TERRAIN_STYLES);
    this.roundSeed = Math.floor(rng() * 1e9);
    this.terrain = new Terrain(W, H);
    this.terrain.generate(rng, this.terrainStyle);
    this.units = [];
    this.projectiles = [];
    this.lava = [];
    this.pending = [];
    for (const p of this.players) {
      p.units = [];
      p.unitCursor = -1;
      p.weapon = 'shell';
      p.inv = this.makeInventory();
    }
    this.placeUnits();
    this.windMax = WIND_LEVELS[s.wind] || 0;
    this.wind = this.windMax ? rng.range(-this.windMax, this.windMax) : 0;
    this.turnCount = 0;
    this.roundWinner = null;
    this.isFinalRound = false;
    // Rotate who starts each round.
    const n = this.players.length;
    this.cur = ((this.round - 2) % n + n) % n;
    this.emit('roundStart', { round: this.round });
    this.logLine(`Round ${this.round}: theme=${this.themeId} terrain=${this.terrainStyle} wind=${this.wind.toFixed(1)}`);
    this.nextTurn(true);
  }

  placeUnits() {
    const rng = this.rng;
    const list = [];
    for (const p of this.players) {
      for (let i = 0; i < p.unitCount; i++) list.push({ p, type: i < p.mobileCount ? 'rover' : 'fort' });
    }
    // Shuffle a few times and keep the order with the fewest same-team neighbours.
    let best = null, bestScore = Infinity;
    for (let k = 0; k < 30; k++) {
      const cand = rng.shuffle(list.slice());
      let score = 0;
      for (let i = 1; i < cand.length; i++) if (cand[i].p === cand[i - 1].p) score++;
      if (score < bestScore) { best = cand; bestScore = score; }
      if (score === 0) break;
    }
    const n = best.length, margin = 22, spacing = (W - 2 * margin) / n;
    best.forEach((it, i) => {
      const def = UNIT_TYPES[it.type];
      const x = Math.round(margin + spacing * (i + 0.5) + rng.range(-0.22, 0.22) * spacing);
      const y = this.terrain.flatten(x, ((def.w + 3) / 2) | 0);
      const unit = {
        id: this.units.length, player: it.p.id, type: it.type, def, x, y,
        hp: def.hp, maxHp: def.hp,
        angle: (x < W / 2 ? 55 : 125) + rng.range(-8, 8), power: 55,
        fuel: def.fuel, alive: true,
        vy: 0, fallAcc: 0, fallDist: 0, falling: false, driveAcc: 0, lastHitBy: null, burn: 0,
      };
      it.p.units.push(unit);
      this.units.push(unit);
    });
    // Keep each player's unit list in left-to-right order (nicer Tab cycling).
    for (const p of this.players) p.units.sort((a, b) => a.x - b.x);
    this.refreshUnitBounds();
  }

  // ------------------------------------------------------------- turn flow

  nextTurn(first = false) {
    const n = this.players.length;
    let found = -1;
    for (let k = 1; k <= n; k++) {
      const i = (this.cur + k) % n;
      if (this.players[i].units.some(u => u.alive)) { found = i; break; }
    }
    if (found < 0) return this.endRound(null);
    this.cur = found;
    const p = this.players[found];
    for (let k = 1; k <= p.units.length; k++) {
      const j = (p.unitCursor + k) % p.units.length;
      if (p.units[j].alive) { p.unitCursor = j; break; }
    }
    this.activeUnit = p.units[p.unitCursor];
    for (const u of p.units) u.fuel = u.def.fuel;
    if (!first && this.windMax) {
      if (this.settings.wind === 'wild') this.wind = this.rng.range(-this.windMax, this.windMax);
      else this.wind = clamp(this.wind + this.rng.range(-0.15, 0.15) * this.windMax, -this.windMax, this.windMax);
    }
    if (!(p.inv[p.weapon] > 0)) p.weapon = 'shell';
    this.turnCount++;
    this.turnTimer = this.settings.turnTime;
    this.phase = 'aim';
    this.phaseTime = 0;
    this.quietTime = 0;
    this.emit('turn', { player: p, unit: this.activeUnit });
    if (p.control === 'ai') {
      if (!p.ai) p.ai = new AIController(this, p);
      p.ai.begin();
    }
  }

  isQuiet() {
    return !this.projectiles.length && !this.lava.length && !this.pending.length &&
      this.terrain.dirtyCount === 0 && !this.units.some(u => u.falling);
  }

  endTurn() {
    const alive = this.players.filter(p => p.units.some(u => u.alive));
    if (alive.length <= 1) return this.endRound(alive[0] || null);
    if (this.turnCount >= MAX_TURNS_PER_ROUND) {
      this.logLine('Turn limit reached - round drawn');
      return this.endRound(null);
    }
    this.nextTurn();
  }

  endRound(winner) {
    this.phase = 'roundOver';
    this.roundWinner = winner;
    if (winner) winner.roundWins++;
    this.isFinalRound = this.round >= this.settings.rounds;
    this.emit('roundOver', { winner });
    this.logLine(`Round ${this.round} over: ${winner ? winner.name + ' wins' : 'draw'}`);
  }

  continueRound() {
    if (this.phase !== 'roundOver') return;
    if (this.isFinalRound) {
      this.phase = 'gameOver';
      this.standings = this.computeStandings();
      this.emit('gameOver', { standings: this.standings });
      this.logLine(`Game over: ${this.standings.map(p => `${p.name}=${p.roundWins}`).join(' ')}`);
    } else {
      this.startRound();
    }
  }

  computeStandings() {
    return [...this.players].sort((a, b) =>
      b.roundWins - a.roundWins || b.kills - a.kills || b.damage - a.damage);
  }

  // ------------------------------------------------------------- main update

  update(dt) {
    this.time += dt;
    this.phaseTime += dt;
    this.refreshUnitBounds();
    this.terrain.settle(SETTLE_STEPS);
    this.updateUnits(dt);
    this.updatePending(dt);
    this.updateProjectiles(dt);
    this.updateLava(dt);

    if (this.phase === 'aim') {
      const p = this.currentPlayer;
      if (p.control === 'ai') {
        p.ai.update(dt);
      } else if (this.settings.turnTime > 0) {
        this.turnTimer -= dt;
        if (this.turnTimer <= 0) {
          this.emit('timeout', { player: p });
          this.logLine(`${p.name} ran out of time`);
          this.phase = 'resolve';
          this.quietTime = 0;
        }
      }
      if (this.phase === 'aim' && !this.activeUnit.alive) {
        this.phase = 'resolve';
        this.quietTime = 0;
      }
    } else if (this.phase === 'resolve') {
      if (this.isQuiet()) {
        this.quietTime += dt;
        if (this.quietTime >= 0.6) this.endTurn();
      } else this.quietTime = 0;
    }
  }

  // ------------------------------------------------------------- units

  refreshUnitBounds() {
    let top = H;
    for (const u of this.units) if (u.alive) top = Math.min(top, u.y - u.def.h - 1);
    this.unitMinTop = top;
  }

  unitAt(x, y, ignore) {
    if (y < this.unitMinTop) return null;
    for (const u of this.units) {
      if (!u.alive || u === ignore) continue;
      const hw = (u.def.w - 1) / 2;
      if (x >= u.x - hw - 0.5 && x <= u.x + hw + 0.5 && y >= u.y - u.def.h && y < u.y) return u;
    }
    return null;
  }

  unitSupported(u) {
    if (u.y >= H) return true;
    const hw = (u.def.w - 1) / 2;
    for (let x = u.x - hw + 1; x <= u.x + hw - 1; x++) if (this.terrain.solid(x, u.y)) return true;
    return false;
  }

  updateUnits(dt) {
    for (const u of this.units) {
      if (this.unitSupported(u)) {
        if (u.falling) this.land(u);
        continue;
      }
      u.falling = true;
      u.vy = Math.min(u.vy + GRAVITY * dt, 260);
      u.fallAcc += u.vy * dt;
      while (u.fallAcc >= 1) {
        u.fallAcc -= 1;
        u.y += 1;
        u.fallDist += 1;
        if (u.y >= H || this.unitSupported(u)) {
          if (u.y > H) u.y = H;
          u.fallAcc = 0;
          break;
        }
      }
    }
  }

  land(u) {
    const d = u.fallDist;
    u.falling = false;
    u.vy = 0;
    u.fallAcc = 0;
    u.fallDist = 0;
    this.emit('land', { unit: u, dist: d });
    if (u.alive && d > 16) {
      const dmg = Math.round((d - 16) * 0.8);
      this.logLine(`${this.players[u.player].name}'s ${u.def.name} fell ${d}px (-${dmg})`);
      this.applyDamage(u, dmg, u.lastHitBy);
    }
  }

  rectFree(u, x, y) {
    const hw = (u.def.w - 1) / 2;
    for (let yy = y - u.def.h; yy < y; yy++) {
      for (let xx = x - hw; xx <= x + hw; xx++) if (this.terrain.solid(xx, yy)) return false;
    }
    for (const o of this.units) {
      if (o === u || !o.alive) continue;
      const ohw = (o.def.w - 1) / 2;
      if (Math.abs(o.x - x) <= hw + ohw && y > o.y - o.def.h && y - u.def.h < o.y) return false;
    }
    return true;
  }

  stepUnit(u, dir) {
    const nx = u.x + dir, hw = (u.def.w - 1) / 2;
    if (nx - hw < 0 || nx + hw >= W) return false;
    for (let climb = 0; climb <= 3; climb++) {
      if (this.rectFree(u, nx, u.y - climb)) {
        u.x = nx;
        u.y -= climb;
        // Follow small dips without triggering a fall.
        for (let k = 0; k < 4 && !this.unitSupported(u); k++) u.y++;
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------- commands
  // Used by keyboard input (main.js) and the AI controller alike.

  adjustAngle(d) {
    if (this.phase !== 'aim') return;
    const u = this.activeUnit;
    u.angle = clamp(u.angle + d, 0, 180);
  }

  adjustPower(d) {
    if (this.phase !== 'aim') return;
    const u = this.activeUnit;
    u.power = clamp(u.power + d, 5, 100);
  }

  // Returns pixels moved this call, or -1 when blocked / out of fuel / not mobile.
  drive(dir, dt) {
    if (this.phase !== 'aim') return -1;
    const u = this.activeUnit;
    if (!u.def.mobile || u.fuel <= 0) return -1;
    u.driveAcc += dt * 28;
    let moved = 0;
    while (u.driveAcc >= 1) {
      u.driveAcc -= 1;
      if (u.fuel <= 0) return moved || -1;
      if (u.falling) break;
      if (!this.stepUnit(u, dir)) { u.driveAcc = 0; return moved || -1; }
      u.fuel -= 1;
      moved++;
    }
    if (moved) this.emit('move', { unit: u });
    return moved;
  }

  cycleUnit(dir = 1) {
    if (this.phase !== 'aim') return;
    const p = this.currentPlayer, n = p.units.length;
    for (let k = 1; k <= n; k++) {
      const j = ((p.unitCursor + dir * k) % n + n) % n;
      if (p.units[j].alive) {
        p.unitCursor = j;
        this.activeUnit = p.units[j];
        this.emit('select', { unit: this.activeUnit });
        return;
      }
    }
  }

  selectUnit(u) {
    if (this.phase !== 'aim' || !u.alive || u.player !== this.cur) return;
    const p = this.currentPlayer;
    p.unitCursor = p.units.indexOf(u);
    this.activeUnit = u;
    this.emit('select', { unit: u });
  }

  selectWeapon(id) {
    const p = this.currentPlayer;
    if (this.phase !== 'aim' || !(p.inv[id] > 0)) return false;
    p.weapon = id;
    this.emit('weapon', { weapon: WEAPON_BY_ID[id] });
    return true;
  }

  cycleWeapon(dir = 1) {
    const p = this.currentPlayer;
    if (this.phase !== 'aim') return;
    const ids = WEAPONS.map(w => w.id), n = ids.length;
    const i = ids.indexOf(p.weapon);
    for (let k = 1; k <= n; k++) {
      const j = ((i + dir * k) % n + n) % n;
      if (p.inv[ids[j]] > 0) { this.selectWeapon(ids[j]); return; }
    }
  }

  launchState(u, angle, power) {
    const rad = angle * Math.PI / 180;
    const speed = power / 100 * MAX_SPEED;
    const tip = u.def.barrel + 1;
    const py = u.y - u.def.pivotY;
    return {
      x: u.x + Math.cos(rad) * tip, y: py - Math.sin(rad) * tip,
      vx: Math.cos(rad) * speed, vy: -Math.sin(rad) * speed,
      age: 0, ignoreUnit: u,
    };
  }

  fire() {
    if (this.phase !== 'aim') return false;
    const p = this.currentPlayer, u = this.activeUnit;
    if (!u || !u.alive) return false;
    if (!(p.inv[p.weapon] > 0)) p.weapon = 'shell';
    const w = WEAPON_BY_ID[p.weapon];
    if (p.inv[w.id] !== Infinity) p.inv[w.id]--;
    const st = this.launchState(u, u.angle, u.power);
    this.projectiles.push({ ...st, weapon: w, owner: p.id, state: 'fly', trail: [], bounces: 0 });
    p.shots++;
    this.phase = 'resolve';
    this.quietTime = 0;
    this.emit('fire', { unit: u, weapon: w, x: st.x, y: st.y });
    this.logLine(`${p.name} fires ${w.name} from ${u.def.name}#${u.id} angle=${u.angle.toFixed(1)} power=${u.power.toFixed(1)} wind=${this.wind.toFixed(1)}`);
    if (!(p.inv[p.weapon] > 0)) p.weapon = 'shell';
    return true;
  }

  // Simulate a plain shot without changing anything (AI + aim preview).
  traceShot(u, angle, power, wind = this.wind, withPath = false) {
    this.refreshUnitBounds();
    const p = this.launchState(u, angle, power);
    const world = wind === this.wind ? this
      : { wind, walls: this.walls, terrain: this.terrain, unitAt: (x, y, ig) => this.unitAt(x, y, ig) };
    const path = withPath ? [] : null;
    for (let i = 0; i < 900; i++) {
      const hit = ballisticStep(p, DT, world);
      if (path) path.push(p.x, p.y);
      if (hit) {
        if (path) hit.path = path;
        return hit;
      }
    }
    return withPath ? { type: 'none', path } : null;
  }

  // ------------------------------------------------------------- projectiles

  makeProjectile(x, y, vx, vy, weapon, owner) {
    return { x, y, vx, vy, age: 0, ignoreUnit: null, weapon, owner, state: 'fly', trail: [], bounces: 0 };
  }

  updateProjectiles(dt) {
    if (!this.projectiles.length) return;
    const list = this.projectiles;
    this.projectiles = [];
    for (const p of list) if (this.stepProjectile(p, dt)) this.projectiles.push(p);
  }

  pushTrail(p) {
    p.trail.push(p.x, p.y);
    if (p.trail.length > 24) p.trail.splice(0, 2);
  }

  stepProjectile(p, dt) {
    const w = p.weapon;
    if (p.state === 'fly') {
      const prevVy = p.vy;
      const hit = ballisticStep(p, dt, this);
      this.pushTrail(p);
      if (!hit) {
        if (w.behavior === 'splitter' && prevVy < 0 && p.vy >= 0) { this.split(p); return false; }
        return p.age < 20;
      }
      if (hit.type === 'out') {
        this.emit('miss', { x: hit.x, y: hit.y });
        this.logLine('Shot left the battlefield');
        return false;
      }
      return this.impact(p, hit);
    }
    if (p.state === 'dig') return this.stepDig(p);
    if (p.state === 'roll') return this.stepRoll(p, dt);
    return false;
  }

  split(p) {
    const n = p.weapon.count || 5;
    for (let k = 0; k < n; k++) {
      const off = (k - (n - 1) / 2) * 28;
      this.projectiles.push(this.makeProjectile(p.x, p.y, p.vx + off, p.vy, BOMBLET, p.owner));
    }
    this.emit('split', { x: p.x, y: p.y });
  }

  impact(p, hit) {
    const w = p.weapon;
    switch (w.behavior) {
      case 'bounce':
        if (hit.type === 'terrain' && p.bounces < w.bounces) {
          const n = this.terrain.normalAt(hit.x, hit.y);
          const dot = p.vx * n.x + p.vy * n.y;
          if (dot < 0) { p.vx -= 2 * dot * n.x; p.vy -= 2 * dot * n.y; }
          p.vx *= 0.62;
          p.vy *= 0.62;
          p.x = hit.px;
          p.y = hit.py;
          p.bounces++;
          this.emit('bounce', { x: p.x, y: p.y });
          if (Math.hypot(p.vx, p.vy) > 35) return true;
        }
        break;
      case 'drill':
        if (hit.type === 'terrain' && hit.y < H - 1) {
          const s = Math.hypot(p.vx, p.vy) || 1;
          p.state = 'dig';
          p.dx = p.vx / s;
          p.dy = p.vy / s;
          p.digLeft = w.dig;
          p.airRun = 0;
          p.x = hit.x;
          p.y = hit.y;
          this.emit('drill', { x: p.x, y: p.y });
          return true;
        }
        break;
      case 'roll':
        if (hit.type === 'terrain' && hit.y < H - 1) {
          p.state = 'roll';
          p.x = clamp(Math.round(hit.px), 0, W - 1);
          p.y = Math.round(hit.py);
          p.rollAcc = 0;
          p.rollTime = 0;
          p.dir = Math.abs(p.vx) > 25 ? Math.sign(p.vx) : this.downhillDir(p.x);
          return true;
        }
        break;
      case 'dirt':
        this.terrain.addCircle(hit.px, hit.py, w.radius, this.unitKeepOut());
        this.emit('dirt', { x: hit.px, y: hit.py, r: w.radius });
        return false;
      case 'lava':
        this.explode(hit.px, hit.py, w.radius, w.damage, p.owner, 'small');
        this.spawnLava(hit.px, hit.py, w.count, p.owner);
        return false;
    }
    this.explode(hit.x, hit.y, w.radius, w.damage, p.owner, w.id === 'megaton' ? 'mega' : 'normal');
    return false;
  }

  downhillDir(x) {
    const l = this.terrain.surfaceY(x - 6), r = this.terrain.surfaceY(x + 6);
    return l > r ? -1 : 1;
  }

  stepDig(p) {
    const w = p.weapon;
    for (let k = 0; k < 3; k++) {
      p.x += p.dx * 1.5;
      p.y += p.dy * 1.5;
      p.digLeft -= 1.5;
      if (p.x < 0 || p.x >= W || p.y >= H - 1) {
        this.explode(clamp(p.x, 0, W - 1), Math.min(p.y, H - 1), w.radius, w.damage, p.owner);
        return false;
      }
      if (this.unitAt(p.x, p.y, null)) {
        this.explode(p.x, p.y, w.radius, w.damage, p.owner);
        return false;
      }
      if (this.terrain.solid(p.x, p.y)) {
        p.airRun = 0;
        this.terrain.carveCircle(p.x, p.y, 3, false);
      } else {
        p.airRun += 1.5;
        if (p.airRun > 8) { this.explode(p.x, p.y, w.radius, w.damage, p.owner); return false; }
      }
      if (p.digLeft <= 0) { this.explode(p.x, p.y, w.radius, w.damage, p.owner); return false; }
    }
    this.pushTrail(p);
    return true;
  }

  stepRoll(p, dt) {
    const t = this.terrain, w = p.weapon;
    p.rollTime += dt;
    p.rollAcc += dt * 75;
    while (p.rollAcc >= 1) {
      p.rollAcc -= 1;
      while (t.solid(p.x, p.y) && p.y > 0) p.y--;
      let nx = p.x + p.dir;
      if (nx < 0 || nx >= W) {
        if (this.walls === 'bounce') { p.dir = -p.dir; continue; }
        if (this.walls === 'wrap') nx = (nx + W) % W;
        else { this.emit('miss', { x: nx, y: p.y }); return false; }
      }
      let ny = p.y;
      if (t.solid(nx, ny)) {
        if (!t.solid(nx, ny - 1)) ny -= 1;
        else if (!t.solid(nx, ny - 2)) ny -= 2;
        else { this.explode(p.x, p.y, w.radius, w.damage, p.owner); return false; }
      }
      p.x = nx;
      p.y = ny;
      let drop = 0;
      while (!t.solid(p.x, p.y + 1) && p.y < H - 1 && drop < 400) { p.y++; drop++; }
      if (this.unitAt(p.x, p.y, null) || this.unitAt(p.x + p.dir * 3, p.y - 2, null)) {
        this.explode(p.x, p.y, w.radius, w.damage, p.owner);
        return false;
      }
    }
    this.pushTrail(p);
    if (p.rollTime > 4.5) { this.explode(p.x, p.y, w.radius, w.damage, p.owner); return false; }
    return true;
  }

  unitKeepOut() {
    return this.units.filter(u => u.alive).map(u => ({ x: u.x, y: u.y - u.def.pivotY, r: u.def.barrel + 2 }));
  }

  // ------------------------------------------------------------- lava

  spawnLava(x, y, count, owner) {
    for (let k = 0; k < count; k++) {
      this.lava.push({
        x, y: y - 1,
        vx: this.rng.range(-90, 90), vy: this.rng.range(-170, -50),
        life: this.rng.range(2.8, 4.2), owner, rest: false, flowAcc: 0,
      });
    }
    this.emit('magma', { x, y });
  }

  updateLava(dt) {
    if (!this.lava.length) return;
    const t = this.terrain;
    for (const l of this.lava) {
      l.life -= dt;
      if (!l.rest) {
        l.vy += GRAVITY * dt;
        l.vx += this.wind * dt * 0.3;
        const dx = l.vx * dt, dy = l.vy * dt;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
        for (let i = 0; i < steps; i++) {
          const nx = l.x + dx / steps, ny = l.y + dy / steps;
          if (nx < 0 || nx >= W || ny >= H) { l.life = 0; break; }
          if (t.solid(nx, ny)) { l.rest = true; l.x = Math.round(l.x); l.y = Math.round(l.y); break; }
          l.x = nx;
          l.y = ny;
        }
      } else {
        while (t.solid(l.x, l.y) && l.y > 0) l.y--;
        l.flowAcc += dt * 40;
        while (l.flowAcc >= 1) {
          l.flowAcc -= 1;
          const x = l.x, y = l.y;
          if (y >= H - 1) break;
          if (!t.solid(x, y + 1)) { l.y = y + 1; continue; }
          const L = !t.solid(x - 1, y) && !t.solid(x - 1, y + 1) && x > 0;
          const R = !t.solid(x + 1, y) && !t.solid(x + 1, y + 1) && x < W - 1;
          if (L && R) { l.x = x + (this.rng() < 0.5 ? -1 : 1); l.y = y + 1; }
          else if (L) { l.x = x - 1; l.y = y + 1; }
          else if (R) { l.x = x + 1; l.y = y + 1; }
          else break;
        }
      }
      if (l.life > 0) {
        const u = this.unitAt(l.x, l.y, null) || this.unitAt(l.x, l.y - 1, null);
        if (u) this.applyDamage(u, 3 * dt, l.owner, true);
      }
    }
    this.lava = this.lava.filter(l => l.life > 0);
  }

  // ------------------------------------------------------------- damage

  updatePending(dt) {
    if (!this.pending.length) return;
    for (const e of this.pending) e.t -= dt;
    const ready = this.pending.filter(e => e.t <= 0);
    this.pending = this.pending.filter(e => e.t > 0);
    for (const e of ready) this.explode(e.x, e.y, e.r, e.dmg, e.owner, e.kind);
  }

  explode(x, y, r, dmg, owner, kind = 'normal') {
    this.terrain.carveCircle(x, y, r, true);
    this.emit('explosion', { x, y, r, kind });
    if (dmg <= 0) return;
    for (const u of this.units) {
      if (!u.alive) continue;
      const cx = u.x, cy = u.y - u.def.h / 2;
      const d = Math.hypot(cx - x, cy - y);
      const reach = r + u.def.w / 2;
      if (d >= reach) continue;
      const amt = dmg * Math.min(1, 1.25 * (1 - d / reach)) * u.def.armor;
      if (amt >= 0.5) {
        if (owner != null) u.lastHitBy = owner;
        this.applyDamage(u, amt, owner);
      }
    }
  }

  applyDamage(u, amt, owner, quiet = false) {
    if (!u.alive || amt <= 0) return;
    const real = Math.min(amt, u.hp);
    u.hp -= amt;
    if (owner != null && owner !== u.player) this.players[owner].damage += real;
    if (quiet) {
      u.burn += amt;
      if (u.burn >= 4 || u.hp <= 0.5) { this.emit('damage', { unit: u, amount: u.burn }); u.burn = 0; }
    } else {
      this.emit('damage', { unit: u, amount: amt });
    }
    if (u.hp <= 0.5) {
      u.hp = 0;
      u.alive = false;
      const pl = this.players[u.player];
      this.emit('destroyed', { unit: u, by: owner });
      this.logLine(`${pl.name}'s ${u.def.name}#${u.id} destroyed${owner != null ? ' by ' + this.players[owner].name : ''}`);
      if (owner != null && owner !== u.player) this.players[owner].kills++;
      this.pending.push({ t: 0.35, x: u.x, y: u.y - 3, r: 14, dmg: 30, owner, kind: 'normal' });
    }
  }

  // ------------------------------------------------------------- debug helpers

  debugKillActive() {
    if (this.activeUnit?.alive) this.applyDamage(this.activeUnit, 9999, null);
  }

  debugRefill() {
    const p = this.currentPlayer;
    for (const w of WEAPONS) if (p.inv[w.id] !== Infinity) p.inv[w.id] = Math.max(p.inv[w.id], 9);
  }

  debugSkipTurn() {
    if (this.phase === 'aim') { this.phase = 'resolve'; this.quietTime = 0; }
  }

  debugWinRound() {
    for (const u of this.units) if (u.alive && u.player !== this.cur) this.applyDamage(u, 9999, this.cur);
    if (this.phase === 'aim') { this.phase = 'resolve'; this.quietTime = 0; }
  }
}
