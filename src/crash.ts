// Car against car. The physics engine never sees these contacts: each pair is solved here as two flat
// boxes exchanging an impulse by their masses. Nothing is ever thrown upwards, the spin is limited, and
// nobody behaves like a wall of endless weight. Walls, ground and props stay with the physics engine.

export interface Solid {
  /** state, filled by read() */
  x: number; y: number; z: number;
  fx: number; fz: number;               // unit vector of the nose, on the ground plane
  vx: number; vz: number; w: number;    // velocity and yaw rate
  hw: number; hl: number;               // half width and half length
  mass: number; inertia: number;
  kind: 'player' | 'rival' | 'traffic' | 'ghost';
  /** moved by physics; two cars that are both on rails are left alone */
  loose: boolean;
  /** false while it takes no part */
  read(): boolean;
  push(dvx: number, dvz: number, dw: number, dx: number, dz: number): void;
}

const fields = new WeakMap<object, Set<Solid>>();
export function addSolid(world: object, solid: Solid) {
  let set = fields.get(world);
  if (!set) fields.set(world, set = new Set());
  set.add(solid);
}
export function removeSolid(world: object, solid: Solid) { fields.get(world)?.delete(solid); }

const BOUNCE = 0.22;            // cars crumple: little of the closing speed comes back
const RUB = 0.22;               // friction along the contact: low, so touching sides costs little speed
const STIFF = 1.8;              // how much harder a car is to spin than its real weight says
const MAX_SPIN = 1.6;           // rad/s one blow may add
/** how much of the blow the player's own car takes: a little kinder than real, a crash is not the end */
const MERCY: Record<Solid['kind'], number> = { traffic: 0.65, rival: 0.8, ghost: 1, player: 1 };

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
let px = 0, pz = 0, count = 0;
/** Adds up the corners of b that are inside a. */
function corners(a: Solid, b: Solid) {
  for (let i = 0; i < 4; i++) {
    const l = i < 2 ? b.hl : -b.hl, s = i % 2 ? b.hw : -b.hw;
    const x = b.x + b.fx * l + b.fz * s, z = b.z + b.fz * l - b.fx * s;
    const dx = x - a.x, dz = z - a.z;
    if (Math.abs(dx * a.fx + dz * a.fz) > a.hl || Math.abs(dx * a.fz - dz * a.fx) > a.hw) continue;
    px += x; pz += z; count++;
  }
}

/** What one solve did, for tests. */
export interface Hit { a: Solid; b: Solid; closing: number; }

let depth = 0, nx = 0, nz = 0;
/** Whether the two boxes, each grown by `margin`, overlap; leaves how deep and which way in depth, nx, nz. */
function overlap(a: Solid, b: Solid, margin = 0) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const reach = a.hl + a.hw + b.hl + b.hw;
  if (dx * dx + dz * dz > (reach + margin) ** 2 || Math.abs(b.y - a.y) > 1.3) return false;
  depth = Infinity;
  for (let i = 0; i < 4; i++) {
    const o = i < 2 ? a : b;
    const ax = i % 2 ? o.fz : o.fx, az = i % 2 ? -o.fx : o.fz;
    const ra = a.hl * Math.abs(a.fx * ax + a.fz * az) + a.hw * Math.abs(a.fz * ax - a.fx * az);
    const rb = b.hl * Math.abs(b.fx * ax + b.fz * az) + b.hw * Math.abs(b.fz * ax - b.fx * az);
    const d = dx * ax + dz * az, over = ra + rb + margin - Math.abs(d);
    if (over <= 0) return false;
    if (over < depth) { depth = over; nx = d < 0 ? -ax : ax; nz = d < 0 ? -az : az; }
  }
  return true;
}

/** Whether nobody is where this car is: asked before a ghost turns solid again. */
export function free(world: object, me: Solid) {
  me.read();
  for (const s of fields.get(world) ?? []) if (s !== me && s.read() && overlap(me, s, 0.4)) return false;
  return true;
}

function solve(a: Solid, b: Solid): Hit | null {
  if (!overlap(a, b)) return null;
  const dx = b.x - a.x, dz = b.z - a.z;
  px = pz = count = 0;
  corners(a, b); corners(b, a);
  if (count) { px /= count; pz /= count; } else { px = a.x + dx / 2; pz = a.z + dz / 2; }
  const arx = px - a.x, arz = pz - a.z, brx = px - b.x, brz = pz - b.z;
  const vx = b.vx + b.w * brz - a.vx - a.w * arz, vz = b.vz - b.w * brx - a.vz + a.w * arx;
  const closing = -(vx * nx + vz * nz);
  const ia = 1 / (a.inertia * STIFF), ib = 1 / (b.inertia * STIFF), ma = 1 / a.mass, mb = 1 / b.mass;
  /** impulse needed to change the relative speed along (x, z) by one */
  const weight = (x: number, z: number) => {
    const ta = arz * x - arx * z, tb = brz * x - brx * z;
    return 1 / (ma + mb + ta * ta * ia + tb * tb * ib);
  };
  let jx = 0, jz = 0;           // given to b; a takes the opposite
  if (closing > 0) {
    // a slow touch hardly bounces at all, or cars leaning on each other would buzz
    const j = (1 + (closing > 1 ? BOUNCE : 0)) * closing * weight(nx, nz);
    const tx = -nz, tz = nx, slide = vx * tx + vz * tz;
    const rub = clamp(-slide * weight(tx, tz), -RUB * j, RUB * j);
    jx = nx * j + tx * rub; jz = nz * j + tz * rub;
  }
  // the overlap is eased out over a few steps: a jump apart would be a blow of its own
  const apart = Math.min(0.05, Math.max(0, depth - 0.02) * 0.2) / (ma + mb);
  const mercyA = a.kind === 'player' ? MERCY[b.kind] : 1, mercyB = b.kind === 'player' ? MERCY[a.kind] : 1;
  a.push(-jx * ma * mercyA, -jz * ma * mercyA, clamp(-(arz * jx - arx * jz) * ia, -MAX_SPIN, MAX_SPIN) * mercyA, -nx * apart * ma, -nz * apart * ma);
  b.push(jx * mb * mercyB, jz * mb * mercyB, clamp((brz * jx - brx * jz) * ib, -MAX_SPIN, MAX_SPIN) * mercyB, nx * apart * mb, nz * apart * mb);
  return { a, b, closing: Math.max(0, closing) };
}

const list: Solid[] = [];
/** After each physics step: every touching pair of cars in this world. */
export function collide(world: object, seen?: (hit: Hit) => void) {
  const set = fields.get(world);
  if (!set) return;
  list.length = 0;
  for (const s of set) if (s.read()) list.push(s);
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!a.loose && !b.loose) continue;
      const hit = solve(a, b);
      if (!hit) continue;
      seen?.(hit);
      a.read(); b.read();
    }
}
