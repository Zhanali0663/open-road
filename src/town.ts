// The island's man-made things: one medium town, farms in the country, dirt tracks, events.
// Data only (no pictures), so it is identical on every graphics level and usable by tests.
import type { Terrain } from './terrain.ts';

export const STREET_HALF = 6;          // half width of a street
export const WALK = 10.2;              // outer edge of the pavement, from the street centre
export const HALF = 450;               // the town reaches this far from the middle
export const TOWN = { x0: -466, x1: 466, z0: -466, z1: 466 };
export const FLOOR = 3, BAY = 3.2;     // one storey and one window, metres

const LINES = [-450, -360, -270, -180, -90, 0, 90, 180, 270, 360, 450];
export const STREETS: [number, number, number, number][] = [];
for (const at of LINES) {
  // streets stop at the square with the drift pad
  if (at === 0) STREETS.push([-HALF, 0, -159.8, 0], [0, 0, HALF, 0]);   // up to the edge of the pad
  else STREETS.push([-HALF, at, HALF, at]);
  if (at === -90) STREETS.push([-90, -HALF, -90, -74.6], [-90, 74.6, -90, HALF]);
  else if (at !== 0) STREETS.push([at, -HALF, at, HALF]);   // x = 0 is the main road itself
}

export interface Rect { x0: number; z0: number; x1: number; z1: number; }
/** The paved rectangle of a street, or a strip beside it: `side` metres from its middle, `end` past its outer ends. */
export function streetRect([x0, z0, x1, z1]: [number, number, number, number], side0 = -STREET_HALF, side1 = STREET_HALF, end = STREET_HALF): Rect {
  const past = (v: number) => Math.abs(v) === HALF ? end : 0;      // corners of the town are closed
  return z0 === z1
    ? { x0: x0 - past(x0), x1: x1 + past(x1), z0: z0 + side0, z1: z0 + side1 }
    : { x0: x0 + side0, x1: x0 + side1, z0: z0 - past(z0), z1: z1 + past(z1) };
}
/** What is left of a rectangle after cutting others out of it, as rectangles that do not overlap. */
export function cutRect(rect: Rect, cutters: Rect[]): Rect[] {
  let left = [rect];
  for (const c of cutters) left = left.flatMap(r => {
    if (c.x0 >= r.x1 || c.x1 <= r.x0 || c.z0 >= r.z1 || c.z1 <= r.z0) return [r];
    const out: Rect[] = [], x0 = Math.max(r.x0, c.x0), x1 = Math.min(r.x1, c.x1);
    if (r.x0 < x0) out.push({ ...r, x1: x0 });
    if (x1 < r.x1) out.push({ ...r, x0: x1 });
    if (r.z0 < c.z0) out.push({ x0, x1, z0: r.z0, z1: c.z0 });
    if (c.z1 < r.z1) out.push({ x0, x1, z0: c.z1, z1: r.z1 });
    return out;
  });
  return left;
}

export interface Lane { id: string; paved: boolean; points: [number, number][]; }
const lane = (id: string, paved: boolean, points: [number, number][]): Lane => ({ id, paved, points });
/**
 * Country roads and gravel tracks, besides the main loop. Where two of them meet they share a point,
 * so a race course can turn from one onto the other.
 */
export const LANES: Lane[] = [
  lane('west', true, [[-450, 0], [-800, 40], [-1150, 320], [-1550, 520], [-1600, 950], [-1200, 1250], [-700, 1050], [-450, 450]]),
  lane('southwest', true, [[-450, -360], [-850, -520], [-1400, -620], [-1680, -1050], [-1350, -1450], [-700, -1550], [-200, -1200], [0, -580]]),
  lane('north', true, [[0, 580], [-260, 900], [-200, 1350], [250, 1650], [800, 1500], [839.4, 878.6]]),
  lane('farms', true, [[450, 0], [700, 60], [1050, -150]]),
  lane('dunes', false, [[1200, 420], [1500, 250], [1800, -50], [1790, -320], [1450, -250]]),
  lane('fields', false, [[-1150, 320], [-1350, -100], [-1150, -350], [-1400, -620]]),
  lane('woods', false, [[-700, 1050], [-850, 1400], [-550, 1650], [-200, 1350]]),
  lane('hills', false, [[760, -1600], [500, -1800], [-100, -1780], [-700, -1550]]),
  lane('wild', false, [[1100, -1400], [1500, -1500], [1800, -1150], [1580, -950]]),
  lane('meadow', false, [[360, 860], [500, 1200], [950, 1250], [1300, 1150]]),
  lane('grove', false, [[-850, -520], [-700, -800], [-850, -1100], [-700, -1550]]),

  // the mountain in the north-west: hairpins up to the summit and a long way down behind it
  lane('pass', true, [[-1200, 1250], [-1450, 1330], [-1800, 1335], [-2060, 1375], [-2125, 1450], [-2055, 1520], [-1800, 1505],
    [-1530, 1500], [-1455, 1575], [-1525, 1645], [-1750, 1655], [-1990, 1650], [-2070, 1720], [-2000, 1790], [-1850, 1810],
    [-1650, 1850], [-1500, 1970], [-1420, 2150], [-1200, 2300], [-850, 2220], [-560, 1980], [-550, 1650]]),
  lane('summit', false, [[-1850, 1810], [-2050, 1960], [-2250, 1850], [-2350, 1550], [-2300, 1200], [-1950, 1050], [-1600, 950]]),
  lane('highnorth', true, [[250, 1650], [150, 2100], [-300, 2400], [-800, 2450], [-1200, 2300]]),
  // the lake in the north-east and the ridge above it
  lane('lake', true, [[800, 1500], [1200, 1700], [1500, 1600], [1950, 1530], [2350, 1720], [2440, 2150], [2150, 2450],
    [1700, 2450], [1350, 2200], [1200, 1700]]),
  lane('descent', true, [[1500, 1600], [1700, 1350], [1850, 1150], [1620, 950]]),
  lane('ridge', true, [[1850, 1150], [2150, 1170], [2330, 980], [2190, 720], [2140, 400], [2160, 0], [2090, -340], [2310, -600],
    [2130, -870], [1800, -1150]]),
  lane('stairs', false, [[1500, 250], [1790, 330], [1930, 500], [1830, 640], [1990, 750], [2190, 720]]),
  lane('gully', false, [[1800, -50], [1970, -20], [2020, -190], [1910, -300], [1950, -430], [2090, -340]]),
  // the flat-topped hill in the west
  lane('mesa', true, [[-1550, 520], [-1900, 330], [-2300, 140], [-2520, -350], [-2340, -780], [-1950, -930], [-1680, -1050]]),
  lane('cliffs', false, [[-1350, -100], [-1700, -130], [-1980, -380], [-2250, -330], [-2520, -350]]),
  lane('canyon', false, [[-2300, 140], [-2040, -80], [-1980, -380], [-2050, -650], [-1950, -930]]),
  // the far south: an outer ring past the small lake and over the gorge
  lane('south', true, [[-1350, -1450], [-1700, -1850], [-1550, -2300], [-1150, -2560], [-600, -2620], [-100, -2450],
    [400, -2540], [900, -2350], [1500, -2320], [1920, -1900], [1800, -1150]]),
  lane('lakeside', true, [[-700, -1550], [-470, -1930], [-430, -2270], [-600, -2620]]),
  lane('shore', false, [[-700, -1550], [-1130, -1880], [-1290, -2230], [-1150, -2560]]),
  lane('knolls', false, [[-100, -1780], [-260, -2060], [60, -2250], [-100, -2450]]),
  lane('saddle', false, [[500, -1800], [380, -2100], [640, -2260], [900, -2350]]),
  lane('pines', false, [[1500, -1500], [1640, -1850], [1500, -2320]]),
  // ways in and out of the town, and links across the countryside
  lane('westgate', true, [[-450, 270], [-780, 400], [-1150, 320]]),
  lane('northgate', true, [[270, 450], [300, 680], [360, 860]]),
  lane('southgate', true, [[180, -450], [230, -570], [320, -640]]),
  lane('eastgate', true, [[450, -180], [690, -330], [940, -290], [1050, -150]]),
  lane('grovegate', false, [[-270, -450], [-420, -690], [-700, -800]]),
  lane('crosscut', false, [[-800, 40], [-930, -240], [-850, -520]]),
  lane('brook', false, [[-200, 1350], [60, 1120], [360, 860]]),
  lane('millway', false, [[-260, 900], [-480, 1040], [-700, 1050]]),
  lane('orchard', false, [[1450, -250], [1360, -690], [1200, -1050]]),
  // short links across what used to be empty country
  lane('pond', false, [[-450, 450], [-440, 700], [-260, 900]]),
  lane('badlands', false, [[-1950, -930], [-2100, -1350], [-1960, -1680], [-1700, -1850]]),
  lane('outback', false, [[2130, -870], [2450, -1300], [2340, -1740], [1920, -1900]]),
  lane('riverway', true, [[150, 2100], [550, 2270], [950, 2320], [1350, 2200]]),
  lane('hollow', false, [[-200, -1200], [80, -1480], [-100, -1780]]),
  lane('heights', false, [[-2300, 1200], [-2520, 800], [-2450, 420], [-2300, 140]]),
  lane('meander', false, [[1050, -150], [1180, 130], [1200, 420]]),
  lane('shortcut', false, [[400, -2540], [480, -2330], [640, -2260]]),
];
/** A wooden jump with a slope on both sides, so it can be taken either way and nothing is run into head-on.
 *  Corners around (x, z), which lies at height 0; `reach` is the length of one slope; the ends follow the ground. */
export function rampShape(ground: (x: number, z: number) => number, x: number, z: number, yaw: number,
  rise: number, reach: number, half: number) {
  const y = ground(x, z), sin = Math.sin(yaw), cos = Math.cos(yaw);
  const [a, b] = [-reach, reach].map(d => ground(x + sin * d, z + cos * d) - y);
  return new Float32Array([-half, a, -reach, half, a, -reach, -half, rise, 0, half, rise, 0, -half, b, reach, half, b, reach]);
}
export const RAMP_FACES = [0, 2, 3, 0, 3, 1, 2, 4, 5, 2, 5, 3, 0, 4, 2, 1, 3, 5];

/** Jumps on the gravel roads: which road and how far along it. */
const JUMPS: [string, number][] = [['woods', 0.3], ['wild', 0.7], ['grove', 0.3], ['cliffs', 0.7], ['shore', 0.35], ['pines', 0.6],
  ['badlands', 0.5], ['outback', 0.45], ['heights', 0.55], ['hollow', 0.5]];

/** Smooth points of the lane with this name. */
export const laneLine = (id: string, step?: number) => lanePath(LANES.find(l => l.id === id)!.points, step);

export type SiteKind = 'sawmill' | 'camp' | 'fair' | 'hayfarm' | 'scrapyard';
/**
 * Places to remember in what were bare stretches of country: each stands beside a road (`road` is the spot on it),
 * away from houses, so a car can cut in from any side. Nothing grows there. `jump`: a ramp through the middle.
 */
export const SITES: { kind: SiteKind; x: number; z: number; yaw: number; road: [number, number]; jump?: boolean }[] = [
  { kind: 'hayfarm', x: -234, z: 1140, yaw: 0.14, road: [-272, 1145], jump: true },
  { kind: 'camp', x: 339, z: -2084, yaw: 3.08, road: [377, -2081] },
  { kind: 'scrapyard', x: -2263, z: -367, yaw: -1.55, road: [-2262, -329], jump: true },
  { kind: 'fair', x: 1616, z: -261, yaw: -1.28, road: [1605, -298] },
  { kind: 'sawmill', x: 873, z: 2361, yaw: 1.56, road: [874, 2323], jump: true },
  { kind: 'camp', x: -2031, z: 1036, yaw: 1.86, road: [-2020, 1072] },
  { kind: 'hayfarm', x: -957, z: -183, yaw: -2.85, road: [-920, -194], jump: true },
  { kind: 'fair', x: 1094, z: 1183, yaw: 1.87, road: [1105, 1219], jump: true },
  { kind: 'sawmill', x: 1401, z: -1543, yaw: 1.7, road: [1406, -1506], jump: true },
  { kind: 'scrapyard', x: 1159, z: 257, yaw: 0.05, road: [1197, 255], jump: true },
];
export const SITE_CLEAR = 28;        // m round the middle of a site
export const atSite = (x: number, z: number) => SITES.some(s => Math.abs(x - s.x) < SITE_CLEAR && Math.abs(z - s.z) < SITE_CLEAR);

/** A river across the east of the map: every road that meets it gets a bridge. */
export const RIVER: [number, number][] = [
  [860, 3072], [760, 2300], [620, 1500], [720, 1050], [560, 620], [640, 250], [850, -20], [880, -450], [980, -900], [900, -1350],
  [1010, -2050], [1100, -2550], [1000, -3072],
];

/** Smooth points every few metres along a lane. */
export function lanePath(points: [number, number][], step = 3): [number, number][] {
  const out: [number, number][] = [];
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const n = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step);
    for (let s = 0; s < n; s++) {
      const t = s / n;
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t
        + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t)) as [number, number]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function streetDistance(x: number, z: number) {
  let best = 1000;
  for (const [x0, z0, x1, z1] of STREETS) {
    const d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
    if (d < best) best = d;
  }
  return best;
}
export const inTown = (x: number, z: number) => x > TOWN.x0 && x < TOWN.x1 && z > TOWN.z0 && z < TOWN.z1;

export type BlockKind = 'centre' | 'mixed' | 'houses' | 'industry' | 'park';
export interface Block { x0: number; z0: number; x1: number; z1: number; kind: BlockKind; }

export function blocks(): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < LINES.length - 1; i++)
    for (let j = 0; j < LINES.length - 1; j++) {
      const x0 = LINES[i], x1 = LINES[i + 1], z0 = LINES[j], z1 = LINES[j + 1];
      if (x0 >= -180 && x1 <= 0 && z0 >= -90 && z1 <= 90) continue;    // the square
      const d = Math.hypot((x0 + x1) / 2, (z0 + z1) / 2);
      const kind: BlockKind = (i * 7 + j * 3) % 11 === 4 ? 'park'
        : x0 >= 270 && z1 <= -180 ? 'industry' : d < 210 ? 'centre' : d < 350 ? 'mixed' : 'houses';
      out.push({ x0, z0, x1, z1, kind });
    }
  return out;
}

export type Style = 'brick' | 'sandbrick' | 'cream' | 'blue' | 'panel' | 'glass' | 'metal' | 'shop'
  | 'wood' | 'stone' | 'white' | 'barn' | 'yellow' | 'green';
export interface Building {
  x0: number; z0: number; x1: number; z1: number; y: number; floors: number;
  style: Style; house: boolean; shop: boolean;
  /** shape: a slimmer upper part, bays sticking out, a sloped roof, a church spire */
  setback?: boolean; bays?: boolean; sloped?: boolean; spire?: boolean;
}
export interface Spot { x: number; z: number; yaw: number; }
export interface Layout {
  buildings: Building[]; fences: Spot[]; lamps: Spot[]; boards: Spot[]; traps: Spot[];
  ramps: Spot[]; mills: Spot[];
  /** trees planted by people: streets and parks */
  trees: Spot[];
  /** nothing should grow here */
  blocked(x: number, z: number): boolean;
  /** a building (or its doorstep) is here */
  built(x: number, z: number): boolean;
}

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function layout(terrain: Terrain): Layout {
  const rnd = seeded(2024);
  const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)];
  const out: Layout = { buildings: [], fences: [], lamps: [], boards: [], traps: [], ramps: [], mills: [], trees: [], blocked: () => false, built: () => false };
  const { buildings, fences, trees } = out;

  const clear = (x0: number, z0: number, x1: number, z1: number, gap = 10.4) => {
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const x = x0 + (x1 - x0) * i / 4, z = z0 + (z1 - z0) * j / 4;
        if (terrain.distanceToRoad(x, z) < gap || terrain.trackDistance(x, z) < 6) return false;
      }
    return true;
  };
  /** A straight run of fence panels, skipping any that would stand on a road. */
  const fence = (ax: number, az: number, bx: number, bz: number) => {
    const length = Math.hypot(bx - ax, bz - az), n = Math.floor(length / 2.3);
    for (let i = 0; i < n && fences.length < 1100; i++) {
      const t = (i + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (terrain.distanceToRoad(x, z) > 8.6 && terrain.trackDistance(x, z) > 4)
        fences.push({ x, z, yaw: Math.atan2(-(bz - az), bx - ax) });
    }
  };
  const houseStyle = () => pick<Style>(['cream', 'blue', 'sandbrick', 'brick', 'wood', 'wood', 'stone', 'white', 'yellow', 'green']);

  // --- the town: towers in the middle, then mid-rise, then houses with gardens ---
  for (const b of blocks()) {
    if (b.kind === 'park') {
      for (let x = b.x0 + 18; x < b.x1 - 14; x += 11)
        for (let z = b.z0 + 18; z < b.z1 - 14; z += 11)
          if (rnd() < 0.6) trees.push({ x: x + rnd() * 5, z: z + rnd() * 5, yaw: rnd() * 7 });
      continue;
    }
    const house = b.kind === 'houses';
    const m = WALK + (house ? 3.5 : 1.2);
    const x0 = b.x0 + m, x1 = b.x1 - m, z0 = b.z0 + m, z1 = b.z1 - m;
    const add = (v: Building) => { if (clear(v.x0, v.z0, v.x1, v.z1)) buildings.push(v); };
    if (b.kind === 'industry') {
      for (let x = x0; x + 22 <= x1 + 0.1; x += 30)
        for (let z = z0; z + 19.2 <= z1 + 0.1; z += 30)
          add({ x0: x, z0: z, x1: x + 22.4, z1: z + 19.2, y: 0, floors: pick([2, 3]), style: 'metal', house: false, shop: false, sloped: rnd() < 0.5 });
      continue;
    }
    const depth = house ? 8 : 12;
    for (const side of [0, 1, 2, 3]) {
      const along = side < 2;
      let s = along ? x0 : z0 + depth + 4;
      const end = along ? x1 : z1 - depth - 4;
      while (true) {
        const width = BAY * (house ? pick([3, 3, 4]) : pick([3, 4, 5, 6]));
        if (s + width > end) break;
        const floors = house ? pick([1, 2, 2]) : b.kind === 'centre' ? pick([5, 6, 8, 10, 12, 16]) : pick([3, 3, 4, 5, 6]);
        const style = house ? houseStyle()
          : floors >= 8 ? pick<Style>(['glass', 'glass', 'panel', 'cream']) : pick<Style>(['brick', 'sandbrick', 'cream', 'blue', 'panel', 'white', 'yellow', 'green', 'stone']);
        const deep = house ? depth : depth - pick([0, 0, 1.5, 3]);
        const shape = {
          y: 0, floors, style, house, shop: !house && rnd() < 0.7,
          setback: !house && floors >= 6, bays: !house && floors < 9 && rnd() < 0.55, sloped: !house && floors <= 4 && rnd() < 0.5,
        };
        const back = !house && rnd() < 0.25 ? 1.6 : 0;          // some stand back from the line
        if (side === 0) add({ x0: s, z0: z0 + back, x1: s + width, z1: z0 + back + deep, ...shape });
        if (side === 1) add({ x0: s, z0: z1 - back - deep, x1: s + width, z1: z1 - back, ...shape });
        if (side === 2) add({ x0: x0 + back, z0: s, x1: x0 + back + deep, z1: s + width, ...shape });
        if (side === 3) add({ x0: x1 - back - deep, z0: s, x1: x1 - back, z1: s + width, ...shape });
        s += width + (house ? 6 + rnd() * 4 : rnd() < 0.7 ? 0.4 : 5);
      }
    }
    if (house) {
      const f = WALK + 0.6;
      // fences on one pavement side of every other block, so there is plenty to drive through but not a maze
      if (rnd() < 0.55) {
        const z = rnd() < 0.5 ? b.z0 + f : b.z1 - f;
        fence(b.x0 + f, z, b.x0 + 38, z); fence(b.x1 - 38, z, b.x1 - f, z);
      }
      for (let k = 0; k < 6; k++) trees.push({ x: b.x0 + 30 + rnd() * 30, z: b.z0 + 30 + rnd() * 30, yaw: rnd() * 7 });
    }
  }

  // --- villages, farms and cottages in the country ---
  const water = terrain.map.water ?? -1e9;
  const taken = (x: number, z: number, gap: number) => buildings.some(b => Math.abs((b.x0 + b.x1) / 2 - x) < gap && Math.abs((b.z0 + b.z1) / 2 - z) < gap);
  /** A house on open ground; returns false where it would not fit. */
  const cottage = (x: number, z: number, yard: boolean, floors: number, extra: Partial<Building> = {}) => {
    if (Math.abs(x) < 500 && Math.abs(z) < 500) return false;
    const edge = terrain.size / 2 - 500;
    if (Math.abs(x) > edge || Math.abs(z) > edge) return false;
    const corners = [[-14, -12], [14, -12], [14, 12], [-14, 12]].map(([u, v]) => terrain.height(x + u, z + v));
    const y = terrain.height(x, z);
    if (y < water + 2 || Math.max(...corners) - Math.min(...corners) > 7 || !clear(x - 14, z - 12, x + 14, z + 12, 11) || taken(x, z, 24)) return false;
    // stand on the highest ground under the walls, so no floor is buried; the plinth fills the low side
    const under = (x0: number, x1: number, z0: number, z1: number) =>
      [0, 0.5, 1].flatMap(i => [0, 0.5, 1].map(j => terrain.height(x0 + (x1 - x0) * i, z0 + (z1 - z0) * j)));
    const floor = under(x - 8, x + 8, z - 4, z + 4);
    if (Math.max(...floor) - Math.min(...floor) > 2.8) return false;
    const base = Math.max(...floor);
    buildings.push({ x0: x - 4.8, z0: z - 4, x1: x + 4.8, z1: z + 4, y: base, floors, style: houseStyle(), house: true, shop: false, ...extra });
    if (yard) {
      if (rnd() < 0.5) buildings.push({ x0: x + 9, z0: z - 8, x1: x + 15.4, z1: z - 1, y: Math.max(...under(x + 9, x + 15.4, z - 8, z - 1)), floors: 1, style: rnd() < 0.7 ? 'barn' : 'metal', house: true, shop: false });
      fence(x - 14, z - 12, x + 14, z - 12); fence(x - 14, z + 12, x - 4, z + 12);
      for (let k = 0; k < 3; k++) trees.push({ x: x - 12 + rnd() * 6, z: z + 4 + rnd() * 6, yaw: rnd() * 7 });
    }
    return true;
  };
  const along = [terrain.road.map(p => [p.x, p.z] as [number, number]), ...LANES.map(l => lanePath(l.points, 2))];
  // villages: a cluster of houses round a church, next to a road
  let villages = 0;
  for (const path of along) {
    for (let i = 150; i < path.length - 100 && villages < 22; i += 190) {
      const [x, z] = path[i], [nx, nz] = path[i + 3];
      const len = Math.hypot(nx - x, nz - z) || 1, sx = (nz - z) / len, sz = -(nx - x) / len;
      let built = 0;
      for (let k = -3; k <= 3; k++)
        for (const off of [28, -28, 62]) {
          const [px, pz] = path[Math.max(0, Math.min(path.length - 1, i + k * 16))];
          if (rnd() < 0.8 && cottage(px + sx * off, pz + sz * off, false, pick([1, 2, 2]))) built++;
        }
      if (built > 2 && cottage(x + sx * 95, z + sz * 95, false, 3, { spire: true, style: 'cream' })) villages++;
      if (built > 2) for (let k = -2; k <= 2; k++) out.lamps.push({ x: path[i + k * 14][0] + sx * 9, z: path[i + k * 14][1] + sz * 9, yaw: 0 });
    }
  }
  for (const path of along)
    for (let i = 40; i < path.length - 10; i += 56) {
      const [x, z] = path[i], [nx, nz] = path[i + 3];
      const len = Math.hypot(nx - x, nz - z) || 1, off = (30 + rnd() * 30) * (rnd() < 0.5 ? -1 : 1);
      cottage(x + (nz - z) / len * off, z - (nx - x) / len * off, rnd() < 0.7, pick([1, 2]));
    }

  // --- street lamps and trees, events and landmarks ---
  for (const [x0, z0, x1, z1] of STREETS) {
    const flat = z0 === z1, from = flat ? x0 : z0, to = flat ? x1 : z1;
    for (let a = from + 22; a < to - 10; a += 30) {
      const tree = a + 15;
      for (const [list, at, side] of [[out.lamps, a, 8.4], [trees, tree, -8.6]] as const) {
        const x = flat ? at : x0 + side, z = flat ? z0 + side : at;
        const downtown = Math.hypot(x, z) < 210;
        if (list === out.lamps && !downtown && (a / 30 | 0) % 2) continue;
        if (terrain.distanceToRoad(x, z) > 7.8 && Math.hypot(x + 85, z) > 80) list.push({ x, z, yaw: 0 });
      }
    }
  }
  const road = terrain.road, n = road.length;
  const beside = (share: number, off: number): Spot => {
    const i = Math.floor(n * share), s = terrain.side(i), next = road[(i + 1) % n];
    return { x: road[i].x + s.x * off, z: road[i].z + s.z * off, yaw: Math.atan2(next.x - road[i].x, next.z - road[i].z) };
  };
  out.traps = [0.02, 0.18, 0.34, 0.5, 0.66, 0.82].map(share => beside(share, 0));
  for (let k = 0; k < 18; k++) out.boards.push(beside((k + 0.6) / 18.3, k % 2 ? 9.6 : -9.6));
  for (const lane of LANES) {
    const path = lanePath(lane.points), [x, z] = path[path.length >> 1], [nx, nz] = path[(path.length >> 1) + 1];
    const len = Math.hypot(nx - x, nz - z) || 1;
    out.boards.push({ x: x + (nz - z) / len * 8, z: z - (nx - x) / len * 8, yaw: Math.atan2(nx - x, nz - z) });
  }
  out.ramps = [{ x: -85, z: 45, yaw: Math.PI }, { x: -1262, z: -222, yaw: 2.22 }, { x: 1790, z: -60, yaw: 2.6 }];
  for (const [id, share] of JUMPS) {
    const path = laneLine(id), from = Math.floor(path.length * share);
    const turn = (i: number) => Math.atan2(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
    // the first straight and gentle spot from there on
    for (let i = from; i < path.length - 14; i++) {
      const [x, z] = path[i], bend = turn(i + 10) - turn(i - 10);
      if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > 0.25 || terrain.riverDistance(x, z) < 100
          || terrain.mainDistance(x, z) < 30 || Math.abs(terrain.height(...path[i + 8]) - terrain.height(...path[i - 8])) > 3) continue;
      out.ramps.push({ x, z, yaw: turn(i) });
      break;
    }
  }
  for (const s of SITES) if (s.jump) out.ramps.push({ x: s.x, z: s.z, yaw: s.yaw });
  out.mills = [{ x: 620, z: 420, yaw: -2.2 }, { x: 700, z: 470, yaw: -2.2 }, { x: 640, z: 540, yaw: -2.2 },
               { x: -900, z: 300, yaw: 2.2 }, { x: -980, z: 380, yaw: 2.2 }, { x: 300, z: -1150, yaw: 0.6 }];

  // nothing stands under a bridge
  out.boards = out.boards.filter(b => terrain.riverDistance(b.x, b.z) > 90);
  out.lamps = out.lamps.filter(b => terrain.riverDistance(b.x, b.z) > 90);
  // nor on a road that happens to pass the village
  out.lamps = out.lamps.filter(l => inTown(l.x, l.z) || (terrain.distanceToRoad(l.x, l.z) > 7.5 && terrain.trackDistance(l.x, l.z) > 5));

  // no tree grows through a wall
  out.trees = out.trees.filter(t => !buildings.some(b => t.x > b.x0 - 5 && t.x < b.x1 + 5 && t.z > b.z0 - 5 && t.z < b.z1 + 5));

  // buildings sorted into squares, so the question "is something here?" stays quick
  const hash = new Map<string, Building[]>();
  for (const b of buildings)
    for (let i = Math.floor((b.x0 - 4) / 40); i <= Math.floor((b.x1 + 4) / 40); i++)
      for (let j = Math.floor((b.z0 - 4) / 40); j <= Math.floor((b.z1 + 4) / 40); j++) {
        const key = `${i}:${j}`;
        if (!hash.has(key)) hash.set(key, []);
        hash.get(key)!.push(b);
      }
  out.built = (x, z) => !!hash.get(`${Math.floor(x / 40)}:${Math.floor(z / 40)}`)?.some(b => x > b.x0 - 4 && x < b.x1 + 4 && z > b.z0 - 4 && z < b.z1 + 4);
  out.blocked = (x, z) => {
    if (terrain.trackDistance(x, z) < 5) return true;
    if (out.built(x, z) || atSite(x, z)) return true;
    return inTown(x, z) || terrain.field(x, z) > 0;
  };
  return out;
}
