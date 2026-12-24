// Loose things that can be knocked about. They have real weight, so the car feels every hit.
// Placed identically on every graphics level.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { PAD, ROAD_HALF, type Terrain } from './terrain.ts';
import { LIGHT_GROUPS, type Vehicle } from './vehicle.ts';
import { laneLine, type Layout } from './town.ts';
import { bySquare } from './batch.ts';

export type Kind = 'cone' | 'barrel' | 'crate' | 'bale' | 'fence' | 'lamp' | 'board' | 'tree' | 'post';
export const MASS: Record<Kind, number> = { cone: 7, barrel: 45, crate: 90, bale: 260, fence: 14, lamp: 75, board: 12, tree: 40, post: 5 };
const HALF: Record<Kind, number> = { cone: 0.35, barrel: 0.47, crate: 0.45, bale: 0.45, fence: 0.45, lamp: 2.6, board: 1, tree: 1.5, post: 0.45 };

export interface Prop { kind: Kind; home: THREE.Vector3; yaw: number; smashed?: number;
  body: RAPIER.RigidBody | null;               // only while the car is near
  make(): RAPIER.RigidBody;
  left?: { p: RAPIER.Vector; q: RAPIER.Rotation }; // where it was left lying
}

/** Stands fixed until the car hits it, and is not solid to the car: see smash(). */
const rootedKind = (kind: Kind) => kind === 'fence' || kind === 'lamp' || kind === 'board' || kind === 'tree' || kind === 'post';

export function createProps(world: RAPIER.World, terrain: Terrain, plan: Layout | null = null): Prop[] {
  const props: Prop[] = [];
  const add = (kind: Kind, x: number, z: number, lift = 0, yaw = 0) => {
    // where roads meet, what lines one of them must not end up standing on the other
    if ((kind === 'lamp' || kind === 'fence' || kind === 'board') && terrain.distanceToRoad(x, z) < 6) return;
    const half = HALF[kind];
    // the ground lies a little under the road; on roads and the square things stand on top of them
    const paved = terrain.distanceToRoad(x, z) < 7.2;
    // long things stand on the highest ground under them
    const reach = kind === 'fence' ? 1.05 : kind === 'board' ? 1.15 : 0;
    const ground = Math.max(...[-reach, 0, reach].map(d => terrain.height(x + Math.cos(yaw) * d, z - Math.sin(yaw) * d)));
    const home = new THREE.Vector3(x, ground + half + (paved ? (terrain.town ? 0.035 : 0.17) : 0.012) + lift, z);
    const prop: Prop = { kind, home, yaw, body: null, make: () => {
    const at = prop.left?.p ?? home;
    // fences, lamps and boards are rooted in place until the car hits them: they can never topple by themselves
    const rooted = rootedKind(kind) && prop.smashed === undefined;
    const body = world.createRigidBody((rooted ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
      .setTranslation(at.x, at.y, at.z)
      .setRotation(prop.left?.q ?? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw))
      .setCanSleep(true).setSleeping(true).setCcdEnabled(kind === 'cone' || kind === 'post'));
    const shape = kind === 'cone' ? RAPIER.ColliderDesc.cone(half, 0.26)
      : kind === 'barrel' ? RAPIER.ColliderDesc.cylinder(half, 0.32)
      : kind === 'crate' ? RAPIER.ColliderDesc.cuboid(half, half, half)
      : kind === 'fence' ? RAPIER.ColliderDesc.cuboid(1.08, half, 0.07)
      : kind === 'lamp' ? RAPIER.ColliderDesc.cylinder(half, 0.14)
      : kind === 'tree' ? RAPIER.ColliderDesc.cylinder(half, 0.16)
      : kind === 'board' ? RAPIER.ColliderDesc.cuboid(1.2, half, 0.1)
      : kind === 'post' ? RAPIER.ColliderDesc.cuboid(0.07, half, 0.07)
      : RAPIER.ColliderDesc.cuboid(0.8, half, 0.5);
    const light = rootedKind(kind);
    if (light) shape.setCollisionGroups(LIGHT_GROUPS);
    world.createCollider(shape.setMass(MASS[kind]).setFriction(0.7).setRestitution(0.2), body);
    // feet, so that thin things stay standing until something hits them
    if (reach) for (const side of [-0.8, 0.8])
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.06, 0.03, 0.3).setTranslation(side * reach, 0.03 - half, 0)
        .setDensity(0).setFriction(0.8).setCollisionGroups(LIGHT_GROUPS), body);
    return body;
    } };
    props.push(prop);
  };

  // reflector posts along the whole lap
  for (let s = 0; s < terrain.road.length; s += 14)
    for (const off of [8.3, -8.3]) {
      const p = terrain.road[s].clone().addScaledVector(terrain.side(s), off);
      // none on bridges: they would stand on the river bed, far below
      if (terrain.distanceToRoad(p.x, p.z) >= ROAD_HALF + 1.2 && terrain.sideRoad(p.x, p.z) >= 0.5
          && terrain.road[s].y - terrain.height(p.x, p.z) < 1.6) add('post', p.x, p.z);
    }

  // playground on the drift pad: a slalom, a wall of barrels and a stack of crates
  for (let i = 0; i < 9; i++) add('cone', PAD.x + (i % 2 ? 2.5 : -2.5), PAD.z - 40 + i * 9);
  for (let i = 0; i < 6; i++) add('barrel', PAD.x + 22 + (i % 3) * 0.8, PAD.z - 8 + Math.floor(i / 3) * 0.9);
  for (let level = 0; level < 4; level++)
    for (let i = 0; i < 4 - level; i++) add('crate', PAD.x - 28, PAD.z - 2 + i * 0.95 + level * 0.47, level * 0.91);
  // just past the start gate, so they are easy to find
  for (let i = 0; i < 5; i++) add('cone', 4.8, -10 + i * 5);
  for (let i = 0; i < 3; i++) add('barrel', -5.2, 20 + i * 1.3);

  // playgrounds beside the gravel roads: a pyramid of crates or barrels to smash, with cones leading up to it
  (plan ? ['pond', 'fields', 'meadow', 'dunes', 'knolls', 'outback', 'badlands', 'brook'] : []).forEach((id, n) => {
    const lane = terrain.lanes.find((l, i) => i >= 0 && !l.bridge && !l.main && Math.hypot(l.points[0].x - laneLine(id)[0][0], l.points[0].z - laneLine(id)[0][1]) < 1
      && Math.hypot(l.points[l.points.length - 1].x - laneLine(id).at(-1)![0], l.points[l.points.length - 1].z - laneLine(id).at(-1)![1]) < 1);
    if (!lane) return;
    const i = Math.floor(lane.points.length * 0.65), a = lane.points[i - 2], b = lane.points[i + 2], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const fx = (b.x - a.x) / len, fz = (b.z - a.z) / len;
    const at = (along: number, off: number) => [lane.points[i].x + fx * along + fz * off, lane.points[i].z + fz * along - fx * off] as const;
    const [cx, cz] = at(0, 13);
    if (terrain.distanceToRoad(cx, cz) < 9 || terrain.riverDistance(cx, cz) < 90 || plan!.buildings.some(h => cx > h.x0 - 5 && cx < h.x1 + 5 && cz > h.z0 - 5 && cz < h.z1 + 5)) return;
    const kind: Kind = n % 2 ? 'barrel' : 'crate';
    for (let level = 0; level < 3; level++)
      for (let k = 0; k < 3 - level; k++) add(kind, ...at((k + level / 2) * 0.98, 13), level * 0.93);
    for (let k = 1; k <= 4; k++) add('cone', ...at(-k * 6, k % 2 ? 9 : 11));
  });

  // hay bales outside sharp corners, cones at the roadside now and then
  const road = terrain.road, n = road.length;
  for (let i = 60; i < n; i += 12) {
    const d0 = road[(i + 8) % n].clone().sub(road[i]), d1 = road[i].clone().sub(road[(i - 8 + n) % n]);
    const turn = Math.atan2(d1.z * d0.x - d1.x * d0.z, d1.x * d0.x + d1.z * d0.z);
    const side = terrain.side(i);
    if (Math.abs(turn) > 0.3) {
      const off = turn > 0 ? 7.8 : -7.8;
      add('bale', road[i].x + side.x * off, road[i].z + side.z * off, 0, Math.atan2(side.x, side.z) + Math.PI / 2);
    } else if (i % 240 < 12) {
      for (let k = 0; k < 3; k++) add('cone', road[i + k * 2].x + side.x * 5.4, road[i + k * 2].z + side.z * 5.4);
    }
  }
  for (const f of plan?.fences ?? []) add('fence', f.x, f.z, 0, f.yaw);
  for (const l of plan?.lamps ?? []) add('lamp', l.x, l.z);
  for (const b of plan?.boards ?? []) add('board', b.x, b.z, 0, b.yaw);
  // young trees by the country roads: something to clip that gives way
  let side = 1, planted = 0;
  for (const lane of plan ? terrain.lanes : []) {
    if (lane.bridge) continue;
    for (let i = 8; i < lane.points.length - 8 && planted < 320; i += 14) {
      const a = lane.points[i - 1], b = lane.points[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      side = -side;
      const x = lane.points[i].x + (b.z - a.z) / len * 10 * side, z = lane.points[i].z - (b.x - a.x) / len * 10 * side;
      if (terrain.distanceToRoad(x, z) < 8.5 || terrain.riverDistance(x, z) < 90 || plan!.blocked(x, z)) continue;
      add('tree', x, z);
      planted++;
    }
  }
  return props;
}

/** Physics only for what is close to the car: hundreds of far-off things would cost frames for nothing. */
export function wakeNear(world: RAPIER.World, props: Prop[], x: number, z: number) {
  for (const p of props) {
    const t = p.left?.p ?? p.home;
    const at = p.body ? p.body.translation() : t;
    const d = Math.max(Math.abs(at.x - x), Math.abs(at.z - z));
    if (!p.body && d < 80) p.body = p.make();
    else if (p.body && d > 100) {
      p.left = { p: p.body.translation(), q: p.body.rotation() };
      world.removeRigidBody(p.body);
      p.body = null;
    }
  }
}

/** Knocks over whatever light thing the car has driven into, and takes a little speed for it. */
export function smash(props: Prop[], car: Vehicle) {
  const body = car.body, c = body.translation(), v = body.linvel();
  const speed = Math.hypot(v.x, v.z);
  if (speed < 1.5) return;
  const q = body.rotation();
  const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  const flat = Math.hypot(nose.x, nose.z) || 1, fx = nose.x / flat, fz = nose.z / flat;
  for (const p of props) {
    if (!p.body || !rootedKind(p.kind)) continue;
    // what still stands is where it was put: no need to ask the physics engine about each of hundreds
    const stood = p.left?.p ?? p.home;
    if (p.smashed === undefined && (Math.abs(stood.x - c.x) > 6 || Math.abs(stood.z - c.z) > 6)) continue;
    const t = p.body.translation();
    if (Math.abs(t.x - c.x) > 5 || Math.abs(t.z - c.z) > 5 || Math.abs(t.y - c.y) > 3.5) continue;
    // does any part of it reach inside the car's outline?
    const reach = p.kind === 'fence' || p.kind === 'board' ? 1 : 0;
    const hit = [-reach, 0, reach].some(k => {
      const dx = t.x + Math.cos(p.yaw) * k - c.x, dz = t.z - Math.sin(p.yaw) * k - c.z;
      return Math.abs(dx * fx + dz * fz) < 2.3 && Math.abs(dx * fz - dz * fx) < 1.15;
    });
    const pv = p.body.linvel();
    // one blow each: it flies off, and may not take speed from the car again and again
    if (!hit || Math.hypot(pv.x, pv.z) > speed * 0.6 || performance.now() - (p.smashed ?? -1e9) < 1500) continue;
    p.smashed = performance.now();
    p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    const jitter = () => (Math.random() - 0.5) * 4;
    p.body.setLinvel({ x: v.x * 1.15 + jitter(), y: 2.5 + speed * 0.12, z: v.z * 1.15 + jitter() }, true);
    p.body.setAngvel({ x: jitter() * 2, y: jitter() * 2, z: jitter() * 2 }, true);
    const keep = 1 - MASS[p.kind] / (car.body.mass() + MASS[p.kind]) * (p.kind === 'lamp' ? 1.8 : 1);
    body.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true);
    car.impact = Math.max(car.impact, p.kind === 'lamp' ? 3 : p.kind === 'post' ? 0.5 : 1);
  }
}

function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  draw(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const bands = (base: string, stripe: string, rows: [number, number][]) => paint(64, 128, c => {
  c.fillStyle = base; c.fillRect(0, 0, 64, 128);
  c.fillStyle = stripe;
  for (const [y, h] of rows) c.fillRect(0, y, 64, h);
});

/** Returns a function that copies the physics positions to the pictures. */
export function drawProps(scene: THREE.Scene, props: Prop[], range = 800) {
  const lathe = (points: [number, number][]) =>
    new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 18);
  const geometry: Record<Kind, THREE.BufferGeometry> = {
    cone: lathe([[0, -0.35], [0.27, -0.35], [0.27, -0.29], [0.17, -0.28], [0.035, 0.36], [0, 0.36]]),
    barrel: lathe([[0, -0.47], [0.29, -0.47], [0.32, -0.43], [0.3, -0.17], [0.33, -0.15], [0.3, -0.13],
      [0.3, 0.13], [0.33, 0.15], [0.3, 0.17], [0.32, 0.43], [0.29, 0.47], [0, 0.47]]),
    crate: new THREE.BoxGeometry(0.9, 0.9, 0.9),
    bale: new THREE.BoxGeometry(1.6, 0.9, 1),
    // rails and pointed pickets
    fence: mergeGeometries([
      new THREE.BoxGeometry(2.16, 0.09, 0.05).translate(0, 0.18, 0),
      new THREE.BoxGeometry(2.16, 0.09, 0.05).translate(0, -0.22, 0),
      ...Array.from({ length: 8 }, (_, i) => new THREE.BoxGeometry(0.13, 0.88, 0.04).translate(-0.98 + i * 0.28, 0, 0.045)),
    ]),
    lamp: mergeGeometries([
      new THREE.CylinderGeometry(0.09, 0.14, 5.2, 8),
      new THREE.BoxGeometry(0.5, 0.16, 0.5).translate(0, 2.65, 0),
      new THREE.SphereGeometry(0.17, 8, 6).translate(0, 2.52, 0),
    ]),
    tree: new THREE.BufferGeometry(),
    post: new THREE.BoxGeometry(0.11, 0.9, 0.11),
    board: mergeGeometries([
      new THREE.BoxGeometry(2.4, 1.2, 0.1).translate(0, 0.4, 0),
      new THREE.BoxGeometry(0.12, 0.8, 0.12).translate(-0.9, -0.6, 0),
      new THREE.BoxGeometry(0.12, 0.8, 0.12).translate(0.9, -0.6, 0),
    ]),
  };
  // trunk and two tufts of leaves, coloured corner by corner so it is one shape
  const tinted = (g: THREE.BufferGeometry, colour: number) => {
    const flat = g.index ? g.toNonIndexed() : g, c = new THREE.Color(colour), n = flat.attributes.position.count;
    flat.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3])), 3));
    return flat;
  };
  geometry.tree = mergeGeometries([
    tinted(new THREE.CylinderGeometry(0.08, 0.14, 1.8, 6).translate(0, -0.6, 0), 0x6b4a2b),
    tinted(new THREE.IcosahedronGeometry(0.85, 0).translate(0, 0.55, 0), 0x3f7d32),
    tinted(new THREE.IcosahedronGeometry(0.55, 0).translate(0.1, 1.15, 0.05), 0x55953c),
  ]);
  const wood = paint(128, 128, c => {
    c.fillStyle = '#a9763f'; c.fillRect(0, 0, 128, 128);
    c.strokeStyle = '#5f3f1f'; c.lineWidth = 9; c.strokeRect(5, 5, 118, 118);
    c.beginPath(); c.moveTo(8, 8); c.lineTo(120, 120); c.stroke();
    c.lineWidth = 2;
    for (let y = 30; y < 128; y += 30) { c.beginPath(); c.moveTo(0, y); c.lineTo(128, y); c.stroke(); }
  });
  const straw = paint(128, 128, c => {
    c.fillStyle = '#c9a24a'; c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) {
      c.strokeStyle = i % 2 ? '#e6c873' : '#96742c';
      const x = (i * 53) % 128, y = (i * 97) % 128;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 9, y + (i % 5) - 2); c.stroke();
    }
    c.fillStyle = '#5b4a2a'; c.fillRect(34, 0, 4, 128); c.fillRect(90, 0, 4, 128);
  });
  // white with an orange reflector at the top that shines a little by itself
  const reflector = bands('#e8e8e8', '#ff7a18', [[6, 24]]), glow = bands('#000000', '#ff5a00', [[6, 24]]);
  const material: Record<Kind, THREE.Material> = {
    post: new THREE.MeshLambertMaterial({ map: reflector, emissive: 0x999999, emissiveMap: glow }),
    cone: new THREE.MeshStandardMaterial({ map: bands('#ff5a10', '#f4f4f4', [[40, 16], [68, 10]]), roughness: 0.6 }),
    barrel: new THREE.MeshStandardMaterial({ map: bands('#1f5fb0', '#d9d9d9', [[56, 16]]), metalness: 0.6, roughness: 0.4 }),
    crate: new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85 }),
    bale: new THREE.MeshStandardMaterial({ map: straw, roughness: 1 }),
    fence: new THREE.MeshStandardMaterial({ color: 0xded6c4, roughness: 0.8 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0x33383e, metalness: 0.7, roughness: 0.4 }),
    tree: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }),
    board: new THREE.MeshStandardMaterial({ color: 0xff2d6f, emissive: 0x55001a, roughness: 0.6 }),
  };
  // one drawing group per kind and map square
  const groups = (Object.keys(MASS) as Kind[]).flatMap(kind => bySquare(props.filter(p => p.kind === kind), p => p.home, 960).map(list => {
    const mesh = new THREE.InstancedMesh(geometry[kind], material[kind], list.length);
    mesh.receiveShadow = true;
    mesh.castShadow = kind !== 'post';          // too thin for a shadow worth drawing
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return { list, mesh };
  }));
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  let first = true;
  /** true while something knocked is moving: its shadow needs redrawing */
  return (camera: THREE.Vector3) => {
    let moved = false;
    for (const { list, mesh } of groups) {
      // far beyond what the fog lets through there is nothing to see
      if (!first) {
        const s = mesh.boundingSphere!;
        mesh.visible = Math.hypot(camera.x - s.center.x, camera.z - s.center.z) - s.radius < range;
      }
      let changed = false;
      list.forEach((prop, i) => {
        const body = prop.body;
        if (first) {
          m.compose(prop.home, q.setFromAxisAngle(up, prop.yaw), one);
          mesh.setMatrixAt(i, m);
          changed = true;
        }
        if (!body || body.isFixed() || body.isSleeping()) return;
        p.copy(body.translation() as THREE.Vector3);
        q.copy(body.rotation() as THREE.Quaternion);
        mesh.setMatrixAt(i, m.compose(p, q, one));
        changed = true;
        if (mesh.castShadow) moved = true;
      });
      if (changed) mesh.instanceMatrix.needsUpdate = true;
      // room for whatever gets knocked away from its place
      if (first) { mesh.computeBoundingSphere(); mesh.boundingSphere!.radius += 40; }
    }
    first = false;
    return moved;
  };
}
