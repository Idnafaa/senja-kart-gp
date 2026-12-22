// Rival drivers.
//
// Each AI follows the centreline with a personal, slowly wandering lane
// offset, brakes for the curvature it can see ahead, drifts the sharp
// corners, sometimes tries the shortcut, and spends items when the
// situation suits them. A gentle rubber band keeps the pack honest:
// far behind the player they find a few percent, far ahead they ease
// off — capped, so skill still decides the race. Nobody teleports.

import { SAMPLES, ROAD_HALF } from './track.js';
import { useItem } from './items.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function makeDriver(kart, rng) {
  return {
    kart,
    lane: (rng() - 0.5) * 90,
    laneDrift: 0.4 + rng() * 0.8,
    aggression: 0.75 + rng() * 0.5,
    itemTimer: 2 + rng() * 5,
    cutMinded: rng() < 0.45,
    phase: rng() * Math.PI * 2,
    stuckTime: 0,
    recoverTime: 0,
  };
}

// Where this driver wants to be: a point up the road in its lane,
// squeezed toward the apex as the road bends — or the shortcut mouth
// when a cut-minded driver is coming up on it.
function aimPoint(driver, track, time) {
  const { kart } = driver;
  const speed = Math.abs(kart.speed);
  const lookAhead = Math.round(26 + speed * 0.11);
  const c = track.line[(kart.lastIdx + lookAhead) % SAMPLES];
  const lane = clamp(
    driver.lane + Math.sin(time * driver.laneDrift + driver.phase) * 26 - c.curve * 120,
    -ROAD_HALF + 34, ROAD_HALF - 34,
  );
  if (driver.cutMinded) {
    const cutStart = Math.floor(track.def.cut.from * SAMPLES);
    const untilCut = (cutStart - kart.lastIdx + SAMPLES) % SAMPLES;
    if (untilCut < 90) return { x: track.cut[1].x, y: track.cut[1].y };
  }
  return { x: c.x + c.nx * lane, y: c.y + c.ny * lane };
}

// Sharpest curvature in the next stretch of road, for braking/drifting.
function sharpestAhead(track, kart) {
  let sharpest = 0;
  for (let k = 8; k < 64; k += 8) {
    const curve = Math.abs(track.line[(kart.lastIdx + k) % SAMPLES].curve);
    if (curve > sharpest) sharpest = curve;
  }
  return sharpest;
}

// Spend the held item when it makes sense: boosts on straights,
// coconuts with a target ahead, oil with someone close behind,
// shield/star promptly. Returns nothing; timers live on the driver.
function maybeSpendItem(driver, race, dt, events, sharpest) {
  const { karts, items } = race;
  const { kart } = driver;
  driver.itemTimer -= dt;
  if (!kart.item || driver.itemTimer > 0) return;
  const gapTo = (other) => other.progress - kart.progress;
  const someoneAhead = karts.some((o) => o !== kart && gapTo(o) > 6 && gapTo(o) < 150);
  const someoneBehind = karts.some((o) => o !== kart && gapTo(o) < 0 && gapTo(o) > -60);
  const worthwhile = {
    shield: true,
    star: true,
    chili: sharpest < 0.22,
    coconut: someoneAhead,
    oil: someoneBehind,
  }[kart.item];
  if (worthwhile && useItem(items, karts, kart, events)) {
    driver.itemTimer = 2.5 + Math.random() * 4;
  } else {
    driver.itemTimer = 0.5;
  }
}

// One frame of input for an AI kart. `race` carries the shared state
// (track, karts, items, time) so drivers can react to the player.
export function driveAI(driver, race, dt, events) {
  const { track, karts, time } = race;
  const { kart } = driver;
  if (kart.finished) return { throttle: 0.35, steer: 0, drift: false };

  const target = aimPoint(driver, track, time);
  const headingError = wrap(Math.atan2(target.y - kart.y, target.x - kart.x) - kart.angle);
  const steer = clamp(headingError * 2.1, -1, 1);

  const sharpest = sharpestAhead(track, kart);
  const speed = Math.abs(kart.speed);
  const cornerSpeed = 505 - (Math.min(300, sharpest * 620) * (2 - driver.aggression)) / 1.4;
  let throttle = speed > cornerSpeed + 40 && Math.abs(headingError) > 0.22 ? -0.55 : 1;
  if (Math.abs(headingError) > 1.15) throttle = -0.4;  // spun around: recover
  if (kart.surface === 'rough') throttle = 1;           // power back to tarmac
  const drift = Math.abs(headingError) > 0.3 && speed > 300 && sharpest > 0.1;

  // Rubber band around the player, capped both ways.
  const gapLaps = (karts[0].progress - kart.progress) / SAMPLES;
  kart.skill = kart.baseSkill * clamp(1 + gapLaps * 0.08, 0.96, 1.025);

  maybeSpendItem(driver, race, dt, events, sharpest);

  // Stuck recovery: beached against a barrier, reverse out with
  // opposite lock instead of grinding there all race.
  if (speed < 45 && time > 4 && kart.spinTime <= 0) driver.stuckTime += dt;
  else driver.stuckTime = 0;
  if (driver.stuckTime > 1.1) { driver.recoverTime = 0.8; driver.stuckTime = 0; }
  if (driver.recoverTime > 0) {
    driver.recoverTime -= dt;
    return { throttle: -1, steer: -steer || 1, drift: false };
  }
  return { throttle, steer, drift };
}
