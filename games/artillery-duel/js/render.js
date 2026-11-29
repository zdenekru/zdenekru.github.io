// Canvas renderer: pixel-art background, terrain, units, effects and HUD.
// Purely visual - it reads game state and reacts to game events.

import { W, H, THEMES, WEAPONS, WEAPON_BY_ID } from './config.js';
import { drawText, drawTextCentered, textWidth } from './font.js';
import { makeRng } from './rng.js';

const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

export function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export function mix(hex, other, t) {
  const a = hexToRgb(hex), b = hexToRgb(other);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
function lerpRgb(a, b, t) { return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t)); }

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function fillCircle(ctx, cx, cy, r) {
  cx = Math.round(cx);
  cy = Math.round(cy);
  const R = Math.max(0, Math.round(r));
  for (let dy = -R; dy <= R; dy++) {
    const hw = Math.floor(Math.sqrt(R * R - dy * dy));
    ctx.fillRect(cx - hw, cy + dy, hw * 2 + 1, 1);
  }
}

const EXPLOSION_COLORS = ['#ffffff', '#fff3a0', '#ffc040', '#ff7a20', '#c83018'];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = makeCanvas(W, H);
    this.terr = makeCanvas(W, H);
    this.tctx = this.terr.getContext('2d');
    this.timg = this.tctx.createImageData(W, H);
    this.spriteCache = new Map();
    this.game = null;
    this.reset();
  }

  reset() {
    this.effects = [];
    this.particles = [];
    this.floaters = [];
    this.banners = [];
    this.shake = 0;
    this.time = 0;
    this.terrainRef = null;
  }

  setGame(g) {
    this.game = g;
    this.reset();
  }

  // ------------------------------------------------------------ terrain + sky

  syncTerrain() {
    const g = this.game, t = g.terrain;
    if (t !== this.terrainRef) {
      this.terrainRef = t;
      const th = THEMES[g.themeId];
      this.theme = th;
      this.palette = [[0, 0, 0], ...th.surface.map(hexToRgb), ...th.dirt.map(hexToRgb), hexToRgb(th.scorch), ...th.mud.map(hexToRgb)];
      this.buildBackground(th, g.roundSeed);
      t.rMin = 0;
      t.rMax = W - 1;
    }
    const range = t.takeRenderRange();
    if (!range) return;
    const [x0, x1] = range;
    const d = this.timg.data, mask = t.mask, col = t.col, pal = this.palette;
    for (let y = 0; y < H; y++) {
      let i = y * W + x0;
      for (let x = x0; x <= x1; x++, i++) {
        const o = i * 4;
        if (mask[i]) {
          const c = pal[col[i]];
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
        } else d[o + 3] = 0;
      }
    }
    this.tctx.putImageData(this.timg, 0, 0, x0, 0, x1 - x0 + 1, H);
  }

  buildBackground(th, seed) {
    const ctx = this.bg.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    const stops = th.sky.map(hexToRgb);
    const L = 8;
    const levels = [];
    for (let i = 0; i < L; i++) {
      const t = i / (L - 1) * (stops.length - 1);
      const k = Math.min(stops.length - 2, Math.floor(t));
      levels.push(lerpRgb(stops[k], stops[k + 1], t - k));
    }
    for (let y = 0; y < H; y++) {
      const t = Math.min(1, y / (H * 0.85)) * (L - 1);
      const b = Math.floor(t), f = t - b;
      for (let x = 0; x < W; x++) {
        const c = levels[f * 16 > BAYER[y & 3][x & 3] ? Math.min(b + 1, L - 1) : b];
        const o = (y * W + x) * 4;
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
    }
    const rng = makeRng(seed || 1);
    for (let i = 0; i < th.stars; i++) {
      const x = Math.floor(rng() * W), y = Math.floor(rng() * H * 0.55);
      const v = rng() < 0.2 ? 255 : 150 + Math.floor(rng() * 80);
      const o = (y * W + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = v;
    }
    // Two layers of distant hills.
    const layers = [[th.far, 0.42, 38], [th.near, 0.55, 30]];
    for (const [hex, base, amp] of layers) {
      const c = hexToRgb(hex);
      const ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
      for (let x = 0; x < W; x++) {
        const top = Math.round(H * base - amp * (0.5 * Math.sin(x * 0.011 + ph[0]) + 0.3 * Math.sin(x * 0.027 + ph[1]) + 0.2 * Math.sin(x * 0.061 + ph[2])));
        for (let y = Math.max(0, top); y < H; y++) {
          const o = (y * W + x) * 4;
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2];
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ------------------------------------------------------------ events

  banner(text, color = '#ffffff', dur = 1.6, scale = 2) {
    this.banners = this.banners.filter(b => b.scale !== scale);
    this.banners.push({ text, color, t: 0, dur, scale });
  }

  handleEvent(e) {
    const g = this.game;
    switch (e.type) {
      case 'roundStart':
        this.effects = [];
        this.particles = [];
        this.floaters = [];
        this.banner(`ROUND ${e.round}`, '#ffd24a', 1.8, 3);
        break;
      case 'turn':
        this.banner(`${e.player.name}'S TURN`, e.player.color, 1.3, 2);
        break;
      case 'fire': {
        const col = e.weapon.color;
        for (let i = 0; i < 8; i++) {
          this.particles.push({ x: e.x, y: e.y, vx: (Math.random() - 0.5) * 60, vy: (Math.random() - 0.8) * 60, life: 0.25 + Math.random() * 0.2, color: i < 3 ? '#ffffff' : col, kind: 'spark' });
        }
        this.effects.push({ kind: 'flash', x: e.x, y: e.y, r: 3, t: 0, dur: 0.08 });
        break;
      }
      case 'explosion': {
        const big = e.kind === 'mega';
        this.effects.push({ kind: 'blast', x: e.x, y: e.y, r: e.r, t: 0, dur: big ? 0.9 : 0.5 });
        this.shake = Math.max(this.shake, Math.min(10, e.r / 4));
        const n = Math.min(60, Math.round(e.r * 1.6));
        const dirt = this.theme ? this.theme.dirt : ['#885533'];
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2, s = 40 + Math.random() * e.r * 6;
          this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 0.6 + Math.random() * 0.8, color: Math.random() < 0.3 ? '#ffb040' : dirt[i % 2], kind: 'debris' });
        }
        for (let i = 0; i < Math.min(14, e.r / 2); i++) {
          this.particles.push({ x: e.x + (Math.random() - 0.5) * e.r, y: e.y + (Math.random() - 0.5) * e.r, vx: (Math.random() - 0.5) * 10, vy: -10 - Math.random() * 20, life: 1 + Math.random() * 1.2, color: '#6a6a72', kind: 'smoke' });
        }
        break;
      }
      case 'dirt':
        this.effects.push({ kind: 'ring', x: e.x, y: e.y, r: e.r, t: 0, dur: 0.35 });
        break;
      case 'bounce':
        for (let i = 0; i < 5; i++) this.particles.push({ x: e.x, y: e.y, vx: (Math.random() - 0.5) * 80, vy: -Math.random() * 60, life: 0.3, color: '#9cff6a', kind: 'spark' });
        break;
      case 'split':
        this.effects.push({ kind: 'flash', x: e.x, y: e.y, r: 4, t: 0, dur: 0.12 });
        break;
      case 'damage': {
        const u = e.unit;
        u.flashT = 0.25;
        const amt = Math.round(e.amount);
        if (amt >= 1) this.floaters.push({ x: u.x, y: u.y - u.def.h - 8, text: `-${amt}`, color: '#ff6a5a', t: 0, dur: 1.1 });
        break;
      }
      case 'destroyed': {
        const u = e.unit, p = g.players[u.player];
        this.floaters.push({ x: u.x, y: u.y - u.def.h - 16, text: 'DESTROYED', color: p.color, t: 0, dur: 1.6 });
        break;
      }
      case 'land':
        if (e.dist > 8) {
          for (let i = 0; i < 6; i++) this.particles.push({ x: e.unit.x + (Math.random() - 0.5) * 10, y: e.unit.y - 1, vx: (Math.random() - 0.5) * 40, vy: -Math.random() * 30, life: 0.5, color: '#9a9aa0', kind: 'smoke' });
        }
        break;
      case 'timeout':
        this.banner('TIME UP!', '#ff6a5a', 1.2, 2);
        break;
      case 'roundOver':
        this.banners = [];   // the standings panel takes over
        break;
    }
  }

  update(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 18);
    for (const e of this.effects) e.t += dt;
    this.effects = this.effects.filter(e => e.t < e.dur);
    const t = this.game?.terrain;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.kind === 'smoke') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        continue;
      }
      p.vy += 200 * dt;
      const nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
      if (p.kind === 'debris' && t && t.solid(nx, ny)) { p.vx *= 0.3; p.vy = 0; p.life = Math.min(p.life, 0.3); }
      else { p.x = nx; p.y = ny; }
    }
    this.particles = this.particles.filter(p => p.life > 0 && p.y < H + 10);
    if (this.particles.length > 600) this.particles.splice(0, this.particles.length - 600);
    for (const f of this.floaters) { f.t += dt; f.y -= dt * 14; }
    this.floaters = this.floaters.filter(f => f.t < f.dur);
    for (const b of this.banners) b.t += dt;
    this.banners = this.banners.filter(b => b.t < b.dur);
    if (this.game) for (const u of this.game.units) if (u.flashT > 0) u.flashT -= dt;
  }

  // ------------------------------------------------------------ units

  sprite(def, color, mode) {
    const key = `${def.id}|${color}|${mode}`;
    let c = this.spriteCache.get(key);
    if (c) return c;
    c = makeCanvas(def.w, def.h);
    const ctx = c.getContext('2d');
    let pal;
    if (mode === 'wreck') pal = { a: '#5a5a5e', b: '#444448', c: '#2e2e32', k: '#18181c', t: '#333338', s: '#3d3d42' };
    else if (mode === 'flash') pal = { a: '#ffffff', b: '#ffffff', c: '#e0e0e0', k: '#16161e', t: '#ffffff', s: '#ffffff' };
    else pal = { a: mix(color, '#ffffff', 0.38), b: color, c: mix(color, '#000000', 0.42), k: '#16161e', t: '#5e5e6c', s: '#80808c' };
    def.sprite.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === '.') continue;
        ctx.fillStyle = pal[ch];
        ctx.fillRect(x, y, 1, 1);
      }
    });
    this.spriteCache.set(key, c);
    return c;
  }

  drawUnit(ctx, u, isActive) {
    const g = this.game, def = u.def, p = g.players[u.player];
    const left = u.x - (def.w - 1) / 2, top = u.y - def.h;
    if (u.alive) {
      const px = u.x, py = u.y - def.pivotY, rad = u.angle * Math.PI / 180;
      ctx.fillStyle = mix(p.color, '#000000', 0.55);
      for (let i = 1; i <= def.barrel; i++) {
        ctx.fillRect(Math.round(px + Math.cos(rad) * i), Math.round(py - Math.sin(rad) * i), 1, 1);
      }
      ctx.fillStyle = '#e8e8f0';
      ctx.fillRect(Math.round(px + Math.cos(rad) * def.barrel), Math.round(py - Math.sin(rad) * def.barrel), 1, 1);
    }
    const mode = !u.alive ? 'wreck' : (u.flashT > 0 && Math.floor(this.time * 30) % 2 === 0 ? 'flash' : 'normal');
    ctx.drawImage(this.sprite(def, p.color, mode), left, top);
    if (!u.alive) {
      if (Math.random() < 0.05) this.particles.push({ x: u.x + (Math.random() - 0.5) * 6, y: top, vx: 2, vy: -12, life: 1.2, color: '#4a4a50', kind: 'smoke' });
      return;
    }
    // Health bar.
    const bw = def.w + 2, bx = left - 1, by = top - 4;
    ctx.fillStyle = '#000000';
    ctx.fillRect(bx, by, bw, 3);
    const frac = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = frac > 0.6 ? '#4ee05a' : frac > 0.3 ? '#f0d030' : '#ff4a3a';
    ctx.fillRect(bx + 1, by + 1, Math.max(1, Math.round((bw - 2) * frac)), 1);
    if (isActive && Math.floor(this.time * 3) % 2 === 0) {
      ctx.fillStyle = '#ffffff';
      const ay = by - 6;
      ctx.fillRect(u.x - 2, ay, 5, 1);
      ctx.fillRect(u.x - 1, ay + 1, 3, 1);
      ctx.fillRect(u.x, ay + 2, 1, 1);
    }
  }

  // ------------------------------------------------------------ draw

  draw(view = {}) {
    const ctx = this.ctx, g = this.game;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    if (!g) return;
    this.syncTerrain();

    ctx.save();
    if (this.shake > 0.3) ctx.translate(Math.round((Math.random() * 2 - 1) * this.shake), Math.round((Math.random() * 2 - 1) * this.shake));
    ctx.drawImage(this.bg, 0, 0);
    ctx.drawImage(this.terr, 0, 0);

    const active = g.phase === 'aim' ? g.activeUnit : null;
    for (const u of g.units) if (!u.alive) this.drawUnit(ctx, u, false);
    for (const u of g.units) if (u.alive) this.drawUnit(ctx, u, u === active);

    if (view.trajectory && active) this.drawTrajectory(ctx, g, active);
    if (view.debug) this.drawAIPlan(ctx, g);

    // Magma
    for (const l of g.lava) {
      const f = (Math.floor(this.time * 20) + Math.round(l.x * 7 + l.y * 3)) % 3;
      ctx.fillStyle = f === 0 ? '#ffe070' : f === 1 ? '#ffa020' : '#ff4a10';
      ctx.fillRect(Math.round(l.x), Math.round(l.y), 1, 1);
    }

    // Projectiles and trails
    for (const p of g.projectiles) {
      const tr = p.trail, n = tr.length / 2;
      for (let i = 0; i < n; i++) {
        ctx.globalAlpha = (i + 1) / (n + 1) * 0.7;
        ctx.fillStyle = p.weapon.color;
        ctx.fillRect(Math.round(tr[i * 2]), Math.round(tr[i * 2 + 1]), 1, 1);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = p.weapon.color;
      const s = p.weapon.id === 'megaton' ? 3 : 2;
      ctx.fillRect(Math.round(p.x) - (s >> 1), Math.round(p.y) - (s >> 1), s, s);
      if (p.y < 14) {
        const x = Math.max(4, Math.min(W - 8, Math.round(p.x)));
        drawText(ctx, '↑', x - 2, 15, p.weapon.color);
        drawText(ctx, String(Math.round(-p.y)), x + 5, 15, '#ffffff');
      }
    }

    // Effects
    for (const e of this.effects) {
      const p = e.t / e.dur;
      if (e.kind === 'blast') {
        const grow = Math.min(1, p / 0.25);
        const R = e.r * grow;
        const ci = Math.min(EXPLOSION_COLORS.length - 1, Math.floor(p * EXPLOSION_COLORS.length));
        ctx.globalAlpha = p > 0.6 ? 1 - (p - 0.6) / 0.4 : 1;
        ctx.fillStyle = EXPLOSION_COLORS[Math.min(EXPLOSION_COLORS.length - 1, ci + 1)];
        fillCircle(ctx, e.x, e.y, R);
        ctx.fillStyle = EXPLOSION_COLORS[ci];
        fillCircle(ctx, e.x, e.y, R * 0.6);
        ctx.globalAlpha = 1;
      } else if (e.kind === 'flash') {
        ctx.fillStyle = '#ffffff';
        fillCircle(ctx, e.x, e.y, e.r * (1 - p));
      } else if (e.kind === 'ring') {
        ctx.fillStyle = 'rgba(160,110,60,' + (1 - p) + ')';
        const R = e.r * (0.6 + p * 0.6);
        for (let a = 0; a < 48; a++) {
          const ang = a / 48 * Math.PI * 2;
          ctx.fillRect(Math.round(e.x + Math.cos(ang) * R), Math.round(e.y + Math.sin(ang) * R), 1, 1);
        }
      }
    }

    for (const p of this.particles) {
      if (p.kind === 'smoke') {
        ctx.globalAlpha = Math.min(0.6, p.life * 0.5);
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), 2, 2);
      } else {
        ctx.globalAlpha = 1;
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), 1, 1);
      }
    }
    ctx.globalAlpha = 1;

    for (const f of this.floaters) {
      drawTextCentered(ctx, f.text, f.x, Math.round(f.y), f.color, 1, '#000000');
    }
    ctx.restore();

    if (view.hud !== false) {
      this.drawHUD(ctx, g, view);
      this.drawPlayerBar(ctx, g);
    }
    for (const b of this.banners) {
      const a = b.t < 0.15 ? b.t / 0.15 : b.t > b.dur - 0.3 ? (b.dur - b.t) / 0.3 : 1;
      ctx.globalAlpha = Math.max(0, a);
      drawTextCentered(ctx, b.text, W / 2, b.scale === 3 ? 70 : b.scale === 2 ? 100 : 124, b.color, b.scale, '#000000');
    }
    ctx.globalAlpha = 1;

    if (g.phase === 'roundOver' || g.phase === 'gameOver') this.drawStandings(ctx, g, view);
    if (view.help) this.drawHelp(ctx);
    if (view.debug) this.drawDebug(ctx, view.debugLines || []);
  }

  drawTrajectory(ctx, g, u) {
    const hit = g.traceShot(u, u.angle, u.power, g.wind, true);
    if (!hit || !hit.path) return;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    const path = hit.path;
    for (let i = 0; i < path.length; i += 6) ctx.fillRect(Math.round(path[i]), Math.round(path[i + 1]), 1, 1);
    if (hit.type !== 'none' && hit.type !== 'out') {
      ctx.fillStyle = '#ff4040';
      ctx.fillRect(Math.round(hit.x) - 2, Math.round(hit.y), 5, 1);
      ctx.fillRect(Math.round(hit.x), Math.round(hit.y) - 2, 1, 5);
    }
  }

  drawAIPlan(ctx, g) {
    const p = g.currentPlayer;
    if (!p?.ai?.plan || g.phase !== 'aim') return;
    const pl = p.ai.plan;
    ctx.fillStyle = '#00ff88';
    ctx.fillRect(Math.round(pl.x) - 3, Math.round(pl.y), 7, 1);
    ctx.fillRect(Math.round(pl.x), Math.round(pl.y) - 3, 1, 7);
  }

  drawHUD(ctx, g, view) {
    const p = g.currentPlayer, u = g.activeUnit;
    ctx.fillStyle = 'rgba(6,6,14,0.78)';
    ctx.fillRect(0, 0, W, 13);
    if (!p || !u) return;
    drawText(ctx, p.name.slice(0, 10), 4, 3, p.color);
    drawText(ctx, `${u.def.name} ${Math.ceil(u.hp)}`, 70, 3, '#e8e8f0');
    if (u.def.mobile) drawText(ctx, `FUEL ${u.fuel}`, 130, 3, u.fuel > 0 ? '#9ad0ff' : '#666677');
    else drawText(ctx, 'FIXED', 130, 3, '#777788');
    drawText(ctx, `ANG ${String(Math.round(u.angle)).padStart(3, '0')}`, 180, 3, '#e8e8f0');
    drawText(ctx, `PWR ${String(Math.round(u.power)).padStart(3, '0')}`, 230, 3, '#e8e8f0');
    ctx.fillStyle = '#000000';
    ctx.fillRect(276, 3, 42, 7);
    ctx.fillStyle = mix('#3a8f3a', '#ff4030', u.power / 100);
    ctx.fillRect(277, 4, Math.round(40 * u.power / 100), 5);

    const w = WEAPON_BY_ID[p.weapon];
    const idx = WEAPONS.indexOf(w) + 1;
    const cnt = p.inv[w.id] === Infinity ? '' : ` ${p.inv[w.id]}`;
    drawText(ctx, `${idx} ${w.name}${cnt}`, 326, 3, w.color);

    const wind = g.wind, aw = Math.abs(Math.round(wind));
    drawText(ctx, 'WIND', 436, 3, '#9a9ab8');
    const arrows = aw === 0 ? '-' : (wind < 0 ? '←' : '→').repeat(aw > 45 ? 3 : aw > 20 ? 2 : 1);
    drawText(ctx, wind < 0 ? `${arrows}${aw}` : `${aw}${arrows}`, 464, 3, aw > 45 ? '#ff8a5a' : '#e8e8f0');

    if (g.settings.turnTime > 0 && g.phase === 'aim' && p.control === 'human') {
      const t = Math.max(0, Math.ceil(g.turnTimer));
      drawText(ctx, `T ${t}`, 522, 3, t <= 5 ? '#ff4a3a' : '#e8e8f0');
    }
    const rt = `ROUND ${g.round}/${g.settings.rounds}`;
    drawText(ctx, rt, W - 4 - textWidth(rt), 3, '#9a9ab8');

    if (p.control === 'ai' && g.phase === 'aim') {
      const dots = '.'.repeat(1 + Math.floor(this.time * 3) % 3);
      drawText(ctx, `CPU THINKING${dots}`, 4, 17, '#ffffff', 1, '#000000');
    }
  }

  drawPlayerBar(ctx, g) {
    ctx.fillStyle = 'rgba(6,6,14,0.70)';
    ctx.fillRect(0, H - 10, W, 10);
    const n = g.players.length, slot = W / n;
    g.players.forEach((p, i) => {
      const x = Math.round(i * slot) + 4;
      const alive = p.units.filter(u => u.alive).length;
      const isCur = i === g.cur && (g.phase === 'aim' || g.phase === 'resolve');
      if (isCur) drawText(ctx, '>', x, H - 8, '#ffffff');
      ctx.fillStyle = p.color;
      ctx.fillRect(x + 7, H - 7, 5, 5);
      const col = alive ? '#e8e8f0' : '#55556a';
      drawText(ctx, `${p.name.slice(0, 9)} ${alive}/${p.units.length} W${p.roundWins}`, x + 15, H - 8, col);
    });
  }

  panel(ctx, x, y, w, h) {
    ctx.fillStyle = 'rgba(8,8,18,0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#3a3a5a';
    ctx.fillRect(x, y, w, 1);
    ctx.fillRect(x, y + h - 1, w, 1);
    ctx.fillRect(x, y, 1, h);
    ctx.fillRect(x + w - 1, y, 1, h);
  }

  drawStandings(ctx, g, view) {
    const final = g.phase === 'gameOver';
    const list = final ? g.standings : g.computeStandings();
    const w = 380, h = 74 + list.length * 12, x = (W - w) / 2, y = 90;
    this.panel(ctx, x, y, w, h);
    let title;
    if (final) title = list[0].roundWins > (list[1]?.roundWins ?? -1) ? `${list[0].name} WINS THE GAME!` : 'THE GAME IS A DRAW';
    else title = g.roundWinner ? `ROUND ${g.round}: ${g.roundWinner.name} WINS` : `ROUND ${g.round}: DRAW`;
    drawTextCentered(ctx, title, W / 2, y + 10, final ? '#ffd24a' : '#ffffff', textWidth(title, 2) < w - 16 ? 2 : 1, '#000000');
    const cols = [x + 16, x + 170, x + 230, x + 290];
    const hy = y + 36;
    drawText(ctx, 'PLAYER', cols[0], hy, '#9a9ab8');
    drawText(ctx, 'WINS', cols[1], hy, '#9a9ab8');
    drawText(ctx, 'KILLS', cols[2], hy, '#9a9ab8');
    drawText(ctx, 'DAMAGE', cols[3], hy, '#9a9ab8');
    list.forEach((p, i) => {
      const ry = hy + 14 + i * 12;
      ctx.fillStyle = p.color;
      ctx.fillRect(cols[0], ry + 1, 5, 5);
      drawText(ctx, p.name, cols[0] + 9, ry, '#ffffff');
      drawText(ctx, String(p.roundWins), cols[1], ry, '#ffffff');
      drawText(ctx, String(p.kills), cols[2], ry, '#ffffff');
      drawText(ctx, String(Math.round(p.damage)), cols[3], ry, '#ffffff');
    });
    if (Math.floor(this.time * 2) % 2 === 0) {
      const msg = view.autoContinue ? 'PLEASE WAIT...' : final ? 'PRESS SPACE FOR MENU' : 'PRESS SPACE FOR NEXT ROUND';
      drawTextCentered(ctx, msg, W / 2, y + h - 12, '#ffd24a');
    }
  }

  drawHelp(ctx) {
    const lines = [
      ['LEFT / RIGHT', 'AIM (HOLD SHIFT = FINE)'],
      ['UP / DOWN', 'POWER'],
      ['SPACE / ENTER', 'FIRE'],
      ['A / D', 'DRIVE (ROVERS, USES FUEL)'],
      ['TAB', 'NEXT UNIT'],
      ['Q / E  OR  1-9', 'CHOOSE WEAPON'],
      ['P / ESC', 'PAUSE + BUG REPORT'],
      ['M', 'SOUND ON/OFF'],
      ['H', 'THIS HELP'],
    ];
    const w = 430, h = 40 + lines.length * 11 + 16 + WEAPONS.length * 10, x = (W - w) / 2, y = 22;
    this.panel(ctx, x, y, w, h);
    drawTextCentered(ctx, 'CONTROLS', W / 2, y + 8, '#ffd24a');
    lines.forEach(([k, v], i) => {
      drawText(ctx, k, x + 14, y + 24 + i * 11, '#ffffff');
      drawText(ctx, v, x + 120, y + 24 + i * 11, '#9a9ab8');
    });
    const wy = y + 30 + lines.length * 11;
    drawText(ctx, 'WEAPONS', x + 14, wy, '#ffd24a');
    WEAPONS.forEach((wp, i) => {
      drawText(ctx, `${i + 1} ${wp.name}`, x + 14, wy + 12 + i * 10, wp.color);
      drawText(ctx, wp.desc, x + 100, wy + 12 + i * 10, '#9a9ab8');
    });
  }

  drawDebug(ctx, lines) {
    lines.forEach((l, i) => drawText(ctx, l, 4, 28 + i * 9, '#7dff8a', 1, '#000000'));
  }
}
