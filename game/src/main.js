// Senja Kart GP — race director.
//
// Owns the game state (title, countdown, racing, paused, finished),
// keyboard input, the follow camera, particles, place/lap bookkeeping
// and the DOM overlays, and wires track, kart, AI, items, render and
// audio together. Fully offline: no assets, no network — everything is
// drawn on canvas or synthesized with WebAudio.

import { TRACKS, buildTrack, seededRng, SAMPLES } from './track.js';
import { makeKart, stepKart, collideKarts } from './kart.js';
import { makeDriver, driveAI } from './ai.js';
import { makeItemState, stepCrates, stepItems, useItem, ITEMS } from './items.js';
import {
  VIEW, paintTrack, drawKart, drawCrate, drawBoostPad, drawSlick,
  drawCoconut, drawHUD, ordinal, fmtTime,
} from './render.js';
import { initAudio, setMuted, engine, sfx } from './audio.js';

const LAPS = 3;
const DIFFICULTY_SKILL = [0.87, 0.93, 0.985];   // chill / grand prix / legend
const canvas = document.getElementById('race');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');
const shotMode = new URLSearchParams(location.search).get('shot');

const game = {
  phase: 'title',          // title | countdown | race | finished | paused
  trackDef: TRACKS[0],
  difficulty: 1,
  track: null,
  trackCanvas: null,
  karts: [],
  drivers: [],
  items: makeItemState(),
  time: 0,
  countdown: 0,
  countShown: 4,
  message: '',
  subMessage: '',
  messageUntil: 0,
  camera: { x: 1300, y: 900, zoom: 0.62 },
  particles: [],
  muted: false,
  finishDelay: 0,
  seed: 20261222,
};
const player = () => game.karts[0];

// (Re)build a race on a circuit: fresh track paint, eight karts on the
// grid with difficulty-scaled rival skill, fresh item state.
function buildRace(trackDef, seed = game.seed) {
  game.trackDef = trackDef;
  game.track = buildTrack(trackDef);
  game.trackCanvas = paintTrack(game.track);
  game.items = makeItemState();
  game.particles = [];
  game.time = 0;
  const rng = seededRng(seed);
  const skillBase = DIFFICULTY_SKILL[game.difficulty];
  game.karts = game.track.grid.map((slot, i) => {
    const skill = i === 0 ? 1 : skillBase * (0.97 + rng() * 0.055) - i * 0.004;
    const kart = makeKart(i, slot, skill);
    kart.padCooldown = 0;
    return kart;
  });
  game.drivers = game.karts.map((kart) => makeDriver(kart, rng));
  // The player's autopilot (screenshot staging + tests) drives clean.
  game.drivers[0].lane = 0;
  game.drivers[0].aggression = 1.15;
  updatePlaces();
  game.camera = { x: player().x, y: player().y, zoom: 0.8 };
}

function updatePlaces() {
  [...game.karts]
    .sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    })
    .forEach((kart, i) => { kart.place = i + 1; });
}

function announce(message, sub = '', seconds = 2.2) {
  game.message = message;
  game.subMessage = sub;
  game.messageUntil = game.time + seconds;
}

// ------------------------------------------------------------------- input
const heldKeys = new Set();
const SCROLL_KEYS = ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '];

addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (SCROLL_KEYS.includes(key)) event.preventDefault();
  if (event.repeat) return;
  heldKeys.add(key);
  initAudio();
  if (key === 'm') game.muted = setMuted(!game.muted);

  if (game.phase === 'title' || game.phase === 'finished') {
    if (key === '1') selectTrack(0);
    else if (key === '2') selectTrack(1);
    else if (key === 'enter' || key === ' ') startCountdown();
  } else if (game.phase === 'race' || game.phase === 'countdown') {
    if (key === 'p' || key === 'escape') pauseRace(true);
    else if (key === 'r') startCountdown();
    else if (key === 't') resetToTrack(player());
    else if ((key === 'e' || key === 'control') && game.phase === 'race') {
      const events = [];
      if (useItem(game.items, game.karts, player(), events)) handleEvents(events);
    }
  } else if (game.phase === 'paused') {
    if (key === 'p' || key === 'escape' || key === 'enter') pauseRace(false);
    else if (key === 'r') startCountdown();
  }
});
addEventListener('keyup', (event) => heldKeys.delete(event.key.toLowerCase()));
addEventListener('pointerdown', () => initAudio(), { once: true });

function playerInput() {
  const held = (...names) => names.some((name) => heldKeys.has(name));
  return {
    throttle: held('arrowup', 'w') ? 1 : held('arrowdown', 's') ? -1 : 0,
    steer: (held('arrowright', 'd') ? 1 : 0) - (held('arrowleft', 'a') ? 1 : 0),
    drift: held('shift', ' '),
  };
}

// T key: put a beached kart back on the centreline, facing forward.
function resetToTrack(kart) {
  const c = game.track.line[kart.lastIdx];
  kart.x = c.x;
  kart.y = c.y;
  kart.angle = Math.atan2(c.ty, c.tx);
  kart.vx = 0;
  kart.vy = 0;
  kart.spinTime = 0;
  kart.drifting = false;
  burst(kart.x, kart.y, '#ffffff', 14, 160);
}

// -------------------------------------------------------------- simulation
function stepRace(dt, autopilotPlayer = false) {
  const events = [];
  game.time += dt;
  const race = {
    track: game.track, karts: game.karts, items: game.items, time: game.time,
  };

  for (const kart of game.karts) {
    let input = kart.isPlayer && !autopilotPlayer
      ? playerInput()
      : driveAI(game.drivers[kart.index], race, dt, events);
    if (game.phase === 'countdown') input = { throttle: 0, steer: 0, drift: false };
    for (const type of stepKart(game.track, kart, input, dt, game.time)) {
      events.push({ type, kart });
    }
    if (kart.padCooldown > 0) kart.padCooldown -= dt;
    checkBoostPads(kart, events);
    emitKartParticles(kart, dt);
  }

  collideKarts(game.karts, events);
  stepCrates(game.track, game.karts, dt, events);
  stepItems(game.items, game.karts, dt, events);
  updatePlaces();
  checkFinishes(events);
  handleEvents(events);
  stepParticles(dt);

  if (game.time > game.messageUntil && game.phase === 'race') {
    game.message = '';
    game.subMessage = '';
  }
  if (player().wrongWay && game.phase === 'race') {
    game.message = 'WRONG WAY!';
    game.subMessage = 'turn around — or press T';
    game.messageUntil = game.time + 0.2;
  }
}

function checkBoostPads(kart, events) {
  if (kart.padCooldown > 0 || kart.spinTime > 0) return;
  const pad = game.track.pads.find((p) => {
    const dx = kart.x - p.x, dy = kart.y - p.y;
    return dx * dx + dy * dy < 76 * 76;
  });
  if (!pad) return;
  kart.boostTime = Math.max(kart.boostTime, 1.15);
  kart.padCooldown = 1.6;
  events.push({ type: 'pad', kart });
}

function checkFinishes(events) {
  for (const kart of game.karts) {
    if (!kart.finished && kart.lap > LAPS) {
      kart.finished = true;
      kart.finishTime = game.time;
      events.push({ type: 'finish', kart });
    }
  }
  updatePlaces();
}

// Turn simulation events into sound, announcements and particle bursts.
// Only the player's events make noise; rivals just sparkle.
function handleEvents(events) {
  for (const event of events) {
    const { kart } = event;
    const mine = Boolean(kart && kart.isPlayer);
    switch (event.type) {
      case 'crate':
        if (mine) sfx.crate();
        burst(event.crate.x, event.crate.y, '#ffd98a', 12, 180);
        break;
      case 'item-ready':
        if (mine) {
          sfx.itemReady();
          announce(`${ITEMS[kart.item].icon} ${ITEMS[kart.item].label}`,
            `${ITEMS[kart.item].blurb} — press E`, 1.4);
        }
        break;
      case 'item-use':
        if (!mine) break;
        if (event.item === 'chili' || event.item === 'star') sfx.boost();
        else if (event.item === 'coconut') sfx.coconut();
        else if (event.item === 'shield') sfx.shield();
        break;
      case 'drift-boost':
        if (mine) sfx.driftBoost();
        break;
      case 'pad':
        if (mine) sfx.boost();
        break;
      case 'spin':
        burst(kart.x, kart.y, '#ffe29a', 20, 240);
        if (mine) {
          sfx.spin();
          announce('SPUN OUT!', event.cause === 'oil' ? 'that oil slick…' : 'direct hit!', 1.3);
        }
        break;
      case 'shield-block':
        burst(kart.x, kart.y, '#7ee0ff', 18, 220);
        if (mine) {
          sfx.shield();
          announce('SHIELD BLOCKED IT!', '', 1.3);
        }
        break;
      case 'bump':
      case 'wall':
        if (mine) sfx.bump();
        break;
      case 'lap':
        if (mine && !kart.finished) {
          if (kart.lap === LAPS) {
            announce('FINAL LAP!', 'bring it home', 2.4);
            sfx.lap(true);
          } else if (kart.lap > 1) {
            announce(`LAP ${kart.lap}`, `last ${fmtTime(kart.lastLap)}`, 1.8);
            sfx.lap(false);
          }
        }
        break;
      case 'finish':
        burst(kart.x, kart.y, kart.paint.color, 42, 340);
        if (mine) {
          sfx.finish(kart.place === 1);
          announce('FINISH!', `${ordinal(kart.place)} place — ${fmtTime(kart.finishTime)}`, 3.2);
          game.finishDelay = 2.6;
        }
        break;
      default:
        break;
    }
  }
}

// --------------------------------------------------------------- particles
function spawnParticle(fields) {
  game.particles.push({ age: 0, confetti: false, ...fields });
}

function burst(x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const velocity = speed * (0.3 + Math.random() * 0.9);
    spawnParticle({
      x, y,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity - 40,
      life: 0.55 + Math.random() * 0.7,
      color, size: 3 + Math.random() * 5,
    });
  }
}

function confetti(x, y, count) {
  const colors = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#f15bb5', '#fff3d6'];
  for (let i = 0; i < count; i++) {
    spawnParticle({
      x: x + (Math.random() - 0.5) * 420,
      y: y - 160 - Math.random() * 120,
      vx: (Math.random() - 0.5) * 90,
      vy: 60 + Math.random() * 130,
      life: 2.4 + Math.random() * 1.6,
      color: colors[i % colors.length],
      size: 5 + Math.random() * 6,
      confetti: true,
    });
  }
}

// Drift sparks (blue, then orange at max tier), boost trail, rough spray.
function emitKartParticles(kart, dt) {
  const backX = kart.x - Math.cos(kart.angle) * 24;
  const backY = kart.y - Math.sin(kart.angle) * 24;
  if (kart.drifting && Math.abs(kart.speed) > 200) {
    const color = kart.driftTier >= 2 ? '#ff9a3d'
      : kart.driftTier === 1 ? '#7ee0ff' : '#ffffff';
    for (let i = 0; i < 2; i++) {
      spawnParticle({
        x: backX + (Math.random() - 0.5) * 22,
        y: backY + (Math.random() - 0.5) * 22,
        vx: -kart.vx * 0.25 + (Math.random() - 0.5) * 70,
        vy: -kart.vy * 0.25 + (Math.random() - 0.5) * 70,
        life: 0.4 + Math.random() * 0.35,
        color, size: 3.5 + Math.random() * 4,
      });
    }
  }
  if ((kart.boostTime > 0 || kart.starTime > 0) && Math.random() < 0.75) {
    spawnParticle({
      x: backX, y: backY,
      vx: -kart.vx * 0.4, vy: -kart.vy * 0.4,
      life: 0.32,
      color: kart.starTime > 0 ? '#ffd166' : '#ff9a3d',
      size: 5 + Math.random() * 5,
    });
  }
  if (kart.surface === 'rough' && Math.abs(kart.speed) > 120 && Math.random() < 0.6) {
    spawnParticle({
      x: kart.x, y: kart.y + 8,
      vx: -kart.vx * 0.3, vy: -kart.vy * 0.3 - 30,
      life: 0.6, color: 'rgba(190,160,110,0.8)', size: 6,
    });
  }
  void dt;
}

function stepParticles(dt) {
  for (const p of game.particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.confetti) {
      p.vy += 55 * dt;
      p.vx += Math.sin(game.time * 6 + p.y * 0.05) * 26 * dt;
    } else {
      p.vx *= 1 - dt * 2.2;
      p.vy *= 1 - dt * 2.2;
    }
  }
  game.particles = game.particles.filter((p) => p.age < p.life);
}

// ------------------------------------------------------------------ drawing
function draw() {
  const cam = game.camera;
  ctx.fillStyle = game.trackDef.night ? '#10182b' : '#2f7d49';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  ctx.save();
  ctx.translate(VIEW.w / 2, VIEW.h / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);
  ctx.drawImage(game.trackCanvas, 0, 0);
  for (const pad of game.track.pads) drawBoostPad(ctx, pad, game.time);
  for (const slick of game.items.slicks) drawSlick(ctx, slick);
  for (const crate of game.track.crates) drawCrate(ctx, crate, game.time);
  // Karts in y order so overlaps read naturally.
  for (const kart of [...game.karts].sort((a, b) => a.y - b.y)) {
    drawKart(ctx, kart, game.time);
  }
  for (const p of game.items.projectiles) drawCoconut(ctx, p, game.time);
  for (const p of game.particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
    ctx.fillStyle = p.color;
    if (p.confetti) {
      ctx.fillRect(p.x, p.y, p.size, p.size * 0.62);
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (game.phase !== 'title') {
    drawHUD(ctx, {
      track: game.track,
      karts: game.karts,
      player: player(),
      laps: LAPS,
      time: game.time,
      message: game.message,
      subMessage: game.subMessage,
    });
  }
}

function updateCamera(dt) {
  const cam = game.camera;
  if (game.phase === 'title') {
    // Slow tour around the circuit behind the title panel.
    const t = performance.now() / 1000;
    const c = game.track.line[Math.floor((t * 14) % SAMPLES)];
    const ease = Math.min(1, dt * 1.4);
    cam.x += (c.x - cam.x) * ease;
    cam.y += (c.y - cam.y) * ease;
    cam.zoom += (0.55 - cam.zoom) * ease;
    return;
  }
  const p = player();
  const lead = game.phase === 'countdown' ? 0 : 0.34;
  const follow = Math.min(1, dt * 4.2);
  cam.x += (p.x + p.vx * lead - cam.x) * follow;
  cam.y += (p.y + p.vy * lead - cam.y) * follow;
  const targetZoom = game.phase === 'countdown'
    ? 0.72
    : 0.92 - Math.min(0.16, (Math.abs(p.speed) / 685) * 0.16);
  cam.zoom += (targetZoom - cam.zoom) * Math.min(1, dt * 2);
}

// ----------------------------------------------------------------- overlays
function selectTrack(i) {
  buildRace(TRACKS[i]);
  if (game.phase === 'finished') game.phase = 'title';
  showTitle();
}

function showTitle() {
  game.phase = 'title';
  const trackButtons = TRACKS.map((t, i) =>
    `<button data-track="${i}" class="${t === game.trackDef ? 'sel' : 'ghost'}">${i + 1}. ${t.name}</button>`).join('');
  const diffButtons = ['Chill', 'Grand Prix', 'Legend'].map((label, i) =>
    `<button data-diff="${i}" class="${i === game.difficulty ? 'sel' : 'ghost'}">${label}</button>`).join('');
  overlay.innerHTML = `
    <div class="panel">
      <h1>SENJA KART GP</h1>
      <p class="sub">8 karts · 3 laps · drift-boost, seeker coconuts and one sneaky shortcut.<br>
      Cross the finish first.</p>
      <div class="row" id="track-row">${trackButtons}</div>
      <p class="sub" id="track-tag">${game.trackDef.tag}</p>
      <div class="row" id="diff-row">${diffButtons}</div>
      <div class="row"><button id="start-btn">🏁 Start race</button></div>
      <p class="keys"><b>W A S D</b> drive · <b>Shift</b> drift (release for mini-turbo) ·
      <b>E</b> item · <b>T</b> reset to track · <b>P</b> pause · <b>R</b> restart</p>
      <p class="keys">🌶 boost · 🥥 seeker coconut · 🛢 oil slick · 🫧 shield · ⭐ ember star —
      the further back you are, the better the crate.</p>
    </div>`;
  overlay.querySelectorAll('[data-track]').forEach((button) =>
    button.addEventListener('click', () => {
      initAudio();
      selectTrack(Number(button.dataset.track));
    }));
  overlay.querySelectorAll('[data-diff]').forEach((button) =>
    button.addEventListener('click', () => {
      game.difficulty = Number(button.dataset.diff);
      buildRace(game.trackDef);
      showTitle();
    }));
  overlay.querySelector('#start-btn').addEventListener('click', () => {
    initAudio();
    startCountdown();
  });
}

function showResults() {
  game.phase = 'finished';
  const p = player();
  const grade = p.place === 1 ? 'S — Champion of the coast!'
    : p.place <= 3 ? 'A — podium finish'
    : p.place <= 5 ? 'B — points in the bag'
    : 'C — the shortcut owes you one';
  const rows = [...game.karts].sort((a, b) => a.place - b.place)
    .map((k) => `<tr class="${k.isPlayer ? 'me' : ''}">
          <td>${k.place}</td>
          <td><span style="color:${k.paint.color}">●</span> ${k.name}</td>
          <td>${k.finished ? fmtTime(k.finishTime) : 'still racing…'}</td></tr>`)
    .join('');
  overlay.innerHTML = `
    <div class="panel">
      <h2>${p.place === 1 ? '🏆 You win the Senja GP!' : `${ordinal(p.place)} place`}</h2>
      <p class="sub">${game.trackDef.name} · your time ${fmtTime(p.finishTime)} ·
      best lap ${fmtTime(p.bestLap)} · grade ${grade}</p>
      <table>
        <tr><th>#</th><th>Kart</th><th>Time</th></tr>
        ${rows}
      </table>
      <div class="row">
        <button id="again-btn">Race again</button>
        <button id="menu-btn" class="ghost">Change track</button>
      </div>
      <p class="keys">Press <b>Enter</b> to race again · <b>1</b>/<b>2</b> switch circuit</p>
    </div>`;
  overlay.querySelector('#again-btn').addEventListener('click', startCountdown);
  overlay.querySelector('#menu-btn').addEventListener('click', showTitle);
}

function pauseRace(on) {
  if (on && (game.phase === 'race' || game.phase === 'countdown')) {
    game.pausedFrom = game.phase;
    game.phase = 'paused';
    overlay.innerHTML = `
      <div class="panel">
        <h2>Paused</h2>
        <p class="sub">${game.trackDef.name} · lap ${Math.min(player().lap, LAPS)}/${LAPS} ·
        ${ordinal(player().place)} place</p>
        <div class="row">
          <button id="resume-btn">Resume</button>
          <button id="restart-btn" class="ghost">Restart</button>
          <button id="quit-btn" class="ghost">Title</button>
        </div>
        <p class="keys"><b>P</b> resume · <b>R</b> restart</p>
      </div>`;
    overlay.querySelector('#resume-btn').addEventListener('click', () => pauseRace(false));
    overlay.querySelector('#restart-btn').addEventListener('click', startCountdown);
    overlay.querySelector('#quit-btn').addEventListener('click', () => {
      buildRace(game.trackDef);
      showTitle();
    });
  } else if (!on && game.phase === 'paused') {
    game.phase = game.pausedFrom || 'race';
    overlay.innerHTML = '';
  }
}

function startCountdown() {
  buildRace(game.trackDef);
  overlay.innerHTML = '';
  game.phase = 'countdown';
  game.countdown = 3.6;
  game.countShown = 4;
  game.message = '';
  game.subMessage = '';
}

// --------------------------------------------------------------------- loop
let lastFrame = performance.now();

function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!shotMode) {
    if (game.phase === 'countdown') {
      game.countdown -= dt;
      const shown = Math.ceil(game.countdown - 0.6);
      if (shown !== game.countShown && shown >= 0) {
        game.countShown = shown;
        game.message = shown === 0 ? 'GO!' : String(shown);
        game.subMessage = shown === 3 ? `${game.trackDef.name} — 3 laps` : '';
        sfx.count(shown === 0);
        if (shown === 0) {
          game.phase = 'race';
          game.messageUntil = game.time + 0.9;
        }
      }
      stepRace(dt, true);   // karts idle on the grid, HUD/particles live
      game.time = 0;        // the race clock starts at GO
      for (const kart of game.karts) kart.lapStart = 0;
    } else if (game.phase === 'race') {
      stepRace(dt);
      if (player().finished && game.finishDelay > 0) {
        game.finishDelay -= dt;
        if (Math.random() < 0.3) confetti(player().x, player().y, 6);
        if (game.finishDelay <= 0) showResults();
      }
    } else if (game.phase === 'finished') {
      stepRace(dt, true);   // rivals cruise on behind the results
    } else if (game.phase === 'title') {
      game.time += dt;
      stepParticles(dt);
    }
    updateCamera(dt);
    engine(Math.min(1, Math.abs(player().speed) / 685),
      game.phase === 'race' || game.phase === 'countdown');
  }
  draw();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------- screenshot staging
// ?shot=grid|race|drift|finish stages a deterministic moment of a real
// simulated race, so the screenshots are captures of the game itself.
function snapCameraToPlayer(zoom) {
  const p = player();
  game.camera = { x: p.x + p.vx * 0.3, y: p.y + p.vy * 0.3, zoom };
}

function stageShot(mode) {
  buildRace(TRACKS[0], 20261222);
  overlay.innerHTML = '';
  const simulate = (seconds) => {
    game.phase = 'race';
    for (let t = 0; t < seconds; t += 1 / 60) stepRace(1 / 60, true);
  };

  if (mode === 'grid') {
    game.phase = 'countdown';
    game.message = '3';
    game.subMessage = 'Senja Coast — 3 laps, 8 karts on the grid';
    const s = game.track.start;
    game.camera = { x: s.x - s.tx * 130, y: s.y - s.ty * 130, zoom: 0.78 };
    for (const kart of game.karts) kart.item = null;
    player().item = 'chili';
  } else if (mode === 'race') {
    simulate(17);
    game.message = '';
    game.subMessage = '';
    if (!player().item) player().item = 'coconut';
    player().roulette = 0;
    snapCameraToPlayer(0.74);
  } else if (mode === 'drift') {
    simulate(11);
    const p = player();
    // Mid-drift on the east hairpin: nose turned into the corner,
    // velocity still carrying the kart around it, sparks at max tier.
    const c = game.track.line[212];
    p.x = c.x;
    p.y = c.y;
    p.angle = Math.atan2(c.ty, c.tx) + 0.52;
    p.vx = c.tx * 520;
    p.vy = c.ty * 520;
    p.speed = 520;
    p.lastIdx = 212;
    p.steer = 1;
    p.drifting = true;
    p.driftDir = 1;
    p.driftCharge = 1.7;
    p.driftTier = 2;
    p.boostTime = 0.8;
    p.item = 'coconut';
    p.roulette = 0;
    const rival = game.karts[1];
    const rc = game.track.line[238];
    rival.x = rc.x;
    rival.y = rc.y;
    rival.angle = Math.atan2(rc.ty, rc.tx);
    rival.lastIdx = 238;
    // A seeker coconut mid-flight toward the kart ahead, oil behind.
    const ahead = game.karts
      .filter((k) => k !== p)
      .sort((a, b) => Math.abs(a.progress - p.progress) - Math.abs(b.progress - p.progress))[0];
    game.items.projectiles.push({
      x: p.x + Math.cos(p.angle) * 130,
      y: p.y + Math.sin(p.angle) * 130,
      angle: p.angle, speed: 700, age: 0.4, owner: p.index, target: ahead,
    });
    game.items.slicks.push({
      x: p.x - Math.cos(p.angle) * 90,
      y: p.y - Math.sin(p.angle) * 90,
      age: 2, owner: 3,
    });
    for (let i = 0; i < 26; i++) emitKartParticles(p, 1 / 60);
    stepParticles(1 / 120);
    // Standings to match the staged moment: chasing the leader.
    [225, 238, 210, 198, 186, 175, 164, 152].forEach((progress, i) => {
      game.karts[i].progress = progress;
    });
    updatePlaces();
    announce('DRIFT BOOST MAX!', 'release Shift to fire the mini-turbo', 99);
    snapCameraToPlayer(0.84);
  } else if (mode === 'finish') {
    simulate(14);
    const p = player();
    // The winning moment just past the checkered line, pack behind.
    const s = game.track.start;
    p.x = s.x + s.tx * 60;
    p.y = s.y + s.ty * 60;
    p.angle = Math.atan2(s.ty, s.tx);
    p.vx = s.tx * 480;
    p.vy = s.ty * 480;
    p.speed = 480;
    p.progress = SAMPLES * LAPS + 12;
    p.lap = LAPS + 1;
    p.finished = true;
    p.finishTime = 31.8;
    p.bestLap = 9.9;
    p.boostTime = 1;
    p.item = null;
    p.roulette = 0;
    game.karts.forEach((kart, i) => {
      if (kart === p) return;
      const back = 150 + i * 95;
      const idx = ((SAMPLES - Math.round(back / (game.track.length / SAMPLES))) % SAMPLES + SAMPLES) % SAMPLES;
      const c = game.track.line[idx];
      kart.x = c.x + c.nx * (i % 2 ? 44 : -44);
      kart.y = c.y + c.ny * (i % 2 ? 44 : -44);
      kart.angle = Math.atan2(c.ty, c.tx);
      kart.progress = SAMPLES * LAPS - 30 - i * 22;
      kart.lap = LAPS;
      kart.finished = false;
    });
    game.time = 31.8;
    updatePlaces();
    confetti(p.x, p.y, 130);
    stepParticles(0.55);
    announce('FINISH!', '1st place — you cross the line first 🏆', 99);
    game.camera = { x: p.x - s.tx * 40, y: p.y - s.ty * 40, zoom: 0.86 };
  }
  game.phase = mode === 'grid' ? 'countdown' : 'race';
  draw();
}

// Test handle for headless verification: run the real simulation fast.
window.__kart = {
  game, player, startCountdown, stepRace, buildRace, TRACKS,
  state: () => ({
    phase: game.phase,
    time: game.time,
    place: player().place,
    lap: player().lap,
    finished: player().finished,
    item: player().item,
    speed: Math.round(player().speed),
    surface: player().surface,
    places: game.karts.map((k) => `${k.name}:${k.place}`).join(' '),
  }),
};

buildRace(TRACKS[0]);
if (shotMode) stageShot(shotMode);
else showTitle();
requestAnimationFrame(frame);
