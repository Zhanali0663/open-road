// Other people's cars on the roads. Far cheaper than racing cars: they glide along their lane and
// only become a loose physical body when something runs into them. The blow itself is crash.ts.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { loadGarageCar } from './carModel.ts';
import { TUNE, WRECK_GROUPS } from './vehicle.ts';
import { addSolid, type Solid } from './crash.ts';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

const KINDS = ['sedan', 'suv', 'hatchback', 'wagon', 'compact', 'minivan', 'pickup', 'offroad'];
const LANE = 3.2;                 // m to the right of the middle of the road
const MASS = 1100;                // lighter than a racing car, so it is the one that gets thrown

export interface Route { points: Point[]; speed: number; loop: boolean; }
interface Npc {
  mesh: THREE.Group; route: Route; lengths: number[]; s: number; way: 1 | -1;
  x: number; z: number; yaw: number; speed: number; waited: number;
  body: RAPIER.RigidBody | null; wreck: number; turn: number;   // how far round a turn at the end of a road, rad       // s since it was hit, 0 while driving
  on: boolean;
}

/** One car as a few meshes: its wheels do not turn, so nothing has to be drawn separately. */
async function template(id: string) {
  const model = await loadGarageCar(id, TUNE.comHeight, 256);
  for (const w of model.wheels) w.pivot.position.set(w.position.x, w.position.y - TUNE.comHeight, w.position.z);
  model.root.updateMatrixWorld(true);
  const groups = new Map<string, { material: THREE.Material; list: THREE.BufferGeometry[] }>();
  model.root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.MeshStandardMaterial;
    // the four wheels come with four copies of the same materials
    const key = material.vertexColors ? 'plain' : material.name.replace(/\.\d+$/, '');
    if (!groups.has(key)) groups.set(key, { material, list: [] });
    groups.get(key)!.list.push(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
  });
  await MeshoptSimplifier.ready;
  const car = new THREE.Group();
  for (const { material, list } of groups.values()) {
    const merged = mergeGeometries(list);
    if (!merged) continue;
    if (merged.index) {
      const position = merged.attributes.position, points = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) points.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
      const [index] = MeshoptSimplifier.simplify(new Uint32Array(merged.index.array), points, 3, 0, 0.025, ['ErrorAbsolute']);
      merged.setIndex(new THREE.BufferAttribute(index, 1));
    }
    car.add(new THREE.Mesh(merged, material));
  }
  const far = farCopy(car);
  if (far) { far.name = 'far'; far.visible = false; car.add(far); }
  return car;
}

/** The whole car as one mesh, the colours of its pictures painted onto its points: for further away, where
 *  nobody could tell, one thing to draw instead of five. */
function farCopy(car: THREE.Group) {
  const parts: THREE.BufferGeometry[] = [], colour = new THREE.Color();
  for (const child of car.children) {
    const mesh = child as THREE.Mesh, material = mesh.material as THREE.MeshStandardMaterial;
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    const n = g.attributes.position.count, colours = new Float32Array(n * 3), uv = g.attributes.uv, own = material.vertexColors ? g.attributes.color : null;
    let pixels: ImageData | null = null;
    const image = material.map?.image as CanvasImageSource | undefined;
    if (image && uv) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      c.drawImage(image, 0, 0, 64, 64);
      pixels = c.getImageData(0, 0, 64, 64);
    }
    const flip = material.map?.flipY;
    for (let i = 0; i < n; i++) {
      if (material.transparent) colour.setRGB(0.02, 0.03, 0.04);
      else {
        colour.copy(material.color);
        if (pixels) {
          const wrap = (v: number) => Math.min(63, Math.floor((v - Math.floor(v)) * 64));
          const at = ((flip ? 63 - wrap(uv.getY(i)) : wrap(uv.getY(i))) * 64 + wrap(uv.getX(i))) * 4, d = pixels.data;
          colour.multiply(new THREE.Color().setRGB(d[at] / 255, d[at + 1] / 255, d[at + 2] / 255, THREE.SRGBColorSpace));
        }
        if (own) colour.multiply(new THREE.Color(own.getX(i), own.getY(i), own.getZ(i)));
      }
      colour.toArray(colours, i * 3);
    }
    for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
    // some files store their points as whole numbers, others do not: made alike
    for (const a of ['position', 'normal']) {
      const from = g.attributes[a], list = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) list.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
      g.setAttribute(a, new THREE.BufferAttribute(list, 3));
    }
    g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    parts.push(g);
  }
  const all = mergeGeometries(parts);
  return all && new THREE.Mesh(all, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}
/** Which of the two is drawn. */
function detail(mesh: THREE.Group, away: number) {
  const far = away > 48;
  if (mesh.userData.far === far) return;
  mesh.userData.far = far;
  const single = mesh.children.some(c => c.name === 'far');
  for (const c of mesh.children) c.visible = c.name === 'far' ? far : !far || !single;
}

/** A traffic car as crash.ts sees it. Also used by the crash tests. */
export function npcSolid(world: RAPIER.World, n: Pick<Npc, 'mesh' | 'x' | 'z' | 'yaw' | 'speed' | 's' | 'way' | 'body' | 'wreck' | 'on'>): Solid {
  /** Knocked off its lane: from here on the physics engine carries it. */
  function loosen(vx: number, vz: number, spin: number, hit: number) {
    const at = n.mesh.position, side = Math.random() - 0.5;
    n.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(at.x, at.y, at.z).setRotation(n.mesh.quaternion)
      // a small hop and a lean: it reads as knocked away, and it can never go far up
      .setLinvel(vx, Math.min(2.5, hit * 0.12), vz)
      .setAngvel({ x: side * Math.min(1, hit * 0.05), y: spin, z: side * Math.min(1.5, hit * 0.08) })
      .setLinearDamping(0.15).setAngularDamping(0.6).setCcdEnabled(true));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.85, 0.42, 1.95).setTranslation(0, 0.05, 0)
      .setMass(MASS).setFriction(0.3).setRestitution(0).setCollisionGroups(WRECK_GROUPS), n.body);
    n.wreck = 0.001;
  }
  return {
    x: 0, y: 0, z: 0, fx: 0, fz: 1, vx: 0, vz: 0, w: 0, hw: 0.87, hl: 1.97, mass: MASS, inertia: 2000,
    kind: 'traffic', loose: false,
    read() {
      if (!n.on) return false;
      this.loose = !!n.body;
      if (n.body) {
        const p = n.body.translation(), q = n.body.rotation(), v = n.body.linvel();
        const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), flat = Math.hypot(fx, fz) || 1;
        this.x = p.x; this.y = p.y; this.z = p.z; this.fx = fx / flat; this.fz = fz / flat;
        const w = n.body.angvel();
        this.vx = v.x; this.vz = v.z; this.w = w.y;
        // it may lean and skid, but a box catching on the ground at speed must not cartwheel into the sky
        const lean = Math.hypot(w.x, w.z), most = q.x * q.x + q.z * q.z > 0.015 ? 0.3 : 1.2;
        if (v.y > 2.5 || lean > most || Math.abs(w.y) > 5) {
          const k = Math.min(1, most / (lean || 1));
          n.body.setLinvel({ x: v.x, y: Math.min(v.y, 2.5), z: v.z }, true);
          n.body.setAngvel({ x: w.x * k, y: Math.max(-5, Math.min(5, w.y)), z: w.z * k }, true);
        }
      } else {
        this.x = n.x; this.y = n.mesh.position.y; this.z = n.z;
        this.fx = Math.sin(n.yaw); this.fz = Math.cos(n.yaw);
        this.vx = this.fx * n.speed; this.vz = this.fz * n.speed; this.w = 0;
      }
      return true;
    },
    push(dvx, dvz, dw, dx, dz) {
      if (n.body) {
        const p = n.body.translation(), v = n.body.linvel(), w = n.body.angvel();
        n.body.setTranslation({ x: p.x + dx, y: p.y, z: p.z + dz }, true);
        n.body.setLinvel({ x: v.x + dvx, y: v.y, z: v.z + dvz }, true);
        if (dw) n.body.setAngvel({ x: w.x, y: Math.max(-4, Math.min(4, w.y + dw)), z: w.z }, true);
        return;
      }
      const hit = Math.hypot(dvx, dvz);
      // the faintest touch only slows it
      if (hit < 0.6) n.speed = Math.max(0, n.speed + dvx * this.fx + dvz * this.fz);
      else loosen(this.vx + dvx, this.vz + dvz, dw, hit);
      // overlap without a blow is left to the other car to back out of
      const made = n.body as RAPIER.RigidBody | null;
      made?.setTranslation({ x: n.mesh.position.x + dx, y: n.mesh.position.y, z: n.mesh.position.z + dz }, true);
    },
  };
}

export async function createTraffic(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain, routes: Route[], count: number, shadow: () => THREE.Object3D) {
  const templates = await Promise.all(KINDS.map(template));
  // copies share the shapes and pictures of their template
  const npcs: Npc[] = Array.from({ length: count }, (_, i) => {
    const mesh = templates[i % templates.length].clone();
    mesh.add(shadow());
    mesh.visible = false;
    scene.add(mesh);
    const n: Npc = { mesh, route: routes[0], lengths: [], s: 0, way: 1, x: 0, z: 0, yaw: 0, speed: 0, waited: 0, body: null, wreck: 0, turn: 0, on: false };
    addSolid(world, npcSolid(world, n));
    return n;
  });
  const measured = routes.map(r => {
    const lengths = [0];
    for (let i = 1; i < r.points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]));
    return { route: r, lengths };
  });
  const total = measured.reduce((s, m) => s + m.lengths[m.lengths.length - 1], 0);

  /** Where a car at distance s of its route is, keeping to the right. */
  function at(n: Npc) {
    const { points } = n.route, l = n.lengths;
    let lo = 0, hi = l.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (l[m] <= n.s) lo = m; else hi = m; }
    const [ax, az] = points[lo], [bx, bz] = points[hi];
    const len = l[hi] - l[lo] || 1, t = (n.s - l[lo]) / len;
    const dx = (bx - ax) / len * n.way, dz = (bz - az) / len * n.way;
    n.x = ax + (bx - ax) * t - dz * LANE;
    n.z = az + (bz - az) * t + dx * LANE;
    n.yaw = Math.atan2(dx, dz);
  }
  function remove(n: Npc) {
    if (n.body) world.removeRigidBody(n.body);
    n.body = null;
    n.on = n.mesh.visible = false;
    n.wreck = n.turn = 0;
  }
  /** Turns round at the end of a road: half a circle over to the other lane, instead of vanishing. */
  function swing(n: Npc, dt: number) {
    const { points } = n.route, end = n.way > 0 ? points.length - 1 : 0, before = n.way > 0 ? end - 1 : 1;
    const [cx, cz] = points[end], [ax, az] = points[before], len = Math.hypot(cx - ax, cz - az) || 1;
    const dx = (cx - ax) / len, dz = (cz - az) / len, a = n.turn = Math.min(Math.PI, n.turn + 4 * dt / LANE);
    const c = Math.cos(a), s = Math.sin(a);
    n.x = cx + (-dz * c + dx * s) * LANE;
    n.z = cz + (dx * c + dz * s) * LANE;
    n.yaw = Math.atan2(dx * c + dz * s, dz * c - dx * s);
    if (a >= Math.PI) { n.way = n.way > 0 ? -1 : 1; n.turn = 0; }
    pose(n);
  }
  /** Puts a car somewhere out of the way of the player, far enough not to appear before their eyes. */
  function spawn(n: Npc, px: number, pz: number, from: number) {
    let pick = Math.random() * total;
    const m = measured.find(m => (pick -= m.lengths[m.lengths.length - 1]) <= 0) ?? measured[0];
    n.route = m.route; n.lengths = m.lengths;
    n.s = Math.random() * m.lengths[m.lengths.length - 1];
    n.way = Math.random() < 0.5 ? 1 : -1;
    at(n);
    const d = Math.hypot(n.x - px, n.z - pz);
    if (d < from || d > 220 || npcs.some(o => o !== n && o.on && Math.hypot(o.x - n.x, o.z - n.z) < 25)) return;
    n.speed = n.route.speed;
    n.waited = 0;
    n.on = true;
    pose(n);
  }
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  function pose(n: Npc) {
    const fx = Math.sin(n.yaw), fz = Math.cos(n.yaw);
    const front = terrain.roadHeight(n.x + fx * 1.4, n.z + fz * 1.4), back = terrain.roadHeight(n.x - fx * 1.4, n.z - fz * 1.4);
    n.mesh.position.set(n.x, (front + back) / 2 + TUNE.comHeight, n.z);
    n.mesh.quaternion.setFromEuler(euler.set(Math.atan2(back - front, 2.8), n.yaw, 0));
    n.mesh.visible = true;
  }

  let first = true;
  return {
    clear() { npcs.forEach(remove); first = true; },
    /** Remembers where every car is, for the rewind. */
    save() {
      const kept = npcs.filter(n => n.on && !n.wreck).map(n => [n, n.route, n.lengths, n.s, n.way, n.speed, n.x, n.z, n.yaw] as const);
      return () => {
        for (const [n, route, lengths, s, way, speed, x, z, yaw] of kept) {
          if (!n.on || n.wreck) continue;
          Object.assign(n, { route, lengths, s, way, speed, x, z, yaw });
          n.mesh.position.x = x; n.mesh.position.z = z; n.mesh.rotation.y = yaw;
        }
      };
    },
    /** Cars driving normally, for near-miss points. */
    near: () => npcs.filter(n => n.on && !n.wreck),
    /** `look` is the way the camera faces: nothing may vanish in front of it. */
    update(px: number, pz: number, dt: number, look: { x: number; z: number }) {
      for (const n of npcs) {
        if (!n.on) { spawn(n, px, pz, first ? 35 : 90); continue; }
        const away = Math.hypot(n.x - px, n.z - pz);
        detail(n.mesh, away);
        const behind = (n.x - px) * look.x + (n.z - pz) * look.z < -20;
        if (away > 300 || (behind && away > 120) || (behind && n.wreck > 6 && away > 50)) { remove(n); continue; }
        if (n.wreck) {
          n.wreck += dt;
          const t = n.body!.translation(), r = n.body!.rotation();
          n.x = t.x; n.z = t.z;
          n.mesh.position.set(t.x, t.y, t.z);
          n.mesh.quaternion.set(r.x, r.y, r.z, r.w);
          continue;
        }
        if (n.turn) { swing(n, dt); continue; }
        // brake for whatever is just ahead in the same lane
        const fx = Math.sin(n.yaw), fz = Math.cos(n.yaw);
        const inWay = (x: number, z: number) => {
          const ahead = (x - n.x) * fx + (z - n.z) * fz, side = (x - n.x) * fz - (z - n.z) * fx;
          return ahead > 0 && ahead < 8 + n.speed && Math.abs(side) < 2.3;
        };
        const player = inWay(px, pz);
        // two cars waiting for each other at a crossing: after a while one goes on
        // Two cars at a crossing may wait for each other, so after a while one goes on. One in the same
        // lane or a wreck is never driven into: that is how cars ended up stacked on each other.
        const stop = player || npcs.some((o, i) => {
          if (o === n || !o.on) return false;
          const along = Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz > 0.5;
          if (along && Math.hypot(o.x - n.x, o.z - n.z) < 4.5 && npcs.indexOf(n) > i) return true;
          return (along || o.wreck > 0 || n.waited < 4) && inWay(o.x, o.z);
        });
        n.waited = stop ? n.waited + dt : n.speed > 4 ? 0 : n.waited;
        n.speed += Math.max(-9 * dt, Math.min(3 * dt, (stop ? 0 : n.route.speed) - n.speed));
        const length = n.lengths[n.lengths.length - 1];
        n.s += n.speed * n.way * dt;
        if (n.s < 0 || n.s > length) {
          if (n.route.loop) n.s = (n.s + length) % length;
          else { n.s = n.s < 0 ? 0 : length; n.turn = 0.001; continue; }
        }
        at(n);
        pose(n);
      }
      first = false;
    },
  };
}
