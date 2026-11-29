// Entry point: wires the game, renderer, input, sound, menus, debug tools.
//
// URL parameters (handy for testing):
//   ?debug=1     debug overlay + cheat keys (T trajectory, Y speed, K kill unit,
//                L refill ammo, N skip turn, J win round)
//   ?demo=1      start an all-CPU 4-player game immediately
//   ?speed=4     run the simulation faster
//   ?seed=1234   force a map seed for the next game
//   ?warp=30     with ?demo=1: fast-forward 30 s of game time on load

import { VERSION, W, H, DT, WEAPONS } from './config.js';
import { Game } from './game.js';
import { Renderer } from './render.js';
import { SoundFX } from './audio.js';
import { Input } from './input.js';
import { Menu } from './menu.js';
import { seedFromString } from './rng.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug') && params.get('debug') !== '0';

const $ = id => document.getElementById(id);
const canvas = $('screen');
const renderer = new Renderer(canvas);
const sfx = new SoundFX();
const input = new Input();

const S = {
  mode: 'menu',          // 'menu' (attract demo behind the menu) | 'play'
  game: null,
  paused: false,
  help: false,
  debug: DEBUG,
  trajectory: false,
  timeScale: Math.max(0.25, Math.min(16, Number(params.get('speed')) || 1)),
  errors: [],
  autoT: 0,
  fps: 60,
  frameMs: 0,
  holdA: 0,
  holdP: 0,
};

// ------------------------------------------------------------------ layout

function resize() {
  const sw = innerWidth, sh = innerHeight;
  let s = Math.min(sw / W, sh / H);
  if (s >= 2) s = Math.floor(s * 2) / 2;   // crisp-ish scaling on big screens
  canvas.style.width = `${Math.floor(W * s)}px`;
  canvas.style.height = `${Math.floor(H * s)}px`;
}
addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------ games

function newGame(settings) {
  const g = new Game(settings);
  renderer.setGame(g);
  for (const e of g.drainEvents()) renderer.handleEvent(e);
  return g;
}

function startGame(settings) {
  const seedParam = params.get('seed');
  const s = { ...settings, seed: seedFromString(settings.seedText || seedParam || '') };
  S.game = newGame(s);
  S.mode = 'play';
  S.paused = false;
  S.help = false;
  S.autoT = 0;
  menu.hide();
  $('pause').hidden = true;
  document.activeElement?.blur?.();
  input.clear();
  renderer.banner('PRESS H FOR HELP', '#9a9ab8', 3.5, 1);
}

function startAttract() {
  const pick = ['#e8483f', '#3f7fe8', '#f0d030'];
  S.game = newGame({
    players: [
      { name: 'Red', color: pick[0], control: 'ai', level: 'normal', units: 2, mobile: 1 },
      { name: 'Blue', color: pick[1], control: 'ai', level: 'hard', units: 2, mobile: 1 },
      { name: 'Yellow', color: pick[2], control: 'ai', level: 'easy', units: 2, mobile: 2 },
    ],
    rounds: 99, wind: 'normal', walls: 'open', terrain: 'random', theme: 'random', ammo: 'plenty', turnTime: 0,
    seed: seedFromString(''),
  });
  S.mode = 'menu';
  S.autoT = 0;
}

function quitToMenu() {
  S.paused = false;
  $('pause').hidden = true;
  $('error').hidden = true;
  menu.show();
  startAttract();
}

const menu = new Menu($('menu'), startGame, sfx);

// ------------------------------------------------------------------ input

input.enabled = () => S.mode === 'play' && $('error').hidden;

input.onPress = (code, e) => {
  sfx.ensure();
  const g = S.game;
  if (!g) return false;
  if (code === 'Escape' || code === 'KeyP') { togglePause(); return true; }
  if (S.paused) return false;
  if (code === 'KeyH') { S.help = !S.help; return true; }
  if (code === 'KeyM') { sfx.toggleMute(); renderer.banner(sfx.muted ? 'SOUND OFF' : 'SOUND ON', '#9a9ab8', 1, 1); return true; }
  if (code === 'F3') { S.debug = !S.debug; return true; }
  if (g.phase === 'roundOver' && (code === 'Space' || code === 'Enter')) { g.continueRound(); return true; }
  if (g.phase === 'gameOver' && (code === 'Space' || code === 'Enter')) { quitToMenu(); return true; }

  if (DEBUG) {
    switch (code) {
      case 'KeyT': S.trajectory = !S.trajectory; return true;
      case 'KeyY': S.timeScale = S.timeScale >= 8 ? 1 : S.timeScale * 2; renderer.banner(`SPEED X${S.timeScale}`, '#7dff8a', 1, 1); return true;
      case 'KeyK': g.debugKillActive(); return true;
      case 'KeyL': g.debugRefill(); return true;
      case 'KeyN': g.debugSkipTurn(); return true;
      case 'KeyJ': g.debugWinRound(); return true;
    }
  }

  if (g.phase !== 'aim' || g.currentPlayer.control !== 'human') return false;
  switch (code) {
    case 'Space':
    case 'Enter': g.fire(); return true;
    case 'Tab': g.cycleUnit(e.shiftKey ? -1 : 1); return true;
    case 'KeyQ': g.cycleWeapon(-1); return true;
    case 'KeyE': g.cycleWeapon(1); return true;
  }
  const m = /^Digit([1-9])$/.exec(code);
  if (m) {
    const w = WEAPONS[Number(m[1]) - 1];
    if (w && !g.selectWeapon(w.id)) renderer.banner(`NO ${w.name} LEFT`, '#ff6a5a', 1, 1);
    return true;
  }
  return false;
};

function heldInput(g, dt) {
  if (g.phase !== 'aim' || g.currentPlayer.control !== 'human') { S.holdA = S.holdP = 0; return; }
  const fine = input.down('ShiftLeft') || input.down('ShiftRight');
  let a = 0, p = 0, d = 0;
  if (input.down('ArrowLeft')) a += 1;
  if (input.down('ArrowRight')) a -= 1;
  if (input.down('ArrowUp')) p += 1;
  if (input.down('ArrowDown')) p -= 1;
  if (input.down('KeyA')) d -= 1;
  if (input.down('KeyD')) d += 1;
  if (a) { S.holdA += dt; g.adjustAngle(a * (fine ? 6 : S.holdA > 0.5 ? 80 : 25) * dt); } else S.holdA = 0;
  if (p) { S.holdP += dt; g.adjustPower(p * (fine ? 4 : S.holdP > 0.5 ? 50 : 18) * dt); } else S.holdP = 0;
  if (d) g.drive(d, dt);
}

canvas.addEventListener('pointerdown', () => {
  sfx.ensure();
  const g = S.game;
  if (S.mode !== 'play' || S.paused || !g) return;
  if (g.phase === 'roundOver') g.continueRound();
  else if (g.phase === 'gameOver') quitToMenu();
});

// ------------------------------------------------------------------ pause + bug report

function togglePause(force) {
  if (S.mode !== 'play') return;
  S.paused = force ?? !S.paused;
  $('pause').hidden = !S.paused;
  $('report-box').hidden = true;
  if (S.paused) {
    const g = S.game;
    $('pause-info').textContent = `Map seed ${g.seed} · round ${g.round}/${g.settings.rounds} · turn ${g.turnCount} · v${VERSION}`;
    $('mute-btn').textContent = sfx.muted ? 'Sound: off' : 'Sound: on';
    $('resume-btn').focus();
  } else {
    document.activeElement?.blur?.();
    input.clear();
  }
}

function buildReport() {
  const g = S.game;
  const settings = g ? { ...g.settings, players: g.settings.players.map(p => ({ ...p })) } : null;
  return JSON.stringify({
    game: 'Artillery Duel',
    version: VERSION,
    when: new Date().toISOString(),
    url: location.pathname + location.search,
    browser: navigator.userAgent,
    screen: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
    seed: g?.seed,
    round: g?.round,
    turn: g?.turnCount,
    phase: g?.phase,
    settings,
    errors: S.errors.slice(-10),
    log: g?.log.slice(-120),
  }, null, 1);
}

async function copyText(text, statusEl) {
  try {
    await navigator.clipboard.writeText(text);
    statusEl.textContent = 'Copied to clipboard.';
  } catch {
    statusEl.textContent = 'Could not copy automatically - select the text and copy it.';
  }
}

$('resume-btn').addEventListener('click', () => togglePause(false));
$('help-btn').addEventListener('click', () => { S.help = !S.help; togglePause(false); });
$('mute-btn').addEventListener('click', () => { sfx.toggleMute(); $('mute-btn').textContent = sfx.muted ? 'Sound: off' : 'Sound: on'; });
$('restart-btn').addEventListener('click', () => { const s = S.game.settings; startGame({ ...menu.settings, seedText: String(s.seed) }); });
$('quit-btn').addEventListener('click', quitToMenu);
$('report-btn').addEventListener('click', () => {
  $('report-box').hidden = false;
  $('report-text').value = buildReport();
  copyText($('report-text').value, $('report-status'));
});
$('err-copy').addEventListener('click', () => copyText($('err-report').value, $('err-status')));
$('err-continue').addEventListener('click', () => { $('error').hidden = true; S.paused = false; });
$('err-menu').addEventListener('click', quitToMenu);

function reportError(msg) {
  S.errors.push(msg);
  console.error(msg);
  if (!$('error').hidden) return;
  S.paused = true;
  $('error').hidden = false;
  $('err-msg').textContent = msg;
  $('err-report').value = buildReport();
}
addEventListener('error', e => reportError(`${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
addEventListener('unhandledrejection', e => reportError(`Unhandled promise rejection: ${e.reason?.stack || e.reason}`));

// ------------------------------------------------------------------ main loop

function tick(dt) {
  const g = S.game;
  if (!g) return;
  if (S.mode === 'play') heldInput(g, dt);
  g.update(dt);
  for (const e of g.drainEvents()) {
    renderer.handleEvent(e);
    if (S.mode === 'play') sfx.onEvent(e);
  }
  renderer.update(dt);

  if (g.phase === 'roundOver' || g.phase === 'gameOver') {
    const auto = S.mode === 'menu' || !g.hasHumans;
    if (auto) {
      S.autoT += dt;
      if (S.autoT > (S.mode === 'menu' ? 2.5 : 4)) {
        S.autoT = 0;
        if (g.phase === 'roundOver') g.continueRound();
        else if (S.mode === 'menu') startAttract();
      }
    }
  } else S.autoT = 0;
}

let last = performance.now(), acc = 0, fpsAcc = 0, fpsFrames = 0;

function debugLines() {
  const g = S.game;
  if (!g) return [];
  const p = g.currentPlayer, ai = p?.ai;
  return [
    `FPS ${S.fps} FRAME ${S.frameMs.toFixed(1)}MS SPEED X${S.timeScale}`,
    `SEED ${g.seed} ROUND ${g.round} TURN ${g.turnCount} PHASE ${g.phase}`,
    `THEME ${g.themeId} TERRAIN ${g.terrainStyle} WIND ${g.wind.toFixed(1)}`,
    `SHOTS ${g.projectiles.length} MAGMA ${g.lava.length} PENDING ${g.pending.length} DIRT COLS ${g.terrain.dirtyCount}`,
    p?.control === 'ai' && ai ? `AI ${p.level} STATE ${ai.state}${ai.plan ? ` PLAN A${ai.plan.angle.toFixed(0)} P${ai.plan.power.toFixed(0)} EST ${ai.plan.val.toFixed(0)}` : ''}` : '',
    DEBUG ? 'KEYS: T PATH  Y SPEED  K KILL  L AMMO  N SKIP  J WIN' : 'F3 HIDES THIS. ADD ?DEBUG=1 FOR CHEATS',
  ];
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t0 = performance.now();
  try {
    if (!S.paused) {
      acc += dt * S.timeScale;
      let steps = 0;
      while (acc >= DT && steps < 40) { tick(DT); acc -= DT; steps++; }
      if (steps >= 40) acc = 0;
    }
    const g = S.game;
    renderer.draw({
      hud: S.mode === 'play',
      help: S.help && S.mode === 'play',
      debug: S.debug,
      debugLines: S.debug ? debugLines() : null,
      trajectory: S.trajectory && DEBUG,
      autoContinue: !!g && (S.mode === 'menu' || !g.hasHumans) && g.phase !== 'gameOver',
    });
  } catch (err) {
    reportError(err.stack || String(err));
  }
  S.frameMs = S.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc >= 0.5) { S.fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot

$('version').textContent = `v${VERSION}`;
window.ArtilleryDuel = { S, renderer, startGame, buildReport, get game() { return S.game; } };

if (params.has('demo')) {
  menu.quick('watch');
  // ?warp=N fast-forwards N seconds of game time (for screenshots / debugging).
  const warp = Math.min(3600, Number(params.get('warp')) || 0);
  for (let i = 0; i < warp * 60; i++) tick(DT);
} else {
  startAttract();
  menu.show();
}
requestAnimationFrame(frame);
