// Straight across country: a road route is pulled tight wherever nothing stands in the way.
import type RAPIER from '@dimforge/rapier3d-compat';
import { eachSolid } from './stream.ts';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

const CELL = 4, ROOM = 2.5;      // m: the squares of the obstacle map, and the room a car needs beside one
const MOST = 900;                // m: the longest straight run

export function createShortcut(world: RAPIER.World, terrain: Terrain, water: number | null) {
  const solid = new Set<number>();
  const key = (x: number, z: number) => (Math.floor(x / CELL) + 4000) * 8000 + Math.floor(z / CELL) + 4000;
  const mark = (x: number, z: number, r: number) => {
    for (let a = x - r; a < x + r + CELL; a += CELL)
      for (let b = z - r; b < z + r + CELL; b += CELL) solid.add(key(Math.min(a, x + r), Math.min(b, z + r)));
  };
  // walls are long and thin: marked along their length
  eachSolid(world, (x, z, yaw, hw, hl) => {
    const long = Math.max(hw, hl), short = Math.min(hw, hl), a = hl >= hw ? yaw : yaw + Math.PI / 2;
    for (let s = -long; ; s = Math.min(long, s + CELL)) {
      mark(x + Math.sin(a) * s, z + Math.cos(a) * s, short + ROOM);
      if (s >= long) break;
    }
  });

  /** How many metres of road going straight from a to b is worth in time; Infinity if it cannot be done. */
  const cost = (a: Point, b: Point) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(d / CELL);
    let worth = 0;
    let last = terrain.height(a[0], a[1]);
    for (let i = 1; i <= n; i++) {
      const x = a[0] + (b[0] - a[0]) * i / n, z = a[1] + (b[1] - a[1]) * i / n, h = terrain.height(x, z);
      if (solid.has(key(x, z))) return Infinity;
      worth += d / n * (1 + terrain.surface(x, z).drag * 2.4);
      // water only over a bridge; hills too steep to climb are gone round
      if (water !== null && h < water + 0.4 && terrain.distanceToRoad(x, z) > 5) return Infinity;
      if (Math.abs(h - last) > d / n * 0.35 && terrain.distanceToRoad(x, z) > 5) return Infinity;
      last = h;
    }
    return worth;
  };

  /** The same way, cut short where it pays. `path` has its points `step` metres apart. */
  return (path: Point[], step = 6): Point[] => {
    const out: Point[] = [path[0]];
    let i = 0;
    while (i < path.length - 1) {
      let to = -1;
      for (let j = Math.min(path.length - 1, i + Math.floor(MOST * 1.6 / step)); j > i + 5; j -= 5) {
        const far = Math.hypot(path[j][0] - path[i][0], path[j][1] - path[i][1]);
        if (far < MOST && far < (j - i) * step * 0.93 && cost(path[i], path[j]) < (j - i) * step * 0.96) { to = j; break; }
      }
      if (to < 0) {
        const next = Math.min(path.length - 1, i + 5);
        for (let k = i + 1; k <= next; k++) out.push(path[k]);
        i = next;
      } else {
        const [ax, az] = path[i], [bx, bz] = path[to], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step));
        for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
        i = to;
      }
    }
    return out;
  };
}
