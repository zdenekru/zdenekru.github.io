// Destructible pixel terrain. One byte per pixel for solidity and one for its
// palette colour. Loose dirt falls column by column after explosions.

import { hash2 } from './rng.js';

const STYLE_PARAMS = {
  hills: { base: 0.40, amp: 0.34, rough: 0.52, smooth: 3 },
  mountains: { base: 0.42, amp: 0.62, rough: 0.60, smooth: 1 },
  plains: { base: 0.30, amp: 0.14, rough: 0.48, smooth: 4 },
  canyon: { base: 0.50, amp: 0.26, rough: 0.55, smooth: 2, valley: 0.30 },
};

export class Terrain {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.mask = new Uint8Array(w * h);
    this.col = new Uint8Array(w * h);
    this.dirty = new Uint8Array(w);   // columns that may still have falling dirt
    this.pads = new Uint8Array(w);    // columns levelled for a unit at round start
    this.dirtyCount = 0;
    this.rMin = 0;                    // column range the renderer must redraw
    this.rMax = w - 1;
    this.version = 1;
  }

  solid(x, y) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || x >= this.w || y < 0) return false;
    if (y >= this.h) return true;
    return this.mask[y * this.w + x] === 1;
  }

  surfaceY(x) {
    x = Math.max(0, Math.min(this.w - 1, Math.round(x)));
    for (let y = 0; y < this.h; y++) if (this.mask[y * this.w + x]) return y;
    return this.h;
  }

  touch(x0, x1) {
    x0 = Math.max(0, Math.floor(x0));
    x1 = Math.min(this.w - 1, Math.ceil(x1));
    if (x1 < x0) return;
    if (x0 < this.rMin) this.rMin = x0;
    if (x1 > this.rMax) this.rMax = x1;
    this.version++;
  }

  markDirty(x0, x1) {
    x0 = Math.max(0, Math.floor(x0));
    x1 = Math.min(this.w - 1, Math.ceil(x1));
    for (let x = x0; x <= x1; x++) {
      if (!this.dirty[x]) { this.dirty[x] = 1; this.dirtyCount++; }
    }
    this.touch(x0, x1);
  }

  takeRenderRange() {
    if (this.rMax < this.rMin) return null;
    const r = [this.rMin, this.rMax];
    this.rMin = this.w;
    this.rMax = -1;
    return r;
  }

  generate(rng, style) {
    const P = STYLE_PARAMS[style] || STYLE_PARAMS.hills;
    const n = 1024;
    const pts = new Float64Array(n + 1);
    pts[0] = rng() * 2 - 1;
    pts[n] = rng() * 2 - 1;
    let step = n, scale = 1;
    while (step > 1) {
      const half = step >> 1;
      for (let i = half; i < n; i += step) {
        pts[i] = (pts[i - half] + pts[i + half]) / 2 + (rng() * 2 - 1) * scale;
      }
      scale *= P.rough;
      step = half;
    }
    let mx = 0;
    for (let i = 0; i <= n; i++) mx = Math.max(mx, Math.abs(pts[i]));
    if (mx > 0) for (let i = 0; i <= n; i++) pts[i] /= mx;

    let hts = new Float64Array(this.w);
    for (let x = 0; x < this.w; x++) {
      const f = x / (this.w - 1) * n;
      const i = Math.min(n - 1, Math.floor(f));
      const t = f - i;
      const v = pts[i] * (1 - t) + pts[i + 1] * t;
      let level = P.base + v * P.amp / 2;
      if (P.valley) {
        const d = (x - this.w / 2) / (this.w * 0.12);
        level -= P.valley * Math.exp(-d * d);
      }
      hts[x] = this.h * (1 - level);
    }
    for (let s = 0; s < P.smooth; s++) {
      const o = new Float64Array(this.w);
      for (let x = 0; x < this.w; x++) {
        let sum = 0, c = 0;
        for (let k = -3; k <= 3; k++) {
          const xx = x + k;
          if (xx >= 0 && xx < this.w) { sum += hts[xx]; c++; }
        }
        o[x] = sum / c;
      }
      hts = o;
    }

    this.mask.fill(0);
    this.col.fill(0);
    for (let x = 0; x < this.w; x++) {
      const top = Math.max(40, Math.min(this.h - 28, Math.round(hts[x])));
      for (let y = top; y < this.h; y++) this.mask[y * this.w + x] = 1;
      this.recolorColumn(x);
    }
    this.dirty.fill(0);
    this.dirtyCount = 0;
    this.rMin = 0;
    this.rMax = this.w - 1;
    this.version++;
  }

  colorFor(x, y, depth) {
    const n = hash2(x, y);
    if (depth < 2) return n < 0.7 ? 1 : 2;
    if (depth < 4) return n < 0.5 ? 2 : 3;
    let b = Math.floor((depth - 4) / 28 + (n - 0.5) * 0.7);
    if (b < 0) b = 0;
    if (b > 3) b = 3;
    return 3 + b;
  }

  recolorColumn(x) {
    let top = -1;
    for (let y = 0; y < this.h; y++) {
      const i = y * this.w + x;
      if (this.mask[i]) {
        if (top < 0) top = y;
        this.col[i] = this.colorFor(x, y, y - top);
      } else top = -1;
    }
  }

  // Level the ground under a unit so it starts on a flat pad.
  flatten(cx, hw) {
    cx = Math.round(cx);
    let sum = 0, c = 0;
    for (let x = cx - hw; x <= cx + hw; x++) {
      if (x < 0 || x >= this.w) continue;
      sum += this.surfaceY(x);
      c++;
    }
    const top = Math.round(sum / c);
    const RAMP = 8;
    for (let x = cx - hw - RAMP; x <= cx + hw + RAMP; x++) {
      if (x < 0 || x >= this.w) continue;
      const edge = Math.max(0, Math.abs(x - cx) - hw);   // 0 on the pad, 1..RAMP on the ramps
      if (edge > 0 && this.pads[x]) continue;             // never reshape another unit's pad
      if (edge === 0) this.pads[x] = 1;
      let colTop = top;
      if (edge > 0) {
        const t = edge / (RAMP + 1);
        colTop = Math.round(top + (this.surfaceY(x) - top) * t);
      }
      for (let y = 0; y < this.h; y++) this.mask[y * this.w + x] = y >= colTop ? 1 : 0;
      this.recolorColumn(x);
    }
    this.touch(cx - hw - RAMP, cx + hw + RAMP);
    return top;
  }

  carveCircle(cx, cy, r, scorch = true) {
    cx = Math.round(cx);
    cy = Math.round(cy);
    const r2 = r * r, ro = (r + 2) * (r + 2), R = Math.ceil(r) + 2;
    let removed = 0;
    for (let dy = -R; dy <= R; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= this.w) continue;
        const d2 = dx * dx + dy * dy;
        const i = y * this.w + x;
        if (d2 <= r2) {
          if (this.mask[i]) { this.mask[i] = 0; removed++; }
        } else if (scorch && d2 <= ro && this.mask[i] && hash2(x, y) < 0.6) {
          this.col[i] = 7;
        }
      }
    }
    this.markDirty(cx - R, cx + R);
    return removed;
  }

  // keepOut: [{x, y, r}] circles left empty (unit turrets).
  addCircle(cx, cy, r, keepOut = []) {
    cx = Math.round(cx);
    cy = Math.round(cy);
    const r2 = r * r, R = Math.ceil(r);
    for (let dy = -R; dy <= R; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= this.h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= this.w) continue;
        if (dx * dx + dy * dy > r2) continue;
        const i = y * this.w + x;
        if (this.mask[i]) continue;
        let blocked = false;
        for (const k of keepOut) {
          if ((x - k.x) * (x - k.x) + (y - k.y) * (y - k.y) <= k.r * k.r) { blocked = true; break; }
        }
        if (blocked) continue;
        this.mask[i] = 1;
        this.col[i] = hash2(x, y) < 0.6 ? 8 : 9;
      }
    }
    this.markDirty(cx - R, cx + R);
  }

  // Move unsupported dirt down by one pixel per step. Returns true if anything moved.
  settle(steps = 1) {
    if (!this.dirtyCount) return false;
    const w = this.w, h = this.h, mask = this.mask, col = this.col;
    let any = false, x0 = w, x1 = -1;
    for (let x = 0; x < w; x++) {
      if (!this.dirty[x]) continue;
      let movedCol = false;
      for (let s = 0; s < steps; s++) {
        let moved = false;
        for (let y = h - 2; y >= 0; y--) {
          const i = y * w + x;
          if (mask[i] && !mask[i + w]) {
            mask[i + w] = 1;
            col[i + w] = col[i];
            mask[i] = 0;
            moved = true;
          }
        }
        if (!moved) break;
        movedCol = true;
      }
      if (movedCol) {
        any = true;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      } else {
        this.dirty[x] = 0;
        this.dirtyCount--;
      }
    }
    if (any) this.touch(x0, x1);
    return any;
  }

  // Outward surface normal estimated from nearby solid pixels.
  normalAt(x, y) {
    let nx = 0, ny = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy > 9) continue;
        if (this.solid(x + dx, y + dy)) { nx -= dx; ny -= dy; }
      }
    }
    const l = Math.hypot(nx, ny);
    if (l < 1e-6) return { x: 0, y: -1 };
    return { x: nx / l, y: ny / l };
  }
}
