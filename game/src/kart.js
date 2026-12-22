// Kart handling: an arcade model built around drifting with intent.
//
// Velocity lives in world space and is split into forward/lateral parts
// every step. Grip bleeds the lateral part away; holding drift lowers
// grip and sharpens steering, so the kart slides at a visible slip
// angle and charges a mini-turbo that pays out on a clean release.
// A hit spins the kart exactly once (1.1 s) — never a chain stun.

import { surfaceAt, ROAD_HALF, SAMPLES } from './track.js';

// The eight racers: the player plus seven rivals, each with paint you
// can tell apart at a glance in the pack and on the minimap.
export const RACERS = [
  { name: 'You',   color: '#ffcf3f', trim: '#e4572e', helmet: '#fff3d6' },
  { name: 'Rara',  color: '#ef476f', trim: '#8e1e46', helmet: '#ffe3ec' },
  { name: 'Bimo',  color: '#118ab2', trim: '#073b4c', helmet: '#d9f4ff' },
  { name: 'Sinta', color: '#06d6a0', trim: '#046a50', helmet: '#e2fff5' },
  { name: 'Dimas', color: '#9b5de5', trim: '#4c1d95', helmet: '#f1e6ff' },
  { name: 'Putri', color: '#f15bb5', trim: '#8a1c5c', helmet: '#ffe6f4' },
  { name: 'Galih', color: '#00bbf9', trim: '#03597a', helmet: '#e0f7ff' },
  { name: 'Nadia', color: '#fee440', trim: '#9a7b00', helmet: '#fffbe0' },
];

const LIMITS = {
  top: 505,        // world units/second on asphalt
  boost: 685,      // while boosting or starring
  accel: 575,
  brake: 900,
  reverse: 170,
};

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function makeKart(index, slot, skill) {
  return {
    index, name: RACERS[index].name, paint: RACERS[index],
    isPlayer: index === 0, skill, baseSkill: skill,
    x: slot.x, y: slot.y, angle: slot.angle, vx: 0, vy: 0,
    steer: 0, speed: 0, slip: 0,
    drifting: false, driftDir: 0, driftCharge: 0, driftTier: 0,
    boostTime: 0, spinTime: 0, shieldTime: 0, starTime: 0,
    item: null, roulette: 0, itemCooldown: 0,
    progress: slot.progress ?? 0, lastIdx: slot.idx, lap: 1,
    lapStart: 0, bestLap: Infinity, lastLap: 0,
    finished: false, finishTime: 0,
    place: index + 1, surface: 'road', wrongWay: false, offroadTime: 0,
    wheelSpin: 0, smoke: 0,
  };
}

// Steering + drift state for one step. Mutates kart.angle/drift fields
// and returns the forward/lateral speeds, possibly damped by a spin.
function steerKart(kart, input, dt, fwd, lat, events) {
  if (kart.spinTime > 0) {
    kart.spinTime -= dt;
    kart.angle += (dt * Math.PI * 2) / 1.1;   // exactly one full spin
    kart.drifting = false;
    kart.driftCharge = 0;
    return { fwd: fwd * Math.max(0, 1 - dt * 2.6), lat: lat * Math.max(0, 1 - dt * 3) };
  }
  const wantsDrift = input.drift && Math.abs(input.steer) > 0.25 && fwd > 240;
  if (wantsDrift && !kart.drifting) {
    kart.drifting = true;
    kart.driftDir = Math.sign(input.steer);
    kart.driftCharge = 0;
    events.push('drift-start');
  }
  if (kart.drifting) {
    if (!input.drift || fwd < 150) {
      // Release: pay out whatever mini-turbo the charge earned.
      if (kart.driftCharge > 0.42) {
        kart.boostTime = Math.max(kart.boostTime, 0.55 + kart.driftTier * 0.45);
        events.push('drift-boost');
      }
      kart.drifting = false;
      kart.driftCharge = 0;
      kart.driftTier = 0;
    } else {
      kart.driftCharge += dt * (0.75 + Math.abs(lat) / 260);
      kart.driftTier = kart.driftCharge > 1.5 ? 2 : kart.driftCharge > 0.8 ? 1 : 0;
    }
  }
  const steerRate = kart.drifting ? 2.55 : 1.95;
  const speedFactor = Math.min(1, Math.abs(fwd) / 220) * (fwd < 0 ? -1 : 1);
  // While drifting, the slide direction leads and counter-steer trims it.
  const turn = kart.drifting
    ? kart.driftDir * steerRate * 0.82 + input.steer * 0.55
    : input.steer * steerRate * speedFactor;
  kart.angle = wrapAngle(kart.angle + turn * dt);
  kart.steer += (input.steer - kart.steer) * Math.min(1, dt * 10);
  return { fwd, lat };
}

// Advance one kart by dt under input {throttle -1..1, steer -1..1,
// drift bool}. Returns event names the caller turns into sound/particles.
export function stepKart(track, kart, input, dt, raceTime) {
  const events = [];
  const surf = surfaceAt(track, kart.x, kart.y, kart.lastIdx);
  kart.surface = surf.kind;

  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  let fwd = kart.vx * fx + kart.vy * fy;
  let lat = -kart.vx * fy + kart.vy * fx;
  kart.speed = fwd;
  ({ fwd, lat } = steerKart(kart, input, dt, fwd, lat, events));

  // Timers tick down together; boosting covers both boost and star.
  const boosting = kart.boostTime > 0 || kart.starTime > 0;
  for (const field of ['boostTime', 'shieldTime', 'starTime', 'itemCooldown']) {
    if (kart[field] > 0) kart[field] -= dt;
  }

  // Top speed depends on surface: rough drags hard, the dirt cut is
  // loose unless you boost across it.
  let top = boosting ? LIMITS.boost : LIMITS.top * kart.skill;
  if (surf.kind === 'rough') top = Math.min(top, boosting ? 430 : 235);
  if (surf.kind === 'cut') top = Math.min(top, boosting ? LIMITS.boost : 405);

  if (input.throttle > 0 && kart.spinTime <= 0) {
    const push = LIMITS.accel * (boosting ? 1.5 : 1)
      * Math.max(0, 1 - fwd / (top * 1.25));
    fwd += push * input.throttle * dt;
  } else if (input.throttle < 0) {
    fwd -= (fwd > 10 ? LIMITS.brake : LIMITS.accel * 0.55) * dt;
    fwd = Math.max(fwd, -LIMITS.reverse);
  }
  const drag = surf.kind === 'rough' ? 1.5 : surf.kind === 'cut' ? 0.55 : 0.28;
  fwd -= fwd * drag * dt * (input.throttle > 0 ? 0.35 : 1);
  if (fwd > top) fwd = Math.max(top, fwd - 520 * dt);

  // Grip: lateral velocity bleeds off; drifting keeps the slide alive.
  const grip = kart.drifting ? 2.1 : surf.kind === 'road' ? 9.5 : 5.5;
  lat *= Math.exp(-grip * dt);
  kart.slip = Math.atan2(lat, Math.max(60, Math.abs(fwd)));

  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * fwd - nfy * lat;
  kart.vy = nfy * fwd + nfx * lat;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.wheelSpin += (fwd * dt) / 13;

  // Soft barrier past the rough: bounce back toward the road instead of
  // letting karts wander off into the scenery.
  if (surf.kind === 'wall') {
    const c = surf.near.point;
    const dx = kart.x - c.x, dy = kart.y - c.y;
    const d = Math.hypot(dx, dy) || 1;
    const limit = ROAD_HALF + 128;
    kart.x = c.x + (dx / d) * limit;
    kart.y = c.y + (dy / d) * limit;
    const outward = (kart.vx * dx + kart.vy * dy) / d;
    if (outward > 0) {
      kart.vx -= 1.45 * outward * (dx / d);
      kart.vy -= 1.45 * outward * (dy / d);
      events.push('wall');
    }
  }

  updateProgress(track, kart, surf.near.idx, raceTime, events);
  kart.offroadTime = surf.kind === 'rough' ? kart.offroadTime + dt : 0;
  return events;
}

// Lap progress from the nearest centreline sample, unwrapped so crossing
// the start line increments the lap and rejoining from the shortcut
// (ahead of where you left) still counts forward, never backward.
function updateProgress(track, kart, idx, raceTime, events) {
  let delta = idx - kart.lastIdx;
  if (delta > SAMPLES / 2) delta -= SAMPLES;
  if (delta < -SAMPLES / 2) delta += SAMPLES;
  kart.progress += clamp(delta, -60, 90);   // ignore teleport noise
  kart.lastIdx = idx;

  const lapNow = Math.floor(kart.progress / SAMPLES) + 1;
  if (lapNow > kart.lap && !kart.finished) {
    kart.lastLap = raceTime - kart.lapStart;
    if (kart.lap >= 1 && kart.lastLap > 5) {
      kart.bestLap = Math.min(kart.bestLap, kart.lastLap);
    }
    kart.lapStart = raceTime;
    kart.lap = lapNow;
    events.push('lap');
  }
  const c = track.line[idx];
  const headingDot = Math.cos(kart.angle) * c.tx + Math.sin(kart.angle) * c.ty;
  kart.wrongWay = headingDot < -0.45 && kart.speed > 90;
}

// Kart-to-kart contact: soft separation plus a shove. A star kart spins
// anyone it touches.
export function collideKarts(karts, events) {
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > 46 * 46 || distSq === 0) continue;
      const d = Math.sqrt(distSq);
      const push = (46 - d) / 2;
      const nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (closing < 0) {
        a.vx += closing * nx * 0.55; a.vy += closing * ny * 0.55;
        b.vx -= closing * nx * 0.55; b.vy -= closing * ny * 0.55;
        events.push({ type: 'bump', kart: a }, { type: 'bump', kart: b });
      }
      if (a.starTime > 0 && b.spinTime <= 0) hitKart(b, events, 'star');
      if (b.starTime > 0 && a.spinTime <= 0) hitKart(a, events, 'star');
    }
  }
}

// One clean spin, unless a shield or a star absorbs the hit.
export function hitKart(kart, events, cause) {
  if (kart.finished || kart.spinTime > 0 || kart.starTime > 0) return false;
  if (kart.shieldTime > 0) {
    kart.shieldTime = 0;
    events.push({ type: 'shield-block', kart });
    return false;
  }
  kart.spinTime = 1.1;
  kart.boostTime = 0;
  kart.drifting = false;
  kart.driftCharge = 0;
  events.push({ type: 'spin', kart, cause });
  return true;
}
