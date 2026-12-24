// Map data only (no rendering): height field, road spline, surface lookup.
import { CatmullRomCurve3, Vector3 } from 'three';
import { MAPS, type MapDef } from './maps.ts';
import { inTown, streetDistance, streetRect, lanePath, LANES, STREETS, TOWN, STREET_HALF, WALK, RIVER } from './town.ts';

export const STEP = 4;           // grid cell, metres
export const ROAD_HALF = 6.5;
export const PAD = { x: -85, z: 0, r: 75 }; // flat asphalt pad for drifting, next to the start

export const MUD = { x: 75, z: 25, r: 50 };      // a mud field on the other side of the start straight

export interface Surface { name: string; grip: number; drag: number; }
export const SURFACES = {
  asphalt: { name: 'Асфальт', grip: 1, drag: 0 },
  shoulder: { name: 'Гравий', grip: 0.72, drag: 0.05 },
  pavement: { name: 'Тротуар', grip: 0.9, drag: 0 },
  dirt: { name: 'Грунтовка', grip: 0.7, drag: 0.02 },
  grass: { name: 'Трава', grip: 0.6, drag: 0.13 },
  sand: { name: 'Песок', grip: 0.55, drag: 0.19 },
  mud: { name: 'Грязь', grip: 0.45, drag: 0.27 },
} satisfies Record<string, Surface>;

export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x: number, z: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The nearest spot of the lines added so far: how far it is and how high the line is there. */
function lineIndex() {
  const CELL = 40, grid = new Map<number, [Vector3, Vector3][]>();
  return {
    add(points: Vector3[]) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const k = Math.floor((a.x + b.x) / 2 / CELL) * 4096 + Math.floor((a.z + b.z) / 2 / CELL);
        const list = grid.get(k);
        if (list) list.push([a, b]); else grid.set(k, [[a, b]]);
      }
    },
    /** Only what is nearer than CELL is sure to be found. */
    near(x: number, z: number) {
      let d = Infinity, y = 0;
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      for (let i = ci - 1; i <= ci + 1; i++)
        for (let j = cj - 1; j <= cj + 1; j++)
          for (const [a, b] of grid.get(i * 4096 + j) ?? []) {
            const dx = b.x - a.x, dz = b.z - a.z;
            const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
            const far = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
            if (far < d) { d = far; y = a.y + (b.y - a.y) * t; }
          }
      return { d, y };
    },
  };
}

/** Answers "how far outside this road is a spot?" (negative: on it). */
export function corridor(points: { x: number; z: number }[], half: number, closed = false) {
  const CELL = 16, grid = new Map<string, number[][]>();
  for (let i = 1; i < points.length + (closed ? 1 : 0); i++) {
    const a = points[i - 1], b = points[i % points.length], r = half + 4;
    for (let cx = Math.floor((Math.min(a.x, b.x) - r) / CELL); cx <= Math.floor((Math.max(a.x, b.x) + r) / CELL); cx++)
      for (let cz = Math.floor((Math.min(a.z, b.z) - r) / CELL); cz <= Math.floor((Math.max(a.z, b.z) + r) / CELL); cz++) {
        const k = `${cx},${cz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push([a.x, a.z, b.x - a.x, b.z - a.z]);
      }
  }
  return (x: number, z: number) => {
    let best = half + 4;
    for (const [ax, az, dx, dz] of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
    }
    return best - half;
  };
}

/** Cuts away the parts of a flat mesh where `outside` is negative, so one road ends exactly where another begins. */
export function clipMesh(data: { positions: Float32Array; uvs: Float32Array; indices: Uint32Array }, outside: (x: number, z: number) => number) {
  const positions = [...data.positions], uvs = [...data.uvs], indices: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < data.positions.length; i += 3) d.push(outside(data.positions[i], data.positions[i + 2]));
  const made = new Map<string, number>();
  /** the point of an edge that lies on the border */
  const border = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    let k = made.get(key);
    if (k === undefined) {
      const t = d[a] / (d[a] - d[b]);
      k = positions.length / 3;
      for (let c = 0; c < 3; c++) positions.push(positions[a * 3 + c] + (positions[b * 3 + c] - positions[a * 3 + c]) * t);
      for (let c = 0; c < 2; c++) uvs.push(uvs[a * 2 + c] + (uvs[b * 2 + c] - uvs[a * 2 + c]) * t);
      made.set(key, k);
    }
    return k;
  };
  for (let i = 0; i < data.indices.length; i += 3) {
    const tri = [data.indices[i], data.indices[i + 1], data.indices[i + 2]], poly: number[] = [];
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      if (d[a] >= 0) poly.push(a);
      if ((d[a] >= 0) !== (d[b] >= 0)) poly.push(border(a, b));
    }
    for (let v = 2; v < poly.length; v++) indices.push(poly[0], poly[v - 1], poly[v]);
  }
  return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

/** Flat ribbon along a line of points; offsets are metres from its middle. */
export function laneRibbon(points: Vector3[], offsets: number[], lift: number, height?: (x: number, z: number, y: number) => number) {
  const w = offsets.length, positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  let run = 0;
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1, sx = (b.z - a.z) / len, sz = -(b.x - a.x) / len;
    if (i) run += p.distanceTo(points[i - 1]);
    for (const off of offsets) {
      const x = p.x + sx * off, z = p.z + sz * off;
      positions.push(x, (height ? height(x, z, p.y) : p.y) + lift, z);
      uvs.push(off / 6, run / 6);
    }
  });
  for (let s = 0; s < points.length - 1; s++)
    for (let c = 0; c < w - 1; c++) {
      const a = s * w + c;
      indices.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

const SLOPE = 0.125;   // the steepest a country road gets, unless two junctions force it

/**
 * Heights along a country road: the land, smoothed, never steeper than SLOPE, and exactly the height of
 * whatever it meets (`pinned`), with a ramp on both sides of every junction instead of a step.
 */
function gradeLane(path: [number, number][], land: number[], pinned: (number | null)[]) {
  const n = path.length;
  const step = path.map(([x, z], i) => i ? Math.hypot(x - path[i - 1][0], z - path[i - 1][1]) : 0);
  let hs = land.map((h, i) => pinned[i] ?? h);
  for (let pass = 0; pass < 40; pass++)
    hs = hs.map((h, i) => pinned[i] ?? (hs[Math.max(0, i - 4)] + h + hs[Math.min(n - 1, i + 4)]) / 3);
  for (let i = 1; i < n; i++) hs[i] = Math.max(hs[i - 1] - SLOPE * step[i], Math.min(hs[i], hs[i - 1] + SLOPE * step[i]));
  for (let i = n - 2; i >= 0; i--) hs[i] = Math.max(hs[i + 1] - SLOPE * step[i + 1], Math.min(hs[i], hs[i + 1] + SLOPE * step[i + 1]));
  // how high and how low each point may be, seen from every junction
  const top = pinned.map(h => h ?? Infinity), bottom = pinned.map(h => h ?? -Infinity);
  for (let i = 1; i < n; i++) { top[i] = Math.min(top[i], top[i - 1] + SLOPE * step[i]); bottom[i] = Math.max(bottom[i], bottom[i - 1] - SLOPE * step[i]); }
  for (let i = n - 2; i >= 0; i--) { top[i] = Math.min(top[i], top[i + 1] + SLOPE * step[i + 1]); bottom[i] = Math.max(bottom[i], bottom[i + 1] - SLOPE * step[i + 1]); }
  hs = hs.map((h, i) => pinned[i] ?? (bottom[i] > top[i] ? (bottom[i] + top[i]) / 2 : Math.max(bottom[i], Math.min(top[i], h))));
  // round off the corners of the ramps, so the car does not take off on them
  for (let pass = 0; pass < 12; pass++)
    hs = hs.map((h, i) => pinned[i] ?? (hs[Math.max(0, i - 2)] + h + hs[Math.min(n - 1, i + 2)]) / 3);
  return hs;
}

export class Terrain {
  readonly size: number;            // map side, metres
  readonly cells: number;           // grid cells per side
  readonly n: number;
  readonly heights: Float32Array;
  readonly roadDist: Float32Array;
  private trackDist: Float32Array;
  private mainDist!: Float32Array;
  private riverDist: Float32Array;
  /** country roads and tracks with their graded height */
  readonly lanes: { paved: boolean; main?: boolean; bridge?: boolean; points: Vector3[] }[] = [];
  readonly road: Vector3[] = [];  // evenly spaced points (~2 m), closed loop
  readonly padHeight: number;

  readonly map: MapDef;
  wet = false;                    // rain: every surface grips less
  readonly town: boolean;

  constructor(map: MapDef = MAPS.forest) {
    this.map = map;
    this.town = map.id === 'town';
    this.size = map.size ?? 2048;
    this.cells = this.size / STEP;
    this.n = this.cells + 1;
    this.heights = new Float32Array(this.n * this.n);
    this.roadDist = new Float32Array(this.n * this.n).fill(1000);
    this.trackDist = new Float32Array(this.n * this.n).fill(1000);
    this.riverDist = new Float32Array(this.n * this.n).fill(1000);
    if (this.town) for (const [x, z] of lanePath(RIVER, 4))
      this.forCells(x, z, 92, (k, cx, cz) => {
        const d = (cx - x) ** 2 + (cz - z) ** 2;
        if (d < this.riverDist[k] ** 2) this.riverDist[k] = Math.sqrt(d);
      });
    const baseHeight = (x: number, z: number) => map.height(x, z, noise);
    // the road stays dry even where the land dips under the water
    const dry = map.water === null ? -Infinity : map.water + 2.6;
    const curve = new CatmullRomCurve3(
      map.road.map(([x, z]) => new Vector3(x, 0, z)), true, 'centripetal');
    const count = Math.round(curve.getLength() / 2);
    const pts = curve.getSpacedPoints(count).slice(0, count);

    this.padHeight = Math.max(dry, baseHeight(PAD.x / 2, PAD.z));

    // road height: terrain under the road, strongly smoothed so slopes are drivable
    let hs = pts.map(p => Math.max(dry, baseHeight(p.x, p.z) * 0.85));
    const flattenStart = (arr: number[]) => arr.map((h, i) => {
      const d = Math.hypot(pts[i].x - PAD.x, pts[i].z - PAD.z);
      return this.padHeight + (h - this.padHeight) * smooth(110, 230, d);
    });
    hs = flattenStart(hs);
    for (let pass = 0; pass < (this.town ? 2 : 3); pass++) {
      const R = this.town ? 18 : 30;
      hs = hs.map((_, i) => {
        let s = 0;
        for (let k = -R; k <= R; k++) s += hs[(i + k + count) % count];
        return s / (2 * R + 1);
      });
    }
    hs = flattenStart(hs).map(h => Math.max(dry, h));
    // no slope steeper than 8 %: where the land is, the road cuts through it
    const rise = (this.town ? 0.13 : 0.08) * 2;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i <= count; i++) hs[i % count] = Math.min(hs[i % count], hs[i - 1] + rise);
      for (let i = count - 1; i >= -1; i--)
        hs[(i + count) % count] = Math.min(hs[(i + count) % count], hs[(i + 1) % count] + rise);
    }
    // round off crests and dips so the car does not take off on them
    for (let pass = 0; pass < 2; pass++)
      hs = hs.map((_, i) => {
        let sum = 0;
        for (let k = -20; k <= 20; k++) sum += hs[(i + k + count) % count];
        return sum / 41;
      });
    hs = hs.map(h => Math.max(dry, h));
    if (this.town) {
      // the town is one flat sheet: the main road lies level in it and climbs only outside
      const level = () => { hs = hs.map((h, i) => Math.abs(pts[i].x) < TOWN.x1 && Math.abs(pts[i].z) < TOWN.z1 ? 0 : h); };
      level();
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i <= count; i++) hs[i % count] = Math.min(hs[i % count], hs[i - 1] + rise);
        for (let i = count - 1; i >= -1; i--)
          hs[(i + count) % count] = Math.min(hs[(i + count) % count], hs[(i + 1) % count] + rise);
      }
      // many small smoothings, each keeping the town level: the climb starts from zero without a step
      for (let pass = 0; pass < 500; pass++) {
        const from = hs;
        hs = from.map((h, i) => (from[(i + count - 2) % count] + from[(i + count - 1) % count] + h
          + from[(i + 1) % count] + from[(i + 2) % count]) / 5);
        level();
      }
    }
    pts.forEach((p, i) => this.road.push(new Vector3(p.x, hs[i], p.z)));

    // nearest-road distance and height for every grid vertex near the road
    const roadH = new Float32Array(this.n * this.n);
    const mainD = new Float32Array(this.n * this.n).fill(1000);
    const reach = 56;
    for (const p of this.road) {
      this.forCells(p.x, p.z, reach, (k, x, z) => {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < mainD[k]) { this.roadDist[k] = mainD[k] = d; roadH[k] = p.y; }
      });
    }

    // country roads and gravel tracks are graded too (gentler than the land)
    const laneD = new Float32Array(this.n * this.n).fill(1000), laneH = new Float32Array(this.n * this.n);
    const main = lineIndex(), graded = lineIndex();
    main.add(this.road);
    main.add([this.road[this.road.length - 1], this.road[0]]);
    // paved first: at a crossing the asphalt is the one that is drawn over the gravel
    for (const lane of this.town ? [...LANES].sort((a, b) => Number(b.paved) - Number(a.paved)) : []) {
      const path = lanePath(lane.points);
      // where a lane meets the main road, another lane or the town it takes their height
      const pinned = path.map(([x, z]) => {
        if (inTown(x, z)) return 0;
        const onMain = main.near(x, z);
        if (onMain.d < 22) return onMain.y;
        const other = graded.near(x, z);
        return other.d < 18 ? other.y : null;
      });
      const hs = gradeLane(path, path.map(([x, z]) => Math.max(dry, baseHeight(x, z))), pinned);
      this.lanes.push({ paved: lane.paved, points: path.map(([x, z], i) => new Vector3(x, hs[i], z)) });
      graded.add(this.lanes[this.lanes.length - 1].points);
      path.forEach(([x, z], i) => this.forCells(x, z, 34, (k, cx, cz) => {
        const d = Math.hypot(cx - x, cz - z);
        if (d < laneD[k]) { laneD[k] = d; laneH[k] = hs[i]; }
        if (lane.paved) this.roadDist[k] = Math.min(this.roadDist[k], d + ROAD_HALF - STREET_HALF);
        else this.trackDist[k] = Math.min(this.trackDist[k], d);
      }));
    }

    // where the main road runs over the river it needs a deck of its own
    if (this.town) {
      let span: Vector3[] = [];
      for (const p of [...this.road, this.road[0]]) {
        if (this.riverDistance(p.x, p.z) < 80) span.push(p);
        else if (span.length) { this.lanes.push({ paved: true, main: true, points: span }); span = []; }
      }
    }

    const half = this.size / 2;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const k = j * this.n + i;
        const x = i * STEP - half, z = j * STEP - half;
        let h = baseHeight(x, z);
        if (laneD[k] < 34) h += (laneH[k] - 0.12 - h) * (1 - smooth(9, 34, laneD[k]));
        const d = this.roadDist[k];
        const loop = mainD[k];
        if (loop < reach) h = roadH[k] - 0.14 + (h - roadH[k] + 0.14) * smooth(12, 52, loop);
        const pd = Math.hypot(x - PAD.x, z - PAD.z) - PAD.r;
        if (pd < 50) {
          h = this.padHeight - 0.14 + (h - this.padHeight + 0.14) * smooth(8, 50, pd);
        }
        const md = Math.hypot(x - MUD.x, z - MUD.z) - MUD.r;
        if (!this.town && md < 45 && this.roadDist[k] > 14)
          h += (this.padHeight - 0.2 - h) * (1 - smooth(0, 45, md)) * smooth(14, 30, this.roadDist[k]);
        this.roadDist[k] = Math.min(d, Math.max(0, pd + ROAD_HALF));
        if (this.town && inTown(x, z)) {
          h = -0.03;                        // streets and yards are one flat surface
          this.roadDist[k] = Math.min(this.roadDist[k], streetDistance(x, z) + ROAD_HALF - STREET_HALF);
        }
        // the river is cut last, so roads cross it on bridges instead of dams
        const river = this.riverDist[k];
        if (river < 70) h = Math.min(h, (this.map.water ?? 0) - 4.5 + smooth(14, 70, river) * Math.max(0, h - (this.map.water ?? 0) + 4.5));
        this.heights[k] = h;
      }
    }
    this.mainDist = mainD;
    for (const lane of [...this.lanes]) {
      if (lane.main) continue;
      let span: Vector3[] = [];
      for (const p of lane.points) {
        if (this.riverDistance(p.x, p.z) < 80) span.push(p);
        else if (span.length) { this.lanes.push({ paved: lane.paved, main: false, bridge: true, points: span }); span = []; }
      }
      if (span.length) this.lanes.push({ paved: lane.paved, bridge: true, points: span });
    }
    this.settleLanes(mainD, main);
  }

  /** What a helper thread needs to answer questions about the land; `unpack` makes a Terrain of it there. */
  pack() {
    const { size, cells, n, heights, roadDist, trackDist, riverDist, town } = this, { id, tint, water } = this.map;
    return { size, cells, n, heights, roadDist, trackDist, riverDist, town, map: { id, tint, water } };
  }
  static unpack(data: ReturnType<Terrain['pack']>): Terrain { return Object.assign(Object.create(Terrain.prototype), data); }

  /** The ground meets every lane exactly: cut where it pokes through, filled where it falls short. */
  private settleLanes(mainD: Float32Array, main: ReturnType<typeof lineIndex>) {
    const best = new Float32Array(this.n * this.n).fill(1e9), base: number[] = [], level: number[] = [];
    for (const [order, lane] of this.lanes.entries()) {
      if (lane.main) continue;
      lane.points.forEach((b, i) => i && this.forCells((lane.points[i - 1].x + b.x) / 2, (lane.points[i - 1].z + b.z) / 2, 18, (k, x, z) => {
        // the height between two points of the lane, not of the nearer one: no terraces on slopes
        const a = lane.points[i - 1], dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t), y = a.y + (b.y - a.y) * t;
        // under its own surface an earlier lane (paved ones come first) keeps the ground: that one is drawn there
        const rank = d < (lane.paved ? 8 : 6) ? order * 100 + d : 1e6 + d;
        if (d > 18 || rank >= best[k] || (mainD[k] < 7 && d >= 9) || this.riverDist[k] < 55 || (this.town && inTown(x, z))) return;
        best[k] = rank;
        // beside the main road the ground follows that road, so a junction has no step
        const road = mainD[k] < 22 ? (level[k] ??= main.near(x, z).y - 0.03) : 0;
        const to = mainD[k] < 22 ? road + (y - 0.02 - road) * smooth(11, 22, mainD[k]) : y - 0.02;
        base[k] ??= this.heights[k];
        this.heights[k] = base[k] + (to - base[k]) * (1 - smooth(9, 16, d));
      }));
    }
  }

  /** Height of the drawn ground triangle (`height` smooths across the cell and can differ by centimetres). */
  ground(x: number, z: number) {
    const gx = Math.min(this.cells - 0.001, Math.max(0, (x + this.size / 2) / STEP));
    const gz = Math.min(this.cells - 0.001, Math.max(0, (z + this.size / 2) / STEP));
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, h = this.heights, k = j * this.n + i;
    return u + v <= 1 ? h[k] + (h[k + 1] - h[k]) * u + (h[k + this.n] - h[k]) * v
      : h[k + this.n + 1] + (h[k + this.n] - h[k + this.n + 1]) * (1 - u) + (h[k + 1] - h[k + this.n + 1]) * (1 - v);
  }

  private sides: ((x: number, z: number) => number)[] | null = null;
  /** How far outside every street and country road a spot is: the main road's paint breaks off where this is negative. */
  sideRoad(x: number, z: number) {
    if (!this.town) return 10;
    this.sides ??= this.lanes.filter(l => !l.main && !l.bridge).map(l => corridor(l.points, l.paved ? 6 : 4));
    let best = 10;
    if (inTown(x, z)) for (const s of STREETS) {
      const r = streetRect(s);
      best = Math.min(best, Math.max(r.x0 - x, x - r.x1, r.z0 - z, z - r.z1));
    }
    for (const d of this.sides) best = Math.min(best, d(x, z));
    return best;
  }

  /** Distance to the main loop alone, not to streets or country roads. */
  mainDistance(x: number, z: number) { return this.sample(this.mainDist, x, z); }

  private decks: Map<string, [Vector3, Vector3][]> | null = null;
  /** Pieces of the country roads by 16 m square: asked for dozens of times a frame. */
  private deck() {
    if (this.decks) return this.decks;
    const grid = this.decks = new Map<string, [Vector3, Vector3][]>();
    for (const lane of this.lanes) for (let i = 1; i < lane.points.length; i++) {
      const a = lane.points[i - 1], b = lane.points[i];
      for (let cx = Math.floor((Math.min(a.x, b.x) - 5) / 16); cx <= Math.floor((Math.max(a.x, b.x) + 5) / 16); cx++)
        for (let cz = Math.floor((Math.min(a.z, b.z) - 5) / 16); cz <= Math.floor((Math.max(a.z, b.z) + 5) / 16); cz++) {
          const k = `${cx},${cz}`, list = grid.get(k);
          if (list) list.push([a, b]); else grid.set(k, [[a, b]]);
        }
    }
    return grid;
  }

  /** The surface you drive on: the ground, or the deck of a bridge above it. */
  roadHeight(x: number, z: number) {
    let y = this.height(x, z);
    if (this.riverDistance(x, z) < 90) {
      let near = 5, deck = -Infinity;
      for (const [a, b] of this.deck().get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`) ?? []) {
        // between two points of the road the height changes evenly, not in steps
        const dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
        // the piece right underfoot, not a higher one a few metres up the slope
        if (d < near) { near = d; deck = a.y + (b.y - a.y) * t; }
      }
      y = Math.max(y, deck);
    }
    return y;
  }

  trackDistance(x: number, z: number) { return this.sample(this.trackDist, x, z); }
  riverDistance(x: number, z: number) { return this.sample(this.riverDist, x, z); }

  /** 0 = wild, 1 wheat, 2 young crops, 3 ploughed earth. Patchwork of farm land. */
  field(x: number, z: number): number {
    if (!this.town || (Math.abs(x) < 500 && Math.abs(z) < 500)) return 0;
    const i = Math.floor(x / 140), j = Math.floor(z / 110);
    const u = x - i * 140, v = z - j * 110;
    if (u < 5 || v < 5 || u > 135 || v > 105) return 0;
    const roll = hash(i + 311, j - 97);
    if (roll < 0.48 || this.riverDistance(x, z) < 45 || this.distanceToRoad(x, z) < 13 || this.trackDistance(x, z) < 8) return 0;
    const a = this.height(i * 140 + 5, j * 110 + 5), b = this.height(i * 140 + 135, j * 110 + 105);
    const c = this.height(i * 140 + 135, j * 110 + 5), d = this.height(i * 140 + 5, j * 110 + 105);
    const low = Math.min(a, b, c, d);
    if (Math.max(a, b, c, d) - low > 9 || low < (this.map.water ?? -1e9) + 2) return 0;
    return roll < 0.7 ? 1 : roll < 0.85 ? 2 : 3;     // wheat the most
  }

  private forCells(x: number, z: number, r: number, fn: (k: number, x: number, z: number) => void) {
    const i0 = Math.max(0, Math.floor((x - r + this.size / 2) / STEP));
    const i1 = Math.min(this.cells, Math.ceil((x + r + this.size / 2) / STEP));
    const j0 = Math.max(0, Math.floor((z - r + this.size / 2) / STEP));
    const j1 = Math.min(this.cells, Math.ceil((z + r + this.size / 2) / STEP));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) fn(j * this.n + i, i * STEP - this.size / 2, j * STEP - this.size / 2);
  }

  private sample(data: Float32Array, x: number, z: number) {
    const gx = Math.min(this.cells - 0.001, Math.max(0, (x + this.size / 2) / STEP));
    const gz = Math.min(this.cells - 0.001, Math.max(0, (z + this.size / 2) / STEP));
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
    const a = data[j * this.n + i], b = data[j * this.n + i + 1];
    const c = data[(j + 1) * this.n + i], d = data[(j + 1) * this.n + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  height(x: number, z: number) { return this.sample(this.heights, x, z); }
  distanceToRoad(x: number, z: number) { return this.sample(this.roadDist, x, z); }
  isAsphalt(x: number, z: number) { return this.distanceToRoad(x, z) < ROAD_HALF + 0.6; }

  /** 0..1: how muddy a spot is. Mud lies in the field by the start and in patches off road. */
  mud(x: number, z: number) {
    const road = this.distanceToRoad(x, z);
    if (road < ROAD_HALF + 2 || this.town) return 0;
    const field = 1 - smooth(MUD.r - 10, MUD.r + 6, Math.hypot(x - MUD.x, z - MUD.z) + (noise(x / 8, z / 8) - 0.5) * 14);
    const patches = this.map.id === 'desert' ? 0 : smooth(0.7, 0.76, noise(x / 38 + 9, z / 38 + 4));
    return Math.max(field, patches);
  }

  surface(x: number, z: number): Surface {
    const s = this.dry(x, z);
    return this.wet ? { name: s.name, grip: s.grip * (s === SURFACES.asphalt ? 0.82 : 0.78), drag: s.drag } : s;
  }

  private dry(x: number, z: number): Surface {
    if (this.town && inTown(x, z) && this.distanceToRoad(x, z) >= ROAD_HALF + 0.6)
      return this.distanceToRoad(x, z) < ROAD_HALF + WALK - STREET_HALF ? SURFACES.pavement : SURFACES.grass;
    if (this.isAsphalt(x, z)) return SURFACES.asphalt;
    if (this.town && this.distanceToRoad(x, z) >= ROAD_HALF + 0.6 && this.trackDistance(x, z) < 4.5) return SURFACES.dirt;
    if (this.mud(x, z) > 0.5) return SURFACES.mud;
    if (this.distanceToRoad(x, z) < ROAD_HALF + 5) return SURFACES.shoulder;
    return this.map.id === 'desert' ? SURFACES.sand : SURFACES.grass;
  }

  /** Triangles of the ground, used both for drawing and for collisions. */
  groundMesh(i0 = 0, j0 = 0, cells = this.cells) {
    const m = cells + 1;
    const positions = new Float32Array(m * m * 3);
    const indices = new Uint32Array(cells * cells * 6);
    for (let j = 0; j < m; j++)
      for (let i = 0; i < m; i++) {
        positions.set([
          (i0 + i) * STEP - this.size / 2,
          this.heights[(j0 + j) * this.n + i0 + i],
          (j0 + j) * STEP - this.size / 2,
        ], (j * m + i) * 3);
      }
    let o = 0;
    for (let j = 0; j < cells; j++)
      for (let i = 0; i < cells; i++) {
        const a = j * m + i;
        indices.set([a, a + m, a + 1, a + 1, a + m, a + m + 1], o);
        o += 6;
      }
    return { positions, indices };
  }

  /** Flat ribbon along the road: cross-section offsets are metres from the centre line. */
  ribbon(offsets: number[], lift: number, from = 0, to = this.road.length) {
    const n = this.road.length, w = offsets.length;
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
    for (let s = from; s <= to; s++) {
      const p = this.road[s % n];
      const side = this.side(s);
      for (const off of offsets) {
        positions.push(p.x + side.x * off, p.y + lift, p.z + side.z * off);
        uvs.push(off, s * 2);
      }
    }
    for (let s = 0; s < to - from; s++)
      for (let c = 0; c < w - 1; c++) {
        const a = s * w + c;
        indices.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
  }

  /** Unit vector pointing to the left of the driving direction. */
  side(i: number) {
    const n = this.road.length;
    const a = this.road[(i - 1 + n) % n], b = this.road[(i + 1) % n];
    return new Vector3(b.z - a.z, 0, a.x - b.x).normalize();
  }

  nearestRoadIndex(x: number, z: number) {
    let best = 0, bd = Infinity;
    this.road.forEach((p, i) => {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }
}
