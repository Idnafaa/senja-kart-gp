// Items — the comeback engine.
//
// Crates sit in rows across the road; driving through one starts a
// short roulette, and the table is weighted by race position: leaders
// draw defence, the back of the pack draws the tools to climb. Every
// item reads at a glance before it lands: a red chili, a coconut with
// a lit fuse, a glossy oil slick, a bubble, a burning star.

import { hitKart } from './kart.js';

export const ITEMS = {
  chili:   { label: 'Turbo Chili',    icon: '🌶', blurb: 'Boost!' },
  coconut: { label: 'Seeker Coconut', icon: '🥥', blurb: 'Homes on the kart ahead' },
  oil:     { label: 'Oil Slick',      icon: '🛢', blurb: 'Dropped behind you' },
  shield:  { label: 'Bubble Shield',  icon: '🫧', blurb: 'Blocks one hit' },
  star:    { label: 'Ember Star',     icon: '⭐', blurb: 'Fast + untouchable' },
};

// Roulette weights by place (1st … 8th), columns in ITEM_KEYS order.
// Note the shape: no coconut or star for the leader, stars pile up
// at the back — that gradient is what keeps races close.
const ITEM_KEYS = ['chili', 'coconut', 'oil', 'shield', 'star'];
const WEIGHTS = [
  [30, 0, 42, 28, 0],
  [34, 22, 26, 18, 0],
  [36, 30, 16, 14, 4],
  [36, 36, 10, 12, 6],
  [32, 38, 6, 12, 12],
  [28, 38, 4, 10, 20],
  [24, 36, 2, 8, 30],
  [20, 34, 0, 6, 40],
];

export function rollItem(place, rng = Math.random) {
  const row = WEIGHTS[Math.max(0, Math.min(7, place - 1))];
  let roll = rng() * row.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < ITEM_KEYS.length; i++) {
    roll -= row[i];
    if (roll <= 0) return ITEM_KEYS[i];
  }
  return 'chili';
}

export function makeItemState() {
  return { projectiles: [], slicks: [] };
}

// Crate pickup plus roulette ticking. A taken crate respawns after 6 s,
// so the whole pack can arm itself again every lap.
export function stepCrates(track, karts, dt, events) {
  for (const crate of track.crates) {
    if (crate.taken > 0) crate.taken -= dt;
    crate.spin += dt * 2.2;
  }
  for (const kart of karts) {
    if (kart.roulette > 0) {
      kart.roulette -= dt;
      if (kart.roulette <= 0) {
        kart.item = rollItem(kart.place);
        events.push({ type: 'item-ready', kart });
      }
      continue;
    }
    if (kart.item || kart.finished) continue;
    const crate = track.crates.find((c) => {
      if (c.taken > 0) return false;
      const dx = kart.x - c.x, dy = kart.y - c.y;
      return dx * dx + dy * dy < 42 * 42;
    });
    if (crate) {
      crate.taken = 6;
      kart.roulette = 0.85;
      events.push({ type: 'crate', kart, crate });
    }
  }
}

// Fire the held item. The coconut seeks the nearest kart ahead in lap
// progress; oil drops behind the user; the rest apply to the user.
export function useItem(state, karts, kart, events) {
  if (!kart.item || kart.spinTime > 0 || kart.finished) return false;
  const item = kart.item;
  kart.item = null;
  kart.itemCooldown = 0.4;
  const ahead = (dist) => ({
    x: kart.x + Math.cos(kart.angle) * dist,
    y: kart.y + Math.sin(kart.angle) * dist,
  });
  switch (item) {
    case 'chili':
      kart.boostTime = Math.max(kart.boostTime, 2.1);
      break;
    case 'shield':
      kart.shieldTime = 9;
      break;
    case 'star':
      kart.starTime = 5.5;
      kart.boostTime = Math.max(kart.boostTime, 5.5);
      break;
    case 'oil': {
      const drop = ahead(-44);
      state.slicks.push({ x: drop.x, y: drop.y, age: 0, owner: kart.index });
      break;
    }
    case 'coconut': {
      let target = null, bestGap = Infinity;
      for (const other of karts) {
        if (other === kart || other.finished) continue;
        const gap = other.progress - kart.progress;
        if (gap > 4 && gap < bestGap) { bestGap = gap; target = other; }
      }
      const muzzle = ahead(40);
      state.projectiles.push({
        x: muzzle.x, y: muzzle.y, angle: kart.angle, speed: 640,
        age: 0, owner: kart.index, target,
      });
      break;
    }
  }
  events.push({ type: 'item-use', kart, item });
  return true;
}

// Coconuts home with a capped turn rate (dodgeable around a corner);
// slicks simply wait. Either way the victim spins exactly once.
export function stepItems(state, karts, dt, events) {
  for (const p of state.projectiles) {
    p.age += dt;
    if (p.target && !p.target.finished) {
      const want = Math.atan2(p.target.y - p.y, p.target.x - p.x);
      const turn = Math.atan2(Math.sin(want - p.angle), Math.cos(want - p.angle));
      p.angle += Math.max(-2.6 * dt, Math.min(2.6 * dt, turn));
    }
    p.speed = Math.min(820, p.speed + 420 * dt);
    p.x += Math.cos(p.angle) * p.speed * dt;
    p.y += Math.sin(p.angle) * p.speed * dt;
    for (const kart of karts) {
      if (kart.index === p.owner && p.age < 0.35) continue;
      const dx = kart.x - p.x, dy = kart.y - p.y;
      if (dx * dx + dy * dy >= 34 * 34) continue;
      hitKart(kart, events, 'coconut');
      p.age = 99;
      events.push({ type: 'coconut-hit', kart, x: p.x, y: p.y });
      break;
    }
  }
  state.projectiles = state.projectiles.filter((p) => p.age < 7);

  for (const slick of state.slicks) {
    slick.age += dt;
    for (const kart of karts) {
      if (kart.index === slick.owner && slick.age < 1.2) continue;
      if (kart.spinTime > 0 || kart.finished) continue;
      const dx = kart.x - slick.x, dy = kart.y - slick.y;
      if (dx * dx + dy * dy >= 36 * 36 || Math.abs(kart.speed) <= 60) continue;
      if (hitKart(kart, events, 'oil')) slick.age = 99;
      events.push({ type: 'oil-hit', kart, x: slick.x, y: slick.y });
      break;
    }
  }
  state.slicks = state.slicks.filter((s) => s.age < 26);
}
