// Only what is close to the car exists in the physics world. Rapier spends time on every collider
// on every step, so thousands of far-off walls and trees would eat the whole frame.
import RAPIER from '@dimforge/rapier3d-compat';

const CELL = 64, KEEP = 2;          // squares kept around the car: at least 128 m on every side
interface Cell { descs: RAPIER.ColliderDesc[]; live: RAPIER.Collider[] | null; }
interface Store { cells: Map<number, Cell>; live: Set<Cell>; at: Map<object, number>; dirty: boolean; }

const stores = new WeakMap<RAPIER.World, Store>();
const key = (i: number, j: number) => (i + 1000) * 2000 + j + 1000;

/** A fixed obstacle at (x, z); it is put into the world only while the car is near. */
export function fixed(world: RAPIER.World, x: number, z: number, desc: RAPIER.ColliderDesc) {
  let s = stores.get(world);
  if (!s) stores.set(world, s = { cells: new Map(), live: new Set(), at: new Map(), dirty: true });
  const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
  let cell = s.cells.get(k);
  if (!cell) s.cells.set(k, cell = { descs: [], live: null });
  cell.descs.push(desc);
  if (cell.live) cell.live.push(world.createCollider(desc)); else s.dirty = true;
}

/** Every fixed obstacle as a flat box: where, how it is turned, half its width and length. */
export function eachSolid(world: RAPIER.World, each: (x: number, z: number, yaw: number, hw: number, hl: number) => void) {
  for (const cell of stores.get(world)?.cells.values() ?? [])
    for (const d of cell.descs) {
      const shape = d.shape as unknown as { halfExtents?: { x: number; z: number }; radius?: number }, r = shape.radius ?? 0.5;
      each(d.translation.x, d.translation.z, 2 * Math.atan2(d.rotation.y, d.rotation.w), shape.halfExtents?.x ?? r, shape.halfExtents?.z ?? r);
    }
}

/** How many fixed obstacles stand within r of (x, z), near or far from any car. */
export function crowd(world: RAPIER.World, x: number, z: number, r: number) {
  let n = 0;
  for (const cell of stores.get(world)?.cells.values() ?? [])
    for (const d of cell.descs) if ((d.translation.x - x) ** 2 + (d.translation.z - z) ** 2 < r * r) n++;
  return n;
}

/** Keeps the obstacles around every car that drives: `who` tells one car from another. */
export function streamStatic(world: RAPIER.World, x: number, z: number, who: object = world) {
  const s = stores.get(world);
  if (!s) return;
  const here = key(Math.floor(x / CELL), Math.floor(z / CELL));
  if (s.at.get(who) !== here) { s.at.set(who, here); s.dirty = true; }
  if (s.dirty) update(world, s);
}
/** A car has left the world. */
export function unstream(world: RAPIER.World, who: object) {
  const s = stores.get(world);
  if (s?.at.delete(who)) s.dirty = true;
}

function update(world: RAPIER.World, s: Store) {
  s.dirty = false;
  const wanted = new Set<Cell>();
  for (const here of s.at.values())
    for (let a = -KEEP; a <= KEEP; a++)
      for (let b = -KEEP; b <= KEEP; b++) {
        const cell = s.cells.get(here + a * 2000 + b);
        if (cell) wanted.add(cell);
      }
  for (const cell of s.live) if (!wanted.has(cell)) {
    for (const c of cell.live!) world.removeCollider(c, false);
    cell.live = null;
    s.live.delete(cell);
  }
  for (const cell of wanted) if (!cell.live) {
    cell.live = cell.descs.map(d => world.createCollider(d));
    s.live.add(cell);
  }
}
