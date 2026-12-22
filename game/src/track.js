// Circuits and their geometry.
//
// A circuit starts as hand-placed control points joined by a closed
// Catmull-Rom spline. At load we bake that spline into one dense table
// of centreline samples (position, tangent, normal, curvature), and
// physics, AI, lap counting and the minimap all read the same table —
// so the road you see painted is exactly the road you drive on.

export const WORLD = { w: 2600, h: 1800 };
export const ROAD_HALF = 96;   // asphalt half-width, world units
export const SAMPLES = 720;    // centreline samples per lap

// The two circuits. `cut` describes a dirt shortcut chord that skips
// one slow corner: shorter, but loose unless you boost across it.
// crateRows / boostPads / startAt are fractions of a lap.
export const TRACKS = [
  {
    id: 'senja',
    name: 'Senja Coast',
    tag: 'Sunset seaside — long main straight, east hairpin, palm-grove shortcut',
    night: false,
    points: [
      [1054, 1503], [1300, 1542], [1551, 1515], [1780, 1446], [1975, 1345],
      [2123, 1214], [2176, 1058], [2164, 905], [2162, 755], [2098, 605],
      [1911, 507], [1660, 430], [1527, 353], [1300, 286], [1066, 338],
      [873, 423], [640, 470], [469, 592], [391, 746], [378, 905],
      [452, 1053], [577, 1177], [679, 1309], [839, 1425],
    ],
    cut: { from: 0.235, to: 0.355, via: [[1990, 1010], [1990, 800]] },
    crateRows: [0.10, 0.26, 0.48, 0.68, 0.87],
    boostPads: [0.17, 0.56, 0.94],
    startAt: 0.03,
  },
  {
    id: 'harbor',
    name: 'Neon Harbor',
    tag: 'Night docks — neon edges, double chicane, container-yard cut',
    night: true,
    points: [
      [1058, 1494], [1300, 1492], [1541, 1491], [1780, 1446], [1938, 1320],
      [2032, 1180], [2153, 1054], [2222, 905], [2144, 758], [2015, 636],
      [1880, 470], [1780, 364], [1539, 325], [1300, 330], [1061, 325],
      [820, 364], [640, 470], [577, 633], [442, 755], [359, 905],
      [428, 1057], [552, 1186], [652, 1327], [815, 1452],
    ],
    cut: { from: 0.29, to: 0.41, via: [[1960, 820], [1920, 640]] },
    crateRows: [0.10, 0.27, 0.50, 0.70, 0.88],
    boostPads: [0.18, 0.58, 0.95],
    startAt: 0.03,
  },
];

// mulberry32: tiny deterministic RNG, so scenery and screenshot staging
// come out identical on every run.
export function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One point on a Catmull-Rom segment p1→p2, with p0/p3 as neighbours.
function splinePoint(p0, p1, p2, p3, t) {
  const axis = (i) => 0.5 * (
    2 * p1[i]
    + (-p0[i] + p2[i]) * t
    + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t * t
    + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t * t * t
  );
  return [axis(0), axis(1)];
}

// Bake the spline into SAMPLES centreline points spaced evenly by arc
// length, so one sample step means the same distance everywhere — lap
// progress, AI lookahead and timing all rely on that.
function bakeCentreline(points) {
  const count = points.length;
  const DENSE = 6000;
  const dense = [];
  for (let i = 0; i < DENSE; i++) {
    const f = (i / DENSE) * count;
    const seg = Math.floor(f) % count;
    const at = (k) => points[(seg + k + count) % count];
    dense.push(splinePoint(at(-1), at(0), at(1), at(2), f - Math.floor(f)));
  }
  const cumulative = [0];
  for (let i = 1; i <= DENSE; i++) {
    const [ax, ay] = dense[i - 1];
    const [bx, by] = dense[i % DENSE];
    cumulative.push(cumulative[i - 1] + Math.hypot(bx - ax, by - ay));
  }
  const lapLength = cumulative[DENSE];
  const line = [];
  let cursor = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const want = (i / SAMPLES) * lapLength;
    while (cursor < DENSE - 1 && cumulative[cursor + 1] < want) cursor++;
    const span = (cumulative[cursor + 1] - cumulative[cursor]) || 1;
    const t = (want - cumulative[cursor]) / span;
    const [ax, ay] = dense[cursor % DENSE];
    const [bx, by] = dense[(cursor + 1) % DENSE];
    line.push({
      x: ax + (bx - ax) * t, y: ay + (by - ay) * t,
      tx: 0, ty: 0, nx: 0, ny: 0, curve: 0, dist: want,
    });
  }
  // Tangents from neighbours, normals across, then signed curvature as
  // the heading change over a ±6-sample window (AI braking reads this).
  let length = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const here = line[i];
    const next = line[(i + 1) % SAMPLES];
    const prev = line[(i - 1 + SAMPLES) % SAMPLES];
    const dx = next.x - prev.x, dy = next.y - prev.y;
    const mag = Math.hypot(dx, dy) || 1;
    here.tx = dx / mag; here.ty = dy / mag;
    here.nx = -here.ty; here.ny = here.tx;
    length += Math.hypot(next.x - here.x, next.y - here.y);
    here.dist = length;
  }
  for (let i = 0; i < SAMPLES; i++) {
    const before = line[(i - 6 + SAMPLES) % SAMPLES];
    const after = line[(i + 6) % SAMPLES];
    const cross = before.tx * after.ty - before.ty * after.tx;
    const dot = before.tx * after.tx + before.ty * after.ty;
    line[i].curve = Math.atan2(cross, dot);
  }
  return { line, length };
}

// Build everything placed relative to the centreline: crate rows, boost
// pads, the shortcut polyline, the eight grid slots, seeded scenery.
export function buildTrack(def) {
  const { line, length } = bakeCentreline(def.points);
  const sampleAt = (frac) => line[Math.floor(frac * SAMPLES) % SAMPLES];

  const crates = [];
  for (const frac of def.crateRows) {
    const c = sampleAt(frac);
    for (const lane of [-52, 0, 52]) {
      crates.push({
        x: c.x + c.nx * lane, y: c.y + c.ny * lane,
        angle: Math.atan2(c.ty, c.tx), taken: 0, spin: Math.random() * 6,
      });
    }
  }
  const pads = def.boostPads.map((frac) => {
    const c = sampleAt(frac);
    return { x: c.x, y: c.y, tx: c.tx, ty: c.ty, angle: Math.atan2(c.ty, c.tx) };
  });

  const cutStart = sampleAt(def.cut.from);
  const cutEnd = sampleAt(def.cut.to);
  const cut = [
    { x: cutStart.x, y: cutStart.y },
    ...def.cut.via.map(([x, y]) => ({ x, y })),
    { x: cutEnd.x, y: cutEnd.y },
  ];

  // Grid: two staggered columns behind the start line. Progress is
  // measured from the line, so slots start a few samples negative and
  // crossing the line begins lap 1 cleanly.
  const metresPerSample = length / SAMPLES;
  const grid = [];
  for (let i = 0; i < 8; i++) {
    const back = 70 + Math.floor(i / 2) * 86;
    const backSamples = Math.round(back / metresPerSample);
    const idx = ((Math.floor(def.startAt * SAMPLES) - backSamples) % SAMPLES + SAMPLES) % SAMPLES;
    const c = line[idx];
    const lane = i % 2 === 0 ? -46 : 46;
    grid.push({
      x: c.x + c.nx * lane, y: c.y + c.ny * lane,
      angle: Math.atan2(c.ty, c.tx), idx,
      progress: -backSamples,
    });
  }

  return {
    def, line, length, crates, pads, cut, grid,
    scenery: scatterScenery(def, line, cut),
    start: sampleAt(def.startAt),
  };
}

// Nearest centreline sample to (x, y). With a hint (the kart's last
// sample) we search a ±80 window, so a kart between two nearby stretches
// of road never snaps its lap progress onto the wrong stretch; the
// window is still wide enough to follow the shortcut rejoining ahead.
export function nearestOnTrack(track, x, y, hintIdx = null) {
  const { line } = track;
  const from = hintIdx === null ? 0 : hintIdx - 80;
  const to = hintIdx === null ? SAMPLES : hintIdx + 81;
  let best = 0, bestSq = Infinity;
  for (let k = from; k < to; k++) {
    const i = ((k % SAMPLES) + SAMPLES) % SAMPLES;
    const dx = x - line[i].x, dy = y - line[i].y;
    const sq = dx * dx + dy * dy;
    if (sq < bestSq) { bestSq = sq; best = i; }
  }
  const point = line[best];
  return {
    idx: best,
    dist: Math.sqrt(bestSq),
    side: (x - point.x) * point.nx + (y - point.y) * point.ny,
    point,
  };
}

// Shortest distance from a point to the shortcut polyline.
export function distanceToCut(track, x, y) {
  let best = Infinity;
  for (let i = 0; i < track.cut.length - 1; i++) {
    const a = track.cut[i], b = track.cut[i + 1];
    const abx = b.x - a.x, aby = b.y - a.y;
    const t = Math.max(0, Math.min(1,
      ((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby || 1)));
    best = Math.min(best, Math.hypot(x - (a.x + abx * t), y - (a.y + aby * t)));
  }
  return best;
}

// What is under the wheels right now: 'road' full grip, 'cut' loose
// dirt, 'rough' grass/sand that drags hard, 'wall' past the barrier.
export function surfaceAt(track, x, y, hintIdx = null) {
  const near = nearestOnTrack(track, x, y, hintIdx);
  if (near.dist <= ROAD_HALF) return { kind: 'road', near };
  if (distanceToCut(track, x, y) <= 58) return { kind: 'cut', near };
  if (near.dist <= ROAD_HALF + 130) return { kind: 'rough', near };
  return { kind: 'wall', near };
}

// Seeded decorations that keep clear of the asphalt and the shortcut.
function scatterScenery(def, line, cut) {
  const rng = seededRng(def.night ? 4242 : 1717);
  const clearOfRoad = (x, y, pad) => {
    for (let i = 0; i < SAMPLES; i += 4) {
      const dx = x - line[i].x, dy = y - line[i].y;
      if (dx * dx + dy * dy < pad * pad) return false;
    }
    return cut.every((p) => {
      const dx = x - p.x, dy = y - p.y;
      return dx * dx + dy * dy >= 130 * 130;
    });
  };
  const kindFor = (roll) => (def.night
    ? (roll < 0.45 ? 'crate-stack' : roll < 0.75 ? 'lamp' : 'barrel')
    : (roll < 0.5 ? 'palm' : roll < 0.8 ? 'pine' : 'rock'));
  const items = [];
  let guard = 0;
  while (items.length < 240 && guard++ < 4000) {
    const x = 60 + rng() * (WORLD.w - 120);
    const y = 60 + rng() * (WORLD.h - 120);
    if (!clearOfRoad(x, y, ROAD_HALF + 56)) continue;
    items.push({
      x, y, s: 0.7 + rng() * 0.9, rot: rng() * Math.PI * 2,
      kind: kindFor(rng()), hue: rng(),
    });
  }
  return items;
}
