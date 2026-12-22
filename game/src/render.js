// Drawing.
//
// The circuit is painted once into an offscreen canvas at world scale
// (ground, curbs, asphalt, shortcut, scenery, grandstand); each frame
// then blits the camera window and draws the living parts on top —
// karts in distinct paint, item crates, boost pads, oil slicks, seeker
// coconuts — plus a HUD that always shows place, lap, clock, held item,
// speed, standings and a minimap.

import { WORLD, ROAD_HALF, SAMPLES, seededRng } from './track.js';
import { ITEMS } from './items.js';

export const VIEW = { w: 1280, h: 720 };
const FONT = '"Trebuchet MS", sans-serif';
const TAU = Math.PI * 2;

const PALETTES = {
  senja: {
    ground: ['#46a35e', '#2f7d49'], mow: 'rgba(255,255,220,0.05)',
    sand: '#e8cf9a', road: '#41454f', roadEdge: '#f5f0e6',
    curbA: '#e4572e', curbB: '#fff6ea', dirt: '#c49a63', dirtEdge: '#a97e4c',
    line: 'rgba(255,246,220,0.75)',
  },
  harbor: {
    ground: ['#1d2b45', '#141f33'], mow: 'rgba(120,200,255,0.04)',
    sand: '#2a3a55', road: '#2b3040', roadEdge: '#37e0ff',
    curbA: '#ff2e88', curbB: '#e8fbff', dirt: '#4a4238', dirtEdge: '#655a49',
    line: 'rgba(180,240,255,0.7)',
  },
};

// Trace the centreline (optionally offset sideways) as a closed path,
// ready to stroke at whatever width the layer needs.
function centrelinePath(ctx, line, offset = 0) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const c = line[i % SAMPLES];
    const x = c.x + c.nx * offset, y = c.y + c.ny * offset;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function strokeCentreline(ctx, track, { offset = 0, style, width, dash = null, alpha = 1 }) {
  if (dash) ctx.setLineDash(dash);
  centrelinePath(ctx, track.line, offset);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.globalAlpha = alpha;
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (dash) ctx.setLineDash([]);
}

// Paint the whole circuit once; returns the offscreen canvas.
export function paintTrack(track) {
  const { def } = track;
  const pal = PALETTES[def.id] || PALETTES.senja;
  const canvas = document.createElement('canvas');
  canvas.width = WORLD.w;
  canvas.height = WORLD.h;
  const ctx = canvas.getContext('2d');
  const rng = seededRng(def.night ? 99 : 55);

  // Ground: gradient, mowing stripes, soft patches, sunset sea glint.
  const ground = ctx.createLinearGradient(0, 0, WORLD.w, WORLD.h);
  ground.addColorStop(0, pal.ground[0]);
  ground.addColorStop(1, pal.ground[1]);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  ctx.fillStyle = pal.mow;
  for (let x = 0; x < WORLD.w; x += 160) ctx.fillRect(x, 0, 80, WORLD.h);
  for (let i = 0; i < 260; i++) {
    ctx.beginPath();
    ctx.ellipse(rng() * WORLD.w, rng() * WORLD.h,
      30 + rng() * 110, 18 + rng() * 60, rng() * 3, 0, TAU);
    const tint = def.night ? '90,160,255' : '255,240,190';
    ctx.fillStyle = `rgba(${tint},${0.03 + rng() * 0.05})`;
    ctx.fill();
  }
  if (!def.night) {
    const sea = ctx.createLinearGradient(0, WORLD.h - 190, 0, WORLD.h);
    sea.addColorStop(0, 'rgba(255,150,90,0)');
    sea.addColorStop(1, 'rgba(255,120,80,0.55)');
    ctx.fillStyle = sea;
    ctx.fillRect(0, WORLD.h - 190, WORLD.w, 190);
  }

  // Dirt shortcut first, so the asphalt overlaps its mouths cleanly.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const cutPath = () => {
    ctx.beginPath();
    track.cut.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  };
  const strokeCut = (style, width, dash = null) => {
    if (dash) ctx.setLineDash(dash);
    cutPath();
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
    if (dash) ctx.setLineDash([]);
  };
  strokeCut(pal.dirtEdge, 124);
  strokeCut(pal.dirt, 110);
  strokeCut('rgba(90,60,30,0.35)', 54, [26, 34]);
  drawSign(ctx, track.cut[0].x, track.cut[0].y - 120, 'SHORTCUT →', def.night);

  // Runoff apron, alternating curbs, asphalt, edge lines, centre dashes.
  strokeCentreline(ctx, track, { style: pal.sand, width: ROAD_HALF * 2 + 52 });
  for (let i = 0; i < SAMPLES; i += 6) {
    const a = track.line[i], b = track.line[(i + 6) % SAMPLES];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = (i / 6) % 2 ? pal.curbA : pal.curbB;
    ctx.lineWidth = ROAD_HALF * 2 + 20;
    ctx.stroke();
  }
  strokeCentreline(ctx, track, { style: pal.road, width: ROAD_HALF * 2 });
  for (const side of [-1, 1]) {
    strokeCentreline(ctx, track, {
      offset: side * (ROAD_HALF - 7),
      style: pal.roadEdge,
      width: def.night ? 5 : 4,
      alpha: def.night ? 0.9 : 0.85,
    });
  }
  strokeCentreline(ctx, track, { style: pal.line, width: 5, dash: [34, 42] });

  drawStartLine(ctx, track);
  drawGrandstand(ctx, track, def);
  for (const item of track.scenery) drawScenery(ctx, item, def);
  return canvas;
}

// Checkered start line with the gantry banner over it.
function drawStartLine(ctx, track) {
  const c = track.start;
  const heading = Math.atan2(c.ty, c.tx);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(heading);
  const cols = 8, rows = 3;
  const cellW = (ROAD_HALF * 2) / cols, cellH = 15;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 ? '#14141c' : '#ffffff';
      ctx.fillRect(-cellH * rows / 2 + r * cellH, -ROAD_HALF + col * cellW, cellH, cellW);
    }
  }
  // Gantry posts and banner.
  ctx.fillStyle = '#2a1735';
  ctx.fillRect(-16, -ROAD_HALF - 66, 32, 14);
  ctx.fillRect(-16, ROAD_HALF + 52, 32, 14);
  ctx.fillStyle = track.def.night ? '#ff2e88' : '#e4572e';
  ctx.fillRect(-15, -ROAD_HALF - 58, 30, (ROAD_HALF + 58) * 2);
  ctx.fillStyle = '#fff6ea';
  ctx.font = `900 30px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.rotate(Math.PI / 2);
  ctx.fillText(track.def.night ? 'NEON HARBOR GP' : 'SENJA KART GP', 0, 1);
  ctx.restore();
  ctx.restore();
}

function drawGrandstand(ctx, track, def) {
  const c = track.line[40];
  ctx.save();
  ctx.translate(c.x + c.nx * (ROAD_HALF + 150), c.y + c.ny * (ROAD_HALF + 150));
  ctx.rotate(Math.atan2(c.ty, c.tx));
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(-170, -34, 350, 96);
  ctx.fillStyle = def.night ? '#24304d' : '#8a4b2a';
  ctx.fillRect(-180, -46, 350, 96);
  const rng = seededRng(7);
  const crowd = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#fff3d6', '#f15bb5'];
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = crowd[(rng() * crowd.length) | 0];
      ctx.beginPath();
      ctx.arc(-166 + i * 8 + rng() * 3, -34 + row * 17 + rng() * 3, 3.4, 0, TAU);
      ctx.fill();
    }
  }
  ctx.fillStyle = def.night ? '#37e0ff' : '#ffb056';
  ctx.fillRect(-186, -58, 362, 12);
  ctx.restore();
}

function drawSign(ctx, x, y, text, night) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#5a3a22';
  ctx.fillRect(-4, 0, 8, 34);
  ctx.fillStyle = night ? '#123a4d' : '#7a4a21';
  ctx.beginPath();
  ctx.roundRect(-86, -34, 172, 38, 8);
  ctx.fill();
  ctx.strokeStyle = night ? '#37e0ff' : '#ffd98a';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#fff6ea';
  ctx.font = `900 21px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, -14);
  ctx.restore();
}

function drawScenery(ctx, item, def) {
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot);
  ctx.scale(item.s, item.s);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(8, 12, 30, 13, 0, 0, TAU);
  ctx.fill();
  const painters = {
    palm: () => {
      ctx.strokeStyle = '#7a4a21';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.quadraticCurveTo(6, -8, 14, -24);
      ctx.stroke();
      ctx.strokeStyle = '#1e7d46';
      ctx.lineWidth = 4.5;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TAU;
        ctx.beginPath();
        ctx.moveTo(14, -24);
        ctx.quadraticCurveTo(
          14 + Math.cos(a) * 20, -24 + Math.sin(a) * 15 - 7,
          14 + Math.cos(a) * 34, -24 + Math.sin(a) * 26 + 8,
        );
        ctx.stroke();
      }
      ctx.fillStyle = '#8a5a2b';
      ctx.beginPath();
      ctx.arc(9, -19, 6, 0, TAU);
      ctx.arc(19, -18, 6, 0, TAU);
      ctx.fill();
    },
    pine: () => {
      ['#14532d', '#1b6b3a', '#23804a'].forEach((colour, i) => {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.moveTo(0, -52 + i * 22);
        ctx.lineTo(30 - i * 6, 8 + i * 14);
        ctx.lineTo(-30 + i * 6, 8 + i * 14);
        ctx.closePath();
        ctx.fill();
      });
    },
    rock: () => {
      ctx.fillStyle = '#8d8fa3';
      ctx.beginPath();
      ctx.moveTo(-26, 14); ctx.lineTo(-14, -16); ctx.lineTo(8, -26);
      ctx.lineTo(28, 2); ctx.lineTo(20, 16);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath();
      ctx.moveTo(-14, -16); ctx.lineTo(8, -26); ctx.lineTo(12, -4); ctx.lineTo(-6, 2);
      ctx.closePath();
      ctx.fill();
    },
    'crate-stack': () => {
      const cols = ['#e4572e', '#118ab2', '#06d6a0', '#9b5de5'];
      ctx.fillStyle = cols[(item.hue * 4) | 0];
      ctx.fillRect(-38, -22, 76, 44);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 3;
      for (let i = -30; i <= 30; i += 12) {
        ctx.beginPath();
        ctx.moveTo(i, -22);
        ctx.lineTo(i, 22);
        ctx.stroke();
      }
      ctx.strokeRect(-38, -22, 76, 44);
    },
    lamp: () => {
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 74);
      glow.addColorStop(0, 'rgba(120,230,255,0.5)');
      glow.addColorStop(1, 'rgba(120,230,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 74, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#d9fbff';
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TAU);
      ctx.fill();
    },
    barrel: () => {
      ctx.fillStyle = item.hue > 0.5 ? '#e4572e' : '#37b6ff';
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, TAU);
      ctx.stroke();
    },
  };
  (painters[item.kind] || painters.barrel)();
  ctx.restore();
}

// ---------------------------------------------------------- dynamic parts

const rounded = (ctx, x, y, w, h, r, style) => {
  ctx.fillStyle = style;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
};

export function drawKart(ctx, kart, time) {
  const paint = kart.paint;
  ctx.save();
  ctx.translate(kart.x, kart.y);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(4, 7, 30, 17, kart.angle, 0, TAU);
  ctx.fill();
  ctx.rotate(kart.angle);

  if (kart.starTime > 0) {   // ember aura
    const pulse = 40 + Math.sin(time * 14) * 6;
    const aura = ctx.createRadialGradient(0, 0, 6, 0, 0, pulse);
    aura.addColorStop(0, 'rgba(255,210,80,0.75)');
    aura.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, pulse, 0, TAU);
    ctx.fill();
  }
  if (kart.boostTime > 0 || kart.starTime > 0) {   // exhaust flames
    for (const side of [-9, 9]) {
      const length = 30 + Math.sin(time * 40 + side) * 10;
      const flame = ctx.createLinearGradient(-24, side, -24 - length, side);
      flame.addColorStop(0, '#fff3b0');
      flame.addColorStop(0.4, '#ff9a3d');
      flame.addColorStop(1, 'rgba(255,60,40,0)');
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(-23, side - 6);
      ctx.lineTo(-24 - length, side);
      ctx.lineTo(-23, side + 6);
      ctx.closePath();
      ctx.fill();
    }
  }
  // Wheels; the front pair turns with the steering.
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    rounded(ctx, -10, -5.5, 20, 11, 4, '#17171f');
    ctx.fillStyle = '#c9ccd6';
    ctx.beginPath();
    ctx.arc(0, 0, 3.4, 0, TAU);
    ctx.fill();
    ctx.restore();
  };
  wheel(16, -17, kart.steer * 0.45);
  wheel(16, 17, kart.steer * 0.45);
  wheel(-16, -18, 0);
  wheel(-16, 18, 0);

  // Body shell, side pods, spoiler, nose stripe, seat.
  ctx.fillStyle = paint.color;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(28, -13, 12, -14);
  ctx.lineTo(-14, -16);
  ctx.quadraticCurveTo(-26, -15, -26, -6);
  ctx.lineTo(-26, 6);
  ctx.quadraticCurveTo(-26, 15, -14, 16);
  ctx.lineTo(12, 14);
  ctx.quadraticCurveTo(28, 13, 30, 0);
  ctx.fill();
  rounded(ctx, 8, -15, 16, 6, 3, paint.trim);
  rounded(ctx, 8, 9, 16, 6, 3, paint.trim);
  rounded(ctx, -30, -19, 9, 38, 3, paint.trim);
  rounded(ctx, 14, -4, 14, 8, 4, 'rgba(255,255,255,0.85)');
  rounded(ctx, -16, -10, 20, 20, 6, '#23232e');

  // Driver: suit shoulders, helmet with stripe and visor.
  ctx.fillStyle = paint.trim;
  ctx.beginPath();
  ctx.ellipse(-4, 0, 10, 11, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = paint.helmet;
  ctx.beginPath();
  ctx.arc(-2, 0, 9.5, 0, TAU);
  ctx.fill();
  rounded(ctx, -11, -3.2, 18, 6.4, 3, paint.color);
  rounded(ctx, 3, -6, 5, 12, 2.5, 'rgba(20,30,50,0.85)');
  ctx.restore();

  if (kart.shieldTime > 0) {
    ctx.save();
    ctx.translate(kart.x, kart.y);
    ctx.strokeStyle = 'rgba(130,225,255,0.9)';
    ctx.lineWidth = 3;
    ctx.fillStyle = 'rgba(130,225,255,0.16)';
    ctx.beginPath();
    ctx.arc(0, 0, 36 + Math.sin(time * 6) * 2, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  // Name tag (player marker in orange), readable in screenshots.
  ctx.save();
  ctx.translate(kart.x, kart.y - 40);
  ctx.font = `700 13px ${FONT}`;
  ctx.textAlign = 'center';
  const label = kart.isPlayer ? '▼ YOU' : kart.name;
  const width = ctx.measureText(label).width + 14;
  rounded(ctx, -width / 2, -11, width, 20, 9,
    kart.isPlayer ? 'rgba(255,170,40,0.92)' : 'rgba(20,16,34,0.72)');
  ctx.fillStyle = kart.isPlayer ? '#3a1708' : '#fff6ea';
  ctx.fillText(label, 0, 4);
  ctx.restore();
}

export function drawCrate(ctx, crate, time) {
  if (crate.taken > 0) return;
  const bob = Math.sin(time * 3 + crate.spin) * 3;
  ctx.save();
  ctx.translate(crate.x, crate.y + bob);
  ctx.rotate(Math.sin(crate.spin) * 0.16);
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
  glow.addColorStop(0, 'rgba(255,220,110,0.55)');
  glow.addColorStop(1, 'rgba(255,220,110,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, TAU);
  ctx.fill();
  const body = ctx.createLinearGradient(-20, -20, 20, 20);
  body.addColorStop(0, '#ffe29a');
  body.addColorStop(0.5, '#ffb056');
  body.addColorStop(1, '#ff7b4a');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(-20, -20, 40, 40, 9);
  ctx.fill();
  ctx.strokeStyle = '#fff6ea';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#7a2d12';
  ctx.font = `900 30px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 2);
  ctx.restore();
}

export function drawBoostPad(ctx, pad, time) {
  ctx.save();
  ctx.translate(pad.x, pad.y);
  ctx.rotate(pad.angle);
  rounded(ctx, -34, -52, 68, 104, 10, 'rgba(20,40,60,0.85)');
  ctx.lineCap = 'round';
  ctx.lineWidth = 9;
  for (let i = 0; i < 3; i++) {
    const glow = 0.45 + 0.55 * Math.abs(Math.sin(time * 5 - i * 0.9));
    ctx.strokeStyle = `rgba(80,230,255,${glow})`;
    ctx.beginPath();
    ctx.moveTo(-18 + i * 18, -30);
    ctx.lineTo(2 + i * 18, 0);
    ctx.lineTo(-18 + i * 18, 30);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawSlick(ctx, slick) {
  ctx.save();
  ctx.translate(slick.x, slick.y);
  const blob = (x, y, rx, ry, rot, style) => {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
    ctx.fill();
  };
  blob(0, 0, 30, 21, slick.x % 3, 'rgba(16,14,28,0.88)');
  blob(-8, -6, 13, 6, -0.5, 'rgba(140,200,255,0.35)');
  blob(9, 5, 10, 5, 0.4, 'rgba(255,140,220,0.25)');
  ctx.restore();
}

export function drawCoconut(ctx, p, time) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(3, 6, 15, 8, 0, 0, TAU);
  ctx.fill();
  ctx.rotate(time * 9);
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#96622f';
  ctx.beginPath();
  ctx.arc(-4, -4, 9, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#3d2410';
  for (const [x, y] of [[-4, -3], [4, -3], [0, 4]]) {
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = '#ffb056';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(8, -12);
  ctx.quadraticCurveTo(16, -20, 12, -26);
  ctx.stroke();
  ctx.fillStyle = '#ffe29a';
  ctx.beginPath();
  ctx.arc(12, -27, 4 + Math.sin(time * 30) * 1.6, 0, TAU);
  ctx.fill();
  ctx.restore();
}

// --------------------------------------------------------------------- HUD

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
export const ordinal = (n) => ORDINALS[n - 1] || `${n}th`;
export function fmtTime(seconds) {
  if (!isFinite(seconds)) return '--:--.-';
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

function hudPanel(ctx, x, y, w, h) {
  ctx.fillStyle = 'rgba(22,13,36,0.78)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,120,0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

const text = (ctx, value, x, y, font, style, align = 'left') => {
  ctx.font = font;
  ctx.fillStyle = style;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
};

export function drawHUD(ctx, race) {
  const { karts, player, laps, time, message, subMessage } = race;
  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // Place, lap and clock — top-left.
  hudPanel(ctx, 18, 16, 252, 104);
  text(ctx, ordinal(player.place), 36, 74, `900 54px ${FONT}`, '#ffd98a');
  text(ctx, `LAP ${Math.min(player.lap, laps)}/${laps}`, 150, 52, `800 25px ${FONT}`, '#fff6ea');
  text(ctx, fmtTime(time), 150, 80, `700 19px ${FONT}`, '#f3c9a8');
  text(ctx, `best ${fmtTime(player.bestLap)}`, 150, 104, `600 15px ${FONT}`, '#f3c9a8');

  drawMinimap(ctx, race);

  // Standings under the minimap, paint dot beside every name.
  hudPanel(ctx, VIEW.w - 208, 196, 190, 8 * 27 + 34);
  text(ctx, 'STANDINGS', VIEW.w - 192, 220, `800 16px ${FONT}`, '#ffd98a');
  [...karts].sort((a, b) => a.place - b.place).forEach((kart, i) => {
    const y = 246 + i * 27;
    ctx.fillStyle = kart.paint.color;
    ctx.beginPath();
    ctx.arc(VIEW.w - 182, y - 5, 8, 0, TAU);
    ctx.fill();
    text(ctx, `${kart.place}. ${kart.name}`, VIEW.w - 166, y,
      `${kart.isPlayer ? '800' : '600'} 16.5px ${FONT}`,
      kart.isPlayer ? '#7ee0ff' : '#fff6ea');
    if (kart.finished) {
      text(ctx, 'FIN', VIEW.w - 58, y, `700 13px ${FONT}`, '#ffd98a');
    }
  });

  // Held item — bottom-left, roulette icons while it spins.
  hudPanel(ctx, 18, VIEW.h - 118, 196, 100);
  text(ctx, 'ITEM  [E]', 34, VIEW.h - 92, `800 15px ${FONT}`, '#ffd98a');
  if (player.roulette > 0) {
    const keys = Object.keys(ITEMS);
    const icon = ITEMS[keys[Math.floor(time * 12) % keys.length]].icon;
    text(ctx, icon, 116, VIEW.h - 34, '52px sans-serif', '#fff6ea', 'center');
  } else if (player.item) {
    text(ctx, ITEMS[player.item].icon, 72, VIEW.h - 34, '52px sans-serif', '#fff6ea', 'center');
    text(ctx, ITEMS[player.item].label, 108, VIEW.h - 52, `800 17px ${FONT}`, '#fff6ea');
    text(ctx, ITEMS[player.item].blurb, 108, VIEW.h - 32, `600 13px ${FONT}`, '#f3c9a8');
  } else {
    text(ctx, 'drive through a ? crate', 116, VIEW.h - 48,
      `700 17px ${FONT}`, 'rgba(255,246,234,0.5)', 'center');
  }

  // Speedometer — bottom-right, drift state called out above it.
  const kmh = Math.round(Math.abs(player.speed) * 0.24);
  hudPanel(ctx, VIEW.w - 208, VIEW.h - 118, 190, 100);
  text(ctx, String(kmh), VIEW.w - 78, VIEW.h - 58, `900 46px ${FONT}`,
    player.boostTime > 0 ? '#7ee0ff' : '#fff6ea', 'right');
  text(ctx, 'km/h', VIEW.w - 34, VIEW.h - 58, `700 16px ${FONT}`, '#f3c9a8', 'right');
  rounded(ctx, VIEW.w - 192, VIEW.h - 44, 158, 12, 6, 'rgba(255,255,255,0.16)');
  const bar = ctx.createLinearGradient(VIEW.w - 192, 0, VIEW.w - 34, 0);
  bar.addColorStop(0, '#06d6a0');
  bar.addColorStop(0.65, '#ffd166');
  bar.addColorStop(1, '#ff6b4a');
  const ratio = Math.min(1, Math.abs(player.speed) / 685);
  rounded(ctx, VIEW.w - 192, VIEW.h - 44, 158 * ratio, 12, 6, bar);
  if (player.drifting) {
    const maxed = player.driftTier >= 2;
    text(ctx, maxed ? 'DRIFT BOOST MAX!' : 'DRIFTING…', VIEW.w - 34, VIEW.h - 92,
      `900 17px ${FONT}`,
      maxed ? '#ff9a3d' : player.driftTier === 1 ? '#7ee0ff' : '#fff6ea', 'right');
  }

  // Centre announcements: countdown, final lap, wrong way, finish.
  if (message) {
    ctx.textAlign = 'center';
    ctx.font = `900 64px ${FONT}`;
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(30,12,40,0.85)';
    ctx.strokeText(message, VIEW.w / 2, 168);
    const gradient = ctx.createLinearGradient(0, 108, 0, 172);
    gradient.addColorStop(0, '#ffe9a8');
    gradient.addColorStop(1, '#ff7b4a');
    ctx.fillStyle = gradient;
    ctx.fillText(message, VIEW.w / 2, 168);
    if (subMessage) {
      ctx.font = `800 26px ${FONT}`;
      ctx.lineWidth = 6;
      ctx.strokeText(subMessage, VIEW.w / 2, 206);
      ctx.fillStyle = '#fff6ea';
      ctx.fillText(subMessage, VIEW.w / 2, 206);
    }
  }
  ctx.restore();
}

function drawMinimap(ctx, race) {
  const { track, karts } = race;
  const w = 190, h = 162, x = VIEW.w - 208, y = 16;
  hudPanel(ctx, x, y, w, h);
  const sx = (w - 24) / WORLD.w, sy = (h - 24) / WORLD.h;
  const px = (wx) => x + 12 + wx * sx;
  const py = (wy) => y + 12 + wy * sy;
  ctx.save();
  // Shortcut as a dashed amber chord, then the circuit outline.
  ctx.beginPath();
  track.cut.forEach((p, i) => (i === 0 ? ctx.moveTo(px(p.x), py(p.y)) : ctx.lineTo(px(p.x), py(p.y))));
  ctx.strokeStyle = 'rgba(255,190,110,0.8)';
  ctx.lineWidth = 3;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 4) {
    const c = track.line[i % SAMPLES];
    if (i === 0) ctx.moveTo(px(c.x), py(c.y)); else ctx.lineTo(px(c.x), py(c.y));
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255,246,234,0.9)';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(60,50,80,0.9)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  for (const kart of karts) {
    ctx.fillStyle = kart.paint.color;
    ctx.strokeStyle = kart.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = kart.isPlayer ? 2.5 : 1;
    ctx.beginPath();
    ctx.arc(px(kart.x), py(kart.y), kart.isPlayer ? 6 : 4.5, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
