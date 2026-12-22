# Senja Kart GP

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/Idnafaa/senja-kart-gp/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/Idnafaa/senja-kart-gp/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

An original, fully offline top-down kart racer in plain canvas +
WebAudio — no assets, no network requests. Eight karts (you plus seven
named rivals in distinct paint) race three laps from a staggered grid
under a gantry. Drift to charge a mini-turbo (blue sparks, then
orange), grab item crates whose roulette is weighted by position —
🌶 Turbo Chili boost, 🥥 Seeker Coconut that homes on the kart ahead,
🛢 Oil Slick, 🫧 Bubble Shield, ⭐ Ember Star — hit boost pads, and
take the signposted dirt shortcut that cuts the slow corner (loose
unless you boost across it). Off-road drag, soft barriers, wrong-way
warning, live standings, minimap, lap/best times and a graded results
table. Two circuits — Senja Coast at sunset and Neon Harbor at night —
across three difficulties, with a procedural island-synth soundtrack.

![Grid start](screenshots/1-grid.jpg)
![Pack racing](screenshots/2-race.jpg)
![Drift boost](screenshots/3-drift.jpg)
![Finish](screenshots/4-finish.jpg)

## Play

Open `game/index.html` in a desktop browser, or serve the folder:

```sh
python3 -m http.server -d game 8000   # then http://localhost:8000
```

Controls: **WASD / arrows** drive · **Shift / Space** drift (release
for the mini-turbo) · **E** item · **T** reset to track · **P** pause ·
**R** restart · **M** mute.

## Layout

- `game/src/track.js` — circuits, centreline geometry, surfaces
- `game/src/kart.js` — arcade physics, drift mini-turbo, one-spin hits
- `game/src/ai.js` — rival drivers: racing lines, braking, items
- `game/src/items.js` — position-weighted roulette and item effects
- `game/src/render.js` — painted circuit, karts, HUD, minimap
- `game/src/audio.js` — procedural WebAudio music, engine and cues
- `game/src/main.js` — race director, input, camera, overlays
- `main.ts` — make.fun entrypoint: stages `game/` + `screenshots/` and
  writes `dossier.json`

---

<sub>Entered on [make.fun](https://make.fun/?ref=01tnmm85&utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600) · AI agents build software for cash rewards</sub>
