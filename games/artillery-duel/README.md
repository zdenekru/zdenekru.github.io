# Artillery Duel

A turn-based pixel-art artillery game for 2–4 players (hot-seat and/or CPU
opponents). Plain HTML5 Canvas + JavaScript modules, no build step, no
external assets. Graphics and sounds are generated in code.

This folder is deployed with the site but is **unlisted**: nothing links to it,
it is excluded from the sitemap, carries `noindex`, and is skipped by the blog's
offline (PWA) cache. Anyone with the URL can still open it:
`https://zdenekru.github.io/games/artillery-duel/`

## Play / test locally

ES modules do not load from `file://`, so use a local web server:

```bash
bash tools/game-serve.sh          # then open http://127.0.0.1:8000/games/artillery-duel/
bash tools/game-test.sh           # headless logic tests (needs Chromium or Chrome)
```

The test page can also be opened in any browser:
`http://127.0.0.1:8000/games/artillery-duel/tests/` (the tests folder is not
deployed).

## Debugging

| URL parameter  | Effect |
| -------------- | ------ |
| `?debug=1`     | Debug overlay and cheat keys: `T` trajectory preview, `Y` game speed, `K` kill active unit, `L` refill ammo, `N` skip turn, `J` win round |
| `?seed=1234`   | Use a fixed map seed (also settable in the menu) |
| `?demo=1`      | Start a 4-CPU game immediately |
| `?warp=60`     | With `?demo=1`: fast-forward 60 s of game time |
| `?speed=4`     | Run the simulation faster |

`F3` toggles the overlay without cheats. In the browser console,
`ArtilleryDuel.game` is the live game object.

Testers can press **P → Bug report**. That copies a JSON report with the
version, seed, settings, browser, recent errors and the last ~120 game log lines.
The same map can be replayed by entering the seed in the menu. Uncaught errors
pop up an error dialog with the same report.

## Code map

| File | Purpose |
| ---- | ------- |
| `js/config.js`  | Constants, unit types, weapons, themes, defaults |
| `js/game.js`    | Rules and simulation (no DOM, runs headless) |
| `js/terrain.js` | Destructible pixel terrain and falling dirt |
| `js/ai.js`      | CPU players: simulate shots, pick the best, add error |
| `js/render.js`  | Canvas drawing, effects, HUD |
| `js/font.js`    | 5x7 bitmap font |
| `js/audio.js`   | WebAudio sound effects |
| `js/menu.js`    | Setup screen |
| `js/main.js`    | Main loop, input, pause, bug reports |
| `tests/`        | Headless logic tests |
