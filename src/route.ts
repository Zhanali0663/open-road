// Shortest way along the roads: the main loop, the streets and the country lanes as one graph.
import { LANES, STREETS, lanePath } from './town.ts';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

const STEP = 8;          // m between the nodes of the graph
const JOIN = 9;          // nodes of two roads this close are a junction
const CELL = 16;

export function createRouter(terrain: Terrain) {
  const xs: number[] = [], zs: number[] = [], line: number[] = [], next: number[][] = [];
  const grid = new Map<number, number[]>();
  const cell = (i: number, j: number) => i * 4096 + j;
  const link = (a: number, b: number) => {
    if (a === b || next[a].includes(b)) return;
    next[a].push(b); next[b].push(a);
  };
  const ends: number[] = [];

  /** Adds one road as a chain of evenly spaced nodes. */
  const add = (points: Point[], id: number, loop = false) => {
    const first = xs.length;
    const put = (x: number, z: number) => {
      const n = xs.length;
      xs.push(x); zs.push(z); line.push(id); next.push([]);
      if (n > first) link(n - 1, n);
    };
    let [px, pz] = points[0];
    put(px, pz);
    for (let i = 1; i < points.length + (loop ? 1 : 0); i++) {
      const [x, z] = points[i % points.length];
      const d = Math.hypot(x - px, z - pz);
      // long straight pieces are divided, short ones collected
      if (d < STEP && i !== points.length - 1) continue;
      const parts = Math.max(1, Math.ceil(d / STEP));
      for (let s = 1; s <= parts; s++) put(px + (x - px) * s / parts, pz + (z - pz) * s / parts);
      px = x; pz = z;
    }
    if (loop) link(xs.length - 1, first); else ends.push(first, xs.length - 1);
  };

  add(terrain.road.map(p => [p.x, p.z] as Point), 0, true);
  if (terrain.town) {
    let id = 1;
    for (const [x0, z0, x1, z1] of STREETS) add([[x0, z0], [x1, z1]], id++);
    for (const l of LANES) add(lanePath(l.points), id++);
  }

  for (let n = 0; n < xs.length; n++) {
    const k = cell(Math.floor(xs[n] / CELL), Math.floor(zs[n] / CELL));
    const list = grid.get(k);
    if (list) list.push(n); else grid.set(k, [n]);
  }
  /** Calls `each` for the nodes within `reach` metres. */
  const around = (x: number, z: number, reach: number, each: (n: number, d: number) => void) => {
    const r = Math.ceil(reach / CELL), ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - r; i <= ci + r; i++)
      for (let j = cj - r; j <= cj + r; j++)
        for (const n of grid.get(cell(i, j)) ?? []) {
          const d = Math.hypot(xs[n] - x, zs[n] - z);
          if (d <= reach) each(n, d);
        }
  };
  for (let n = 0; n < xs.length; n++) around(xs[n], zs[n], JOIN, m => { if (line[m] !== line[n]) link(n, m); });
  // a road that stops a little short of another one still leads onto it
  for (const n of ends) {
    let best = -1, far = 45;
    around(xs[n], zs[n], far, (m, d) => { if (line[m] !== line[n] && d < far) { best = m; far = d; } });
    if (best >= 0) link(n, best);
  }

  const nearest = (x: number, z: number) => {
    for (const reach of [40, 160]) {
      let best = -1, far = Infinity;
      around(x, z, reach, (n, d) => { if (d < far) { best = n; far = d; } });
      if (best >= 0) return best;
    }
    let best = 0, far = Infinity;
    for (let n = 0; n < xs.length; n++) {
      const d = Math.hypot(xs[n] - x, zs[n] - z);
      if (d < far) { best = n; far = d; }
    }
    return best;
  };

  const cost = new Float32Array(xs.length), from = new Int32Array(xs.length);

  /** Fills `cost` and `from` outwards from a node, until the goal is reached (goal -1: everywhere). */
  const search = (start: number, goal: number) => {
    cost.fill(Infinity); from.fill(-1);
    cost[start] = 0;
    // A* with a binary heap of [estimate, node]
    const heap: [number, number][] = [[0, start]];
    const push = (item: [number, number]) => {
      let i = heap.push(item) - 1;
      while (i > 0 && heap[(i - 1) >> 1][0] > item[0]) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
      heap[i] = item;
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        while (i * 2 + 1 < heap.length) {
          let c = i * 2 + 1;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      return top;
    };
    while (heap.length) {
      const [, n] = pop();
      if (n === goal) break;
      for (const m of next[n]) {
        const c = cost[n] + Math.hypot(xs[m] - xs[n], zs[m] - zs[n]);
        if (c < cost[m]) {
          cost[m] = c; from[m] = n;
          push([goal < 0 ? c : c + Math.hypot(xs[m] - xs[goal], zs[m] - zs[goal]), m]);
        }
      }
    }
  };

  return {
    /** How many metres of road lie between (x, z) and any other place: one search for as many questions as wanted. */
    metresFrom(x: number, z: number): (tx: number, tz: number) => number {
      search(nearest(x, z), -1);
      const far = cost.slice();
      return (tx, tz) => { const n = nearest(tx, tz); return far[n] + Math.hypot(xs[n] - tx, zs[n] - tz); };
    },
    /** The road points from (x, z) to (tx, tz), ending exactly at the target. */
    path(x: number, z: number, tx: number, tz: number): Point[] {
      // searched from the target, so the answer reads forwards from the car
      const start = nearest(tx, tz), goal = nearest(x, z);
      search(start, goal);
      const out: Point[] = [[x, z]];
      if (goal === start || from[goal] >= 0) for (let n = goal; n >= 0; n = from[n]) out.push([xs[n], zs[n]]);
      out.push([tx, tz]);
      return out;
    },
  };
}

/** The index of the point of `path` nearest to (x, z), searched from `lo` to `hi`, and how far it is. */
export function closest(path: Point[], x: number, z: number, lo = 0, hi = path.length): [number, number] {
  let best = Math.max(0, lo), far = Infinity;
  for (let i = best; i < Math.min(path.length, hi); i++) {
    const d = (path[i][0] - x) ** 2 + (path[i][1] - z) ** 2;
    if (d < far) { far = d; best = i; }
  }
  return [best, Math.sqrt(far)];
}

export const lengthOf = (path: Point[]) =>
  path.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);

export interface Turn { x: number; z: number; distance: number; /** radians, positive = to the left */ angle: number; }

/** The next real turn of a route ahead of a car at (x, z), or null when it only bends gently. */
export function nextTurn(route: Point[], x: number, z: number, reach = 600): Turn | null {
  if (route.length < 3) return null;
  const [from] = closest(route, x, z, 0, 40);
  const metres = [0];
  for (let i = from + 1; i < route.length && metres[metres.length - 1] < reach + 80; i++)
    metres.push(metres[metres.length - 1] + Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]));
  const total = metres[metres.length - 1];
  const point = (d: number): Point => {
    const m = Math.max(0, Math.min(total, d));
    let i = 1;
    while (i < metres.length - 1 && metres[i] < m) i++;
    const a = route[from + i - 1], b = route[from + i] ?? a, t = (m - metres[i - 1]) / (metres[i] - metres[i - 1] || 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const heading = (a: number, b: number) => {
    const p = point(a), q = point(b);
    return Math.atan2(q[0] - p[0], q[1] - p[1]);
  };
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const bend = (d: number) => wrap(heading(d, d + 24) - heading(d - 24, d));
  for (let d = 12; d < Math.min(total - 6, reach); d += 6) {
    if (Math.abs(bend(d)) < 0.55) continue;
    // the sharpest spot of this bend is where to turn
    let at = d;
    for (let k = d + 4; k <= d + 28 && k < total; k += 4) if (Math.abs(bend(k)) > Math.abs(bend(at))) at = k;
    const angle = wrap(heading(at + 8, Math.min(total, at + 32)) - heading(Math.max(0, at - 32), Math.max(1, at - 8)));
    if (Math.abs(angle) < 0.55) { d = at + 12; continue; }
    const [tx, tz] = point(at);
    return { x: tx, z: tz, distance: at, angle };
  }
  return null;
}

/** The same way with points `step` metres apart, no longer than `most` metres. */
export function resample(path: Point[], step = 4, most = 400): Point[] {
  const out: Point[] = [path[0]];
  let left = step;
  for (let i = 1; i < path.length && out.length * step < most; i++) {
    let [x, z] = path[i - 1];
    const [nx, nz] = path[i];
    let d = Math.hypot(nx - x, nz - z);
    while (d >= left && out.length * step < most) {
      x += (nx - x) / d * left; z += (nz - z) / d * left;
      out.push([x, z]);
      d -= left; left = step;
    }
    left -= d;
  }
  return out;
}
