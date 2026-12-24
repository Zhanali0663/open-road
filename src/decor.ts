// The small things that make places differ: cars, stalls, poles, animals, flowers, reeds.
// All are built in code and merged into one mesh per map square, so variety costs few draw calls.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Terrain, random } from './terrain.ts';
import { STREETS, LANES, lanePath, inTown, streetDistance, atSite, SITES, type SiteKind, type Layout } from './town.ts';
import { fixed } from './stream.ts';
import { addSolid, type Solid } from './crash.ts';
import { WRECK_GROUPS } from './vehicle.ts';
import type { Quality } from './quality.ts';
import { slim } from './slim.ts';

type Part = [THREE.BufferGeometry, number];
const paint = ([g, color]: Part) => {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute('uv');
  const c = new THREE.Color(color), n = flat.attributes.position.count, data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(data, i * 3);
  return flat.setAttribute('color', new THREE.BufferAttribute(data, 3));
};
const model = (...parts: Part[]) => slim(mergeGeometries(parts.map(paint)));
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const tube = (top: number, bottom: number, h: number, x: number, y: number, z: number, sides = 7) =>
  new THREE.CylinderGeometry(top, bottom, h, sides).translate(x, y, z);
const ball = (r: number, x: number, y: number, z: number, sy = 1) => new THREE.IcosahedronGeometry(r, 0).scale(1, sy, 1).translate(x, y, z);
const wheel = (r: number, x: number, z: number) => new THREE.CylinderGeometry(r, r, 0.3, 10).rotateZ(Math.PI / 2).translate(x, r, z);

/** A side view (z forward, y up) given a width and rounded edges. */
const profile = (points: [number, number][], width: number, bevel: number) => {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelThickness: bevel, bevelSize: bevel,
    bevelOffset: -bevel, bevelSegments: 1, steps: 1 }).translate(0, 0, bevel - width / 2).rotateY(-Math.PI / 2);
};
/** The flank with its two round wheel arches, from the tail to the nose. */
const flank = (top: [number, number][]): [number, number][] => {
  const arch = (z: number): [number, number][] => [0, 1, 2, 3, 4, 5, 6].map(i =>
    [z - 0.43 * Math.cos(i * Math.PI / 6), 0.33 + 0.43 * Math.sin(i * Math.PI / 6)]);
  return [[-2.08, 0.34], ...arch(-1.33), ...arch(1.33), [2.06, 0.34], ...top];
};
// three shapes of cabin: saloon, hatchback, estate
const CABINS: [number, number][][] = [
  [[0.75, 0.92], [0.15, 1.42], [-0.85, 1.42], [-1.4, 0.95]],
  [[0.85, 0.92], [0.2, 1.46], [-1.25, 1.46], [-1.85, 0.95]],
  [[0.75, 0.92], [0.15, 1.48], [-1.85, 1.48], [-2.04, 0.95]],
];
const car = (body: number, style: number) => {
  const cabin = CABINS[style], [, front, rear] = cabin, roof = front[1];
  return model(
    [profile(flank([[2.12, 0.55], [2.05, 0.76], [1.75, 0.84], [0.8, 0.95], [-1.5, 0.98], [-2.05, 0.9], [-2.12, 0.55]]), 1.82, 0.14), body],
    [profile(cabin, 1.6, 0.1), 0x233241],
    [profile([[front[0] + 0.04, roof - 0.06], [front[0] - 0.08, roof + 0.04], [rear[0] + 0.08, roof + 0.04], [rear[0] - 0.04, roof - 0.06]], 1.56, 0.04), body],
    [box(1.58, roof - 0.95, 0.09, 0, (roof + 0.95) / 2, (front[0] + rear[0]) / 2), body],
    [box(0.42, 0.13, 0.06, 0.55, 0.68, 2.1), 0xf4f1d0], [box(0.42, 0.13, 0.06, -0.55, 0.68, 2.1), 0xf4f1d0],
    [box(0.45, 0.14, 0.06, 0.55, 0.74, -2.11), 0xa01818], [box(0.45, 0.14, 0.06, -0.55, 0.74, -2.11), 0xa01818],
    [box(0.6, 0.17, 0.06, 0, 0.56, 2.11), 0x17181a], [box(1.3, 0.22, 2, 0, 0.42, 0), 0x17181a],
    ...[-1.33, 1.33].flatMap(z => [-0.8, 0.8].flatMap(x => [
      [new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12).rotateZ(Math.PI / 2).translate(x, 0.34, z), 0x17181a],
      [new THREE.CylinderGeometry(0.2, 0.2, 0.26, 6).rotateZ(Math.PI / 2).translate(x, 0.34, z), 0xaeb4ba]] as Part[])));
};
const truck = (cab: number) => model(
  [box(2.3, 1.9, 1.9, 0, 1.55, 2.2), cab], [box(2.1, 0.7, 0.1, 0, 2, 3.16), 0x2a3947], [box(2.4, 2.4, 4.6, 0, 1.95, -1.2), 0xd9d6cc],
  [box(2, 0.3, 6.4, 0, 0.75, 0), 0x25272a], [wheel(0.55, 1.05, 2.2), 0x17181a], [wheel(0.55, -1.05, 2.2), 0x17181a],
  [wheel(0.55, 1.05, -2.3), 0x17181a], [wheel(0.55, -1.05, -2.3), 0x17181a]);
const tractor = () => model(
  [box(1.2, 0.8, 2.2, 0, 1.1, 0.5), 0x2f7d32], [box(1.3, 1.2, 1.1, 0, 2, -0.7), 0x2a3947], [box(1.45, 0.12, 1.3, 0, 2.66, -0.7), 0x2f7d32],
  [wheel(0.85, 0.85, -0.8), 0x17181a], [wheel(0.85, -0.85, -0.8), 0x17181a], [wheel(0.45, 0.75, 1.3), 0x17181a], [wheel(0.45, -0.75, 1.3), 0x17181a],
  [tube(0.07, 0.07, 1, 0.4, 2, 0.8), 0x25272a]);
const animal = (coat: number, head: number, size: number) => model(
  [box(0.75, 0.75, 1.5, 0, 0.95, 0), coat], [box(0.4, 0.45, 0.55, 0, 1.35, 0.95), head],
  ...[[-0.25, -0.55], [0.25, -0.55], [-0.25, 0.55], [0.25, 0.55]].map(([x, z]) => [box(0.17, 0.65, 0.17, x, 0.33, z), head] as Part)).scale(size, size, size);
const billboard = (face: number, stripe: number) => model(
  [box(0.3, 4, 0.3, -2.6, 2, 0), 0x565b61], [box(0.3, 4, 0.3, 2.6, 2, 0), 0x565b61], [box(7, 3, 0.25, 0, 5, 0), face],
  [box(5.6, 0.7, 0.32, 0, 5.5, 0), stripe], [box(3, 0.45, 0.32, -0.9, 4.4, 0), 0xf5f2ea]);
const stall = (roof: number) => model(
  [box(3, 1, 1.4, 0, 0.5, 0), 0x8a6238], [box(3.4, 0.14, 2, 0, 2.6, 0), roof], [box(3.4, 0.35, 0.08, 0, 2.4, 1), 0xf3efe6],
  ...[-1.45, 1.45].flatMap(x => [-0.65, 0.65].map(z => [box(0.1, 2.6, 0.1, x, 1.3, z), 0x6b4a2a] as Part)),
  [ball(0.22, -0.8, 1.2, 0), 0xd9402f], [ball(0.22, -0.2, 1.2, 0.2), 0xe8a21f], [ball(0.22, 0.5, 1.2, -0.1), 0x6aa62b], [ball(0.22, 1, 1.2, 0.15), 0xd9402f]);
const flowers = (petal: number, rnd: () => number) => model(...Array.from({ length: 9 }, () => {
  const x = (rnd() - 0.5) * 2.4, z = (rnd() - 0.5) * 2.4, h = 0.25 + rnd() * 0.3;
  return [[box(0.03, h, 0.03, x, h / 2, z), 0x4f7a2a], [ball(0.09, x, h, z, 0.6), petal]] as Part[];
}).flat());
const stems = (color: number, tip: number, tall: number, rnd: () => number) => model(...Array.from({ length: 12 }, () => {
  const x = (rnd() - 0.5) * 1.6, z = (rnd() - 0.5) * 1.6, h = tall * (0.6 + rnd() * 0.6);
  return [[new THREE.ConeGeometry(0.07, h, 3).translate(x, h / 2, z), color], [box(0.07, 0.22, 0.07, x, h, z), tip]] as Part[];
}).flat());

/** hit: boxes the car bumps into, matching what is drawn: [half width, half height, half length, x, z] */
interface Kind { geometry: THREE.BufferGeometry; hit: number[][]; small?: boolean }

function kinds(): Record<string, Kind> {
  const rnd = random(31);
  // `half` is the half width of a square footprint, or [half width, half length]; 0 = drives through
  const solid = (geometry: THREE.BufferGeometry, half: number | [number, number], height: number): Kind => {
    const [w, l] = typeof half === 'number' ? [half, half] : half;
    return { geometry, hit: w ? [[w, height / 2, l, 0, 0]] : [] };
  };
  const soft = (geometry: THREE.BufferGeometry, small = false): Kind => ({ geometry, hit: [], small });
  const list: Record<string, Kind> = {
    carRed: solid(car(0xc0392b, 0), [0.9, 2.1], 1.5), carBlue: solid(car(0x2462b5, 1), [0.9, 2.1], 1.5), carWhite: solid(car(0xe6e8ea, 2), [0.9, 2.1], 1.5),
    carYellow: solid(car(0xe8b219, 1), [0.9, 2.1], 1.5), carGreen: solid(car(0x2e7d5b, 0), [0.9, 2.1], 1.5),
    truckRed: solid(truck(0xb53027), [1.2, 3.2], 3), truckBlue: solid(truck(0x1f5fa8), [1.2, 3.2], 3), tractor: solid(tractor(), [1, 1.6], 2.6),
    bench: solid(model([box(1.8, 0.1, 0.5, 0, 0.5, 0), 0x8a5a30], [box(1.8, 0.45, 0.08, 0, 0.85, -0.22), 0x8a5a30],
      [box(0.1, 0.5, 0.5, -0.8, 0.25, 0), 0x2b2e33], [box(0.1, 0.5, 0.5, 0.8, 0.25, 0), 0x2b2e33]), 0, 0),
    busStop: solid(model([box(4, 0.15, 1.8, 0, 2.7, 0), 0x2a6f97], [box(4, 2.2, 0.08, 0, 1.4, -0.8), 0x9fc3d6],
      [box(0.12, 2.7, 0.12, -1.9, 1.35, 0.8), 0x555b61], [box(0.12, 2.7, 0.12, 1.9, 1.35, 0.8), 0x555b61], [box(2.4, 0.1, 0.4, 0, 0.55, -0.5), 0x8a5a30]), [2, 0.85], 2.7),
    stallRed: solid(stall(0xc0392b), [1.5, 0.75], 2.6), stallBlue: solid(stall(0x2462b5), [1.5, 0.75], 2.6), stallGreen: solid(stall(0x2e7d5b), [1.5, 0.75], 2.6),
    pole: solid(model([tube(0.12, 0.18, 9, 0, 4.5, 0), 0x6b5138], [box(2, 0.12, 0.12, 0, 8.6, 0), 0x6b5138],
      [box(0.1, 0.2, 0.1, -0.9, 8.75, 0), 0xdfe6ea], [box(0.1, 0.2, 0.1, 0.9, 8.75, 0), 0xdfe6ea]), 0.16, 9),
    billboardPink: solid(billboard(0xe8356d, 0xffd23f), 0, 0), billboardBlue: solid(billboard(0x1d4ed8, 0x7dd3fc), 0, 0),
    billboardGreen: solid(billboard(0x166534, 0xfacc15), 0, 0),
    silo: solid(model([tube(2.6, 2.6, 11, 0, 5.5, 0, 14), 0xb9c0c4], [ball(2.65, 0, 11, 0, 0.6), 0x8d969b], [tube(2.66, 2.66, 0.25, 0, 3.5, 0, 14), 0x8d969b], [tube(2.66, 2.66, 0.25, 0, 7.5, 0, 14), 0x8d969b]), 2.3, 11),
    waterTower: solid(model([tube(3, 3, 4, 0, 16, 0, 12), 0x9a4f36], [new THREE.ConeGeometry(3.3, 2, 12).translate(0, 19, 0), 0x55595e],
      ...[[-2, -2], [2, -2], [-2, 2], [2, 2]].map(([x, z]) => [box(0.35, 14, 0.35, x, 7, z), 0x55595e] as Part)), 0, 0),
    pumps: solid(model([box(12, 0.5, 8, 0, 5, 0), 0xf2f2ee], [box(12.1, 0.3, 8.1, 0, 4.75, 0), 0xd23b2e],
      [box(0.4, 5, 0.4, -5, 2.5, 0), 0xc8ccd0], [box(0.4, 5, 0.4, 5, 2.5, 0), 0xc8ccd0],
      ...[-2.2, 2.2].flatMap(x => [[box(0.8, 1.7, 0.6, x, 0.85, 0), 0xd23b2e], [box(0.55, 0.45, 0.62, x, 1.35, 0), 0x22303c]] as Part[])), 0, 0),
    tent: solid(model([new THREE.ConeGeometry(2, 1.9, 4).rotateY(Math.PI / 4).translate(0, 0.95, 0), 0xe07a1f], [box(0.7, 0.9, 0.1, 0, 0.45, 1.3), 0x4a2f14]), 1, 1.8),
    hayRoll: solid(model([new THREE.CylinderGeometry(0.85, 0.85, 1.4, 12).rotateZ(Math.PI / 2).translate(0, 0.85, 0), 0xd0a843]), [0.7, 0.85], 1.6),
    hayStack: solid(model([new THREE.ConeGeometry(2.1, 3, 9).translate(0, 1.5, 0), 0xc99f3c]), 1.3, 2.6),
    logs: solid(model(...[[-0.55, 0.3], [0.05, 0.3], [0.65, 0.3], [-0.25, 0.8], [0.35, 0.8]].map(([x, y]) =>
      [new THREE.CylinderGeometry(0.3, 0.3, 3.4, 8).rotateX(Math.PI / 2).translate(x, y, 0), 0x7a5230] as Part)), [0.95, 1.7], 1.1),
    cow: solid(animal(0xf0ece4, 0x2f2a26, 1.1), [0.42, 0.85], 1.6), cowBrown: solid(animal(0x8a5a36, 0x5b3a22, 1.1), [0.42, 0.85], 1.6),
    sheep: solid(animal(0xe8e4d8, 0x3a332c, 0.7), [0.27, 0.55], 1),
    stump: soft(model([tube(0.35, 0.5, 0.55, 0, 0.27, 0), 0x6b4a2c], [tube(0.34, 0.34, 0.03, 0, 0.56, 0), 0xc9a26a])),
    flowersRed: soft(flowers(0xe03c31, rnd), true), flowersYellow: soft(flowers(0xf5c518, rnd), true),
    flowersViolet: soft(flowers(0x8b5cf6, rnd), true), flowersWhite: soft(flowers(0xf5f5f0, rnd), true),
    reeds: soft(stems(0x8a9a45, 0x6b4423, 1.7, rnd), true), tallGrass: soft(stems(0x7fa03a, 0xc8b560, 0.8, rnd), true),
    fern: soft(model(...Array.from({ length: 7 }, (_, i) =>
      [new THREE.ConeGeometry(0.16, 1, 3).scale(1, 1, 0.25).translate(0, 0.5, 0).rotateZ(0.8).rotateY(i * 0.9), 0x3f7d32] as Part)), true),
    mushrooms: soft(model(...[[0, 0, 1], [0.4, 0.2, 0.7], [-0.3, 0.35, 0.6]].flatMap(([x, z, s]) =>
      [[tube(0.06 * s, 0.08 * s, 0.3 * s, x, 0.15 * s, z), 0xeee6d5], [ball(0.2 * s, x, 0.32 * s, z, 0.55), 0xc0392b]] as Part[])), true),
  };
  // landmarks: each stands in one place only, to find one's way by
  list.lighthouse = solid(model(...[0, 1, 2, 3, 4].map(i => [tube(2.6 - i * 0.3, 2.9 - i * 0.3, 5, 0, 2.5 + i * 5, 0, 12), i % 2 ? 0xc0392b : 0xf0eee8] as Part),
    [tube(1.2, 1.2, 2, 0, 26, 0, 10), 0xffe27a], [new THREE.ConeGeometry(1.9, 2, 10).translate(0, 28, 0), 0x2b2e33]), 2.2, 25);
  list.castle = solid(model(...[[-9, -9, 14], [9, -9, 9], [-9, 9, 11], [9, 9, 16]].flatMap(([x, z, h]) =>
    [[tube(2.4, 2.8, h, x, h / 2, z, 9), 0x8f8a80], [new THREE.ConeGeometry(3, 3.5, 9).translate(x, h + 1.7, z), 0x8c2f2f]] as Part[]),
    [box(14, 5, 1.4, 0, 2.5, -9), 0x9d978c], [box(1.4, 4, 14, -9, 2, 0), 0x9d978c]), 0, 0);
  for (const [x, z] of [[-9, -9], [9, -9], [-9, 9], [9, 9]]) list.castle.hit.push([1.9, 5, 1.9, x, z]);
  list.castle.hit.push([7, 2.5, 0.7, 0, -9], [0.7, 2, 7, -9, 0]);
  const ring = Array.from({ length: 9 }, (_, i) => [Math.cos(i * 0.698) * 11, Math.sin(i * 0.698) * 11]);
  list.stones = solid(model(...ring.map(([x, z], i) => [box(1.8, 4 + (i % 3), 1.2, x, 2 + (i % 3) / 2, z), 0x7d7f82] as Part)), 0, 0);
  for (const [x, z] of ring) list.stones.hit.push([0.9, 2, 0.6, x, z]);
  // a tall mast with a flag and a crane: they show from far off which place is which
  list.mast = solid(model([tube(0.14, 0.24, 15, 0, 7.5, 0), 0xd9d6cc], [box(3.6, 1.9, 0.08, 1.9, 13.8, 0), 0xf2641e],
    [box(3.6, 0.45, 0.1, 1.9, 13.8, 0), 0xffd23f]), 0.22, 15);
  list.crane = solid(model([box(0.8, 17, 0.8, 0, 8.5, 0), 0xe8a21f], [box(12, 0.6, 0.6, 4.4, 17, 0), 0xe8a21f],
    [box(1.8, 1.4, 1.2, -1.2, 16.4, 0), 0x565b61], [box(0.08, 7, 0.08, 9.4, 13.4, 0), 0x2b2e33], [box(1.6, 0.9, 1.4, 9.4, 9.6, 0), 0x8d969b]), 0.42, 17);
  list.balloon = soft(model([ball(8, 0, 34, 0, 1.15), 0xe8562f], [tube(8.05, 8.05, 2, 0, 34, 0, 12), 0xffd23f],
    [box(2.4, 1.8, 2.4, 0, 21, 0), 0x7a5230], [box(0.08, 6, 0.08, 1, 25, 1), 0x2b2e33], [box(0.08, 6, 0.08, -1, 25, -1), 0x2b2e33]));
  for (const x of [-2, 2]) for (const z of [-2, 2]) list.waterTower.hit.push([0.18, 7, 0.18, x, z]);
  return list;
}

/** Standing vehicles can be shoved: how heavy and how big each sort is (half width, half height, half length). */
const HEAVY = {
  car: { mass: 1100, inertia: 2000, hw: 0.9, hh: 0.62, hl: 2.1 },
  truck: { mass: 5500, inertia: 24000, hw: 1.18, hh: 1.55, hl: 3.2 },
  tractor: { mass: 2800, inertia: 4500, hw: 1, hh: 1.3, hl: 1.6 },
};
const heft = (name: string) => name.startsWith('car') ? HEAVY.car : name.startsWith('truck') ? HEAVY.truck
  : name === 'tractor' ? HEAVY.tractor : null;

export interface Parked {
  name: string; heft: typeof HEAVY.car;
  at: THREE.Vector3; turn: THREE.Quaternion;    // middle of the vehicle
  body: RAPIER.RigidBody | null;                // only while it is moving
  on: boolean;                                  // near enough to be run into
}

/** A parked vehicle for crash.ts: it stands until something runs into it, then the physics engine carries it
 *  until it comes to rest. Its mass is what decides how far it goes, so it is never a wall. */
function parkedSolid(world: RAPIER.World, p: Parked): Solid {
  const { mass, hw, hh, hl } = p.heft;
  function loosen(vx: number, vz: number, spin: number) {
    const hit = Math.hypot(vx, vz);
    p.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.at.x, p.at.y + 0.02, p.at.z).setRotation(p.turn)
      // a small hop: it reads as knocked away, and it can never go far up
      .setLinvel(vx, Math.min(2, hit * 0.1), vz).setAngvel({ x: 0, y: spin, z: (Math.random() - 0.5) * Math.min(1.5, hit * 0.08) })
      .setLinearDamping(0.2).setAngularDamping(0.8).setCcdEnabled(true));
    world.createCollider(RAPIER.ColliderDesc.roundCuboid(hw - 0.15, hh - 0.15, hl - 0.15, 0.15)
      .setMass(mass).setFriction(0.3).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0)
      .setCollisionGroups(WRECK_GROUPS), p.body);
  }
  return {
    x: 0, y: 0, z: 0, fx: 0, fz: 1, vx: 0, vz: 0, w: 0, hw, hl, mass, inertia: p.heft.inertia,
    kind: 'traffic', loose: false,
    read() {
      if (!p.on) return false;
      this.loose = !!p.body;
      const at = p.body?.translation() ?? p.at, q = p.body?.rotation() ?? p.turn;
      const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), flat = Math.hypot(fx, fz) || 1;
      this.x = at.x; this.y = at.y - hh + 0.6; this.z = at.z; this.fx = fx / flat; this.fz = fz / flat;
      this.vx = this.vz = this.w = 0;
      if (p.body) {
        const v = p.body.linvel(), w = p.body.angvel();
        this.vx = v.x; this.vz = v.z; this.w = w.y;
        // it may lean and skid, but never cartwheel into the sky
        const lean = Math.hypot(w.x, w.z), most = q.x * q.x + q.z * q.z > 0.015 ? 0.3 : 1.2;
        if (v.y > 2.5 || lean > most || Math.abs(w.y) > 5) {
          const k = Math.min(1, most / (lean || 1));
          p.body.setLinvel({ x: v.x, y: Math.min(v.y, 2.5), z: v.z }, true);
          p.body.setAngvel({ x: w.x * k, y: Math.max(-5, Math.min(5, w.y)), z: w.z * k }, true);
        }
      }
      return true;
    },
    push(dvx, dvz, dw, dx, dz) {
      if (!p.body) {
        p.at.x += dx; p.at.z += dz;
        if (Math.hypot(dvx, dvz) > 0.01) loosen(dvx, dvz, dw);
        return;
      }
      const at = p.body.translation(), v = p.body.linvel(), w = p.body.angvel();
      p.body.setTranslation({ x: at.x + dx, y: at.y, z: at.z + dz }, true);
      p.body.setLinvel({ x: v.x + dvx, y: v.y, z: v.z + dvz }, true);
      if (dw) p.body.setAngvel({ x: w.x, y: Math.max(-4, Math.min(4, w.y + dw)), z: w.z }, true);
    },
  };
}

/** All standing vehicles drawn with one call; returns what to do each frame (true while one of them moves). */
function parkVehicles(scene: THREE.Scene, world: RAPIER.World, list: Parked[], shapes: Record<string, THREE.BufferGeometry>,
  material: THREE.Material, far: number) {
  const names = [...new Set(list.map(p => p.name))];
  const vertices = names.reduce((s, n) => s + shapes[n].attributes.position.count, 0);
  const mesh = new THREE.BatchedMesh(Math.max(1, list.length), Math.max(3, vertices), 0, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.sortObjects = false;
  mesh.frustumCulled = false;                       // each vehicle is checked on its own
  const ids = new Map(names.map(n => [n, mesh.addGeometry(shapes[n])]));
  const m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), lower = new THREE.Matrix4();
  const place = (p: Parked, id: number) =>
    mesh.setMatrixAt(id, m.compose(p.at, p.turn, one).multiply(lower.makeTranslation(0, -p.heft.hh, 0)));
  const parked = list.map(p => {
    const id = mesh.addInstance(ids.get(p.name)!);
    place(p, id);
    addSolid(world, parkedSolid(world, p));
    return { p, id };
  });
  scene.add(mesh);
  return (camera: THREE.Vector3) => {
    let moved = false;
    for (const { p, id } of parked) {
      const d = Math.max(Math.abs(p.at.x - camera.x), Math.abs(p.at.z - camera.z));
      p.on = d < 90;
      const body = p.body;
      if (body) {
        p.at.copy(body.translation() as THREE.Vector3);
        p.turn.copy(body.rotation() as THREE.Quaternion);
        place(p, id);
        moved = true;
        // at rest again, or left far behind: it stands where it is, at no cost
        if (body.isSleeping() || d > 150 || p.at.y < -60) { world.removeRigidBody(body); p.body = null; }
      }
      mesh.setVisibleAt(id, d < far);
    }
    return moved;
  };
}

export function addDecor(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain, plan: Layout, q: Quality) {
  const all = kinds(), rnd = random(4321);
  const pick = (...names: string[]) => names[Math.floor(rnd() * names.length)];
  const cells = new Map<string, { x: number; z: number; size: number; small: boolean; items: { shape: THREE.BufferGeometry; place: THREE.Matrix4 }[]; mesh?: THREE.Mesh }>();
  const water = terrain.map.water ?? -1e9;
  const covered = (x: number, z: number, gap: number) => plan.buildings.some(b => x > b.x0 - gap && x < b.x1 + gap && z > b.z0 - gap && z < b.z1 + gap);
  const used: [number, number][] = [];

  const vehicles: Parked[] = [];

  const put = (name: string, x: number, z: number, yaw: number, scale = 1, y = terrain.height(x, z)) => {
    const h = heft(name);
    if (h) {
      vehicles.push({ name, heft: h, at: new THREE.Vector3(x, y + h.hh, z),
        turn: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), body: null, on: false });
      return;
    }
    const kind = all[name], size = kind.small ? 128 : 256;
    const i = Math.floor(x / size), j = Math.floor(z / size), key = `${size}:${i}:${j}`;
    if (!cells.has(key)) cells.set(key, { x: (i + 0.5) * size, z: (j + 0.5) * size, size, small: !!kind.small, items: [] });
    cells.get(key)!.items.push({ shape: kind.geometry, place: new THREE.Matrix4().compose(
      new THREE.Vector3(x, y - 0.03, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(scale, scale, scale)) });
    const cos = Math.cos(yaw), sin = Math.sin(yaw), turn = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    for (const [w, h, l, dx, dz] of kind.hit) {
      const cx = x + (dx * cos + dz * sin) * scale, cz = z + (dz * cos - dx * sin) * scale;
      fixed(world, cx, cz, RAPIER.ColliderDesc.cuboid(w * scale, h * scale, l * scale).setTranslation(cx, y + h * scale, cz).setRotation(turn));
    }
  };
  /** A spot clear of roads, water, houses and other large things. */
  const free = (x: number, z: number, road = 10, gap = 1.5) =>
    Math.abs(x) < 2000 && Math.abs(z) < 2000 && terrain.distanceToRoad(x, z) > road && terrain.trackDistance(x, z) > road - 4
    && terrain.height(x, z) > water + 0.8 && !covered(x, z, gap) && !used.some(([a, b]) => Math.abs(a - x) < 5 && Math.abs(b - z) < 5);
  const big = (name: string, x: number, z: number, yaw: number, road = 10, gap = 2.5) => {
    if (atSite(x, z) || !free(x, z, road, gap)) return false;
    used.push([x, z]);
    put(name, x, z, yaw);
    return true;
  };
  const cars = ['carRed', 'carBlue', 'carWhite', 'carYellow', 'carGreen'];

  // the places (town.ts, SITES): [thing, metres to the side, metres along, turn]. The strip |side| < 6 stays
  // open in every one of them, for the ramp and for driving through.
  const places: Record<SiteKind, [string, number, number, number?][]> = {
    sawmill: [['waterTower', -15, 12], ['logs', -11, -13], ['logs', -16, -12], ['logs', -11, -5, 1.57], ['logs', 12, -12, 0.3], ['logs', 17, -9, 0.3],
      ['logs', 14, 4, 1.57], ['truckRed', 11, 13, 1.57], ['stump', -9, 3], ['stump', -12, 5], ['stump', 9, -3], ['stump', -19, 1]],
    camp: [['mast', -12, 0], ['tent', -11, -11, 0.8], ['tent', -17, -3, 1.57], ['tent', -12, 11, 2.4], ['tent', 11, -11, -0.8], ['tent', 16, 1, -1.57],
      ['tent', 11, 12, -2.4], ['logs', 9, 0], ['bench', -8, 6, 1.57], ['bench', -8, -6, 1.57], ['carGreen', 18, -11, 0.6], ['carWhite', -19, 10, -0.5]],
    fair: [['balloon', 14, 10], ['stallRed', -10, -12, 1.57], ['stallBlue', -10, -5, 1.57], ['stallGreen', -10, 2, 1.57], ['stallRed', -10, 9, 1.57],
      ['stallGreen', 10, -12, -1.57], ['stallBlue', 10, -5, -1.57], ['stallRed', 10, 2, -1.57], ['mast', -16, 16], ['bench', 9, 9, -1.57],
      ['carYellow', 17, -10, 0.2], ['carRed', 17, -4, 0.2], ['carBlue', -18, -6, -0.2]],
    hayfarm: [['silo', -14, 11], ['silo', -14, 4], ['hayStack', -12, -9], ['hayStack', -18, -15], ['hayRoll', 10, -12], ['hayRoll', 12, -12], ['hayRoll', 14, -12],
      ['hayRoll', 11, -5, 1.57], ['hayRoll', 16, 2, 0.6], ['hayRoll', 10, 9], ['tractor', 14, 14, -0.7], ['sheep', -9, -18, 1], ['sheep', -12, -19, 2], ['cow', 18, -18, -1]],
    scrapyard: [['crane', -15, 8], ['carRed', -11, -12, 1.2], ['carBlue', -11, -7, 1.9], ['carWhite', -12, -2, 1.5], ['carYellow', -17, -11, 0.4],
      ['carGreen', 11, -12, -1.4], ['carRed', 11, -6, -1.8], ['carWhite', 12, 0, -1.3], ['truckBlue', 16, 10, 0.3], ['carBlue', 9, 8, 2.6],
      ['logs', -10, 17, 1.57], ['truckRed', -18, -2]],
  };
  for (const s of SITES) {
    const cos = Math.cos(s.yaw), sin = Math.sin(s.yaw);
    for (const [name, u, v, turn = 0] of places[s.kind]) {
      const x = s.x + u * cos + v * sin, z = s.z + v * cos - u * sin;
      used.push([x, z]);
      put(name, x, z, s.yaw + turn);
    }
  }

  // town: parked cars at the kerb, benches, bus stops and market stalls on the pavements
  for (const [x0, z0, x1, z1] of STREETS) {
    const flat = z0 === z1, from = flat ? x0 : z0, to = flat ? x1 : z1;
    for (let a = from + 16; a < to - 14; a += 11) {
      const side = rnd() < 0.5 ? 1 : -1, crossing = ((a - from) % 90);
      if (crossing < 14 || crossing > 76) continue;
      const spot = (off: number) => (flat ? [a, z0 + side * off] : [x0 + side * off, a]) as [number, number];
      const roll = rnd();
      const [name, off] = roll < 0.3 ? [pick(...cars), 4.9] : roll < 0.32 ? [pick('truckRed', 'truckBlue'), 4.7]
        : roll < 0.37 ? ['bench', 9.3] : roll < 0.385 ? ['busStop', 8.8] : roll < 0.4 ? [pick('stallRed', 'stallBlue', 'stallGreen'), 9] : [null, 0];
      if (!name) continue;
      const [x, z] = spot(off);
      if (terrain.mainDistance(x, z) < 9 || Math.hypot(x + 85, z) < 90 || covered(x, z, 0.5)) continue;
      const facing = name === 'bench' || name === 'busStop' || name.startsWith('stall');
      put(name, x, z, facing ? (flat ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2) : (flat ? Math.PI / 2 : 0) + (side > 0 ? Math.PI : 0), 1, terrain.height(x, z) + 0.05);
    }
  }

  // countryside: what stands beside a house
  for (const b of plan.buildings) {
    const x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2;
    if (inTown(x, z) || !b.house || b.style === 'metal') continue;
    const roll = rnd();
    if (roll < 0.35) big(pick(...cars, 'tractor'), x + (rnd() < 0.5 ? -9 : 9), z + 7, rnd() * 7);
    else if (roll < 0.45) big(pick('hayStack', 'logs'), x - 9, z - 8, rnd() * 7);
    else if (roll < 0.5) big(pick('stallRed', 'stallGreen', 'bench'), x + 2, z + 9, 0);
    else if (roll < 0.53) big('silo', x + 13, z - 10, 0);
    for (let k = 0; k < 4; k++) {
      const fx = x + (rnd() - 0.5) * 22, fz = z + (rnd() - 0.5) * 22;
      if (free(fx, fz, 8, 0.8)) put(pick('flowersRed', 'flowersYellow', 'flowersWhite'), fx, fz, rnd() * 7);
    }
  }

  // along the roads: poles, billboards, filling stations
  const roads = [terrain.road.map(p => [p.x, p.z] as [number, number]), ...LANES.filter(l => l.paved).map(l => lanePath(l.points))];
  let stations = 0;
  for (const path of roads)
    for (let i = 8; i < path.length - 8; i += 14) {
      const [x, z] = path[i], [nx, nz] = path[i + 2];
      if (inTown(x, z)) continue;
      const len = Math.hypot(nx - x, nz - z) || 1, sx = (nz - z) / len, sz = -(nx - x) / len, yaw = Math.atan2(nx - x, nz - z);
      const at = (off: number) => [x + sx * off, z + sz * off] as [number, number];
      big('pole', ...at(12), yaw, 9.5, 1);
      if (i % 280 < 14) big(pick('billboardPink', 'billboardBlue', 'billboardGreen'), ...at(-15), yaw, 11, 6);
      if (stations < 5 && i % 420 < 14 && i > 100) {
        const [px, pz] = at(-22);
        if (big('pumps', px, pz, yaw, 16, 9)) { stations++; put(pick(...cars), px + sx * 1.5, pz + sz * 1.5, yaw); }
      }
    }

  // farm fields: rolls of hay, a tractor, herds on the meadows, camps in the wild
  for (let k = 0; k < 2600; k++) {
    const x = (rnd() - 0.5) * (terrain.size - 200), z = (rnd() - 0.5) * (terrain.size - 200);
    if (inTown(x, z)) continue;
    const field = terrain.field(x, z), roll = rnd();
    if (field) {
      if (roll < 0.5) big(roll < 0.03 ? 'tractor' : 'hayRoll', x, z, rnd() * 7, 12);
    } else if (roll < 0.07) {
      const coat = pick('cow', 'cowBrown', 'sheep'), turn = rnd() * 7;
      for (let n = 0; n < 6; n++) big(coat, x + (rnd() - 0.5) * 30, z + (rnd() - 0.5) * 30, turn + rnd() * 2, 14);
    } else if (roll < 0.085) { big('tent', x, z, rnd() * 7, 14); big('tent', x + 6, z + 3, rnd() * 7, 14); big('logs', x - 6, z + 2, rnd() * 7, 14); }
    else if (roll < 0.11) big('logs', x, z, rnd() * 7, 12);
  }
  for (const [x, z] of [[-620, 620], [900, 1700], [1650, -1300]]) big('waterTower', x, z, 0, 14);

  /** the nearest free spot to where a landmark is wanted */
  const landmark = (name: string, x: number, z: number) => {
    for (let r = 0; r < 260; r += 12)
      for (let a = 0; a < 6.28; a += 0.5)
        if (big(name, x + Math.cos(a) * r, z + Math.sin(a) * r, 0, 24, 16)) return;
  };
  landmark('lighthouse', -640, -2150);
  landmark('castle', 2000, 1330);
  landmark('stones', -2050, -450);
  landmark('balloon', 620, -300);
  landmark('balloon', -750, 700);
  // big one-colour meadows: places one remembers
  for (const [cx, cz, name] of [[-650, 850, 'flowersViolet'], [1400, 150, 'flowersYellow'], [-350, -1750, 'flowersRed']] as const)
    for (let k = 0; k < 260; k++) {
      const x = cx + (rnd() - 0.5) * 130, z = cz + (rnd() - 0.5) * 130;
      if (free(x, z, 9, 1)) put(name, x, z, rnd() * 7, 1.1 + rnd() * 0.5);
    }

  // the ground itself: meadows of flowers, grass, ferns, reeds by the water
  for (let k = 0; k < (q.simpleMaterials ? 5000 : 11000); k++) {
    let x = (rnd() - 0.5) * (terrain.size - 200), z = (rnd() - 0.5) * (terrain.size - 200);
    if (k % 2) {      // half of them near the roads, where they are seen
      const path = roads[Math.floor(rnd() * roads.length)], p = path[Math.floor(rnd() * path.length)];
      x = p[0] + (rnd() - 0.5) * 70; z = p[1] + (rnd() - 0.5) * 70;
    }
    if (inTown(x, z) || terrain.field(x, z) || terrain.distanceToRoad(x, z) < 8.5 || terrain.trackDistance(x, z) < 5 || covered(x, z, 1)) continue;
    const h = terrain.height(x, z);
    if (h < water + 0.1) continue;
    const kind = h < water + 1.8 ? 'reeds' : Math.floor(x / 90) * 7 + Math.floor(z / 90) * 3;
    const list = ['flowersRed', 'flowersYellow', 'flowersViolet', 'flowersWhite', 'tallGrass', 'fern', 'tallGrass', 'mushrooms', 'stump', 'fern'];
    put(typeof kind === 'string' ? kind : list[((kind % list.length) + list.length) % list.length], x, z, rnd() * 7, 0.8 + rnd() * 0.6);
  }

  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const near = q.simpleMaterials ? 90 : 220, far = q.viewDistance * 0.6;
  const drive = parkVehicles(scene, world, vehicles, Object.fromEntries(Object.entries(all).map(([n, k]) => [n, k.geometry])), material, far);
  // A cell is put together only when the camera comes near and thrown away behind it: built all at once,
  // the grass and flowers of the whole map took some 150 MB, far too much for a small phone.
  let first = true;
  type Cell = typeof cells extends Map<string, infer C> ? C : never;
  const finish = (c: Cell, parts: THREE.BufferGeometry[]) => {
    const geometry = mergeGeometries(parts);
    parts.forEach(p => p.dispose());
    geometry.computeBoundingSphere();
    const mesh = c.mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = !c.small && !q.simpleMaterials;
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
    scene.add(mesh);
  };
  const piece = (i: Cell['items'][number]) => i.shape.clone().applyMatrix4(i.place);
  const build = (c: Cell) => finish(c, c.items.map(piece));
  // while driving a cell is put together a couple of milliseconds a frame: done in one go it was a stutter
  let job: { c: Cell; parts: THREE.BufferGeometry[] } | null = null;
  const work = () => {
    if (!job) return;
    const from = performance.now();
    while (job.parts.length < job.c.items.length && performance.now() - from < 2) job.parts.push(piece(job.c.items[job.parts.length]));
    if (job.parts.length === job.c.items.length) { finish(job.c, job.parts); job = null; }
  };
  // the large things are few and light: built now, so they are drawn together with the rest of the scenery
  for (const c of cells.values()) if (!c.small) build(c);
  /** true while something knocked is moving: its shadow needs redrawing */
  return (camera: THREE.Vector3) => {
    for (const c of cells.values()) {
      const d = Math.hypot(Math.max(0, Math.abs(camera.x - c.x) - c.size / 2), Math.max(0, Math.abs(camera.z - c.z) - c.size / 2));
      const range = c.small ? near : far;
      // made a little before it is seen, one a frame so nothing stutters; all at once only at the very start
      if (!c.mesh && d < range + 60 && c !== job?.c) { if (first) build(c); else if (!job) job = { c, parts: [] }; }
      else if (c.small && c.mesh && d > range + 120) { scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = undefined; }
      if (c.mesh) c.mesh.visible = d < range;
    }
    first = false;
    work();
    return drive(camera);
  };
}
