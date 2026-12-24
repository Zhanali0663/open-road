// Hundreds of crashes on the flat pad: is anybody thrown into the sky, stopped dead or left stuck?
//   node scripts/crash-test.ts              the current code
//   node scripts/crash-test.ts <src dir>    an older copy of src/, with its kinematic traffic emulated
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import { Object3D, Quaternion, Vector3 } from 'three';

const src = resolve(process.argv[2] ?? new URL('../src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const load = (file: string) => import(pathToFileURL(resolve(src, file)).href);
const fresh = existsSync(resolve(src, 'crash.ts'));
(globalThis as any).location = { hostname: 'test', search: '', protocol: 'http:' };   // server.ts asks for it
const { loadSliders } = await load('tuning.ts');
loadSliders();
const { Terrain, PAD } = await load('terrain.ts');
const { createPhysics } = await load('physics.ts');
const { Vehicle } = await load('vehicle.ts');
const crash = fresh ? await load('crash.ts') : null;
const traffic = fresh ? await load('traffic.ts') : null;
const net = fresh ? await load('net.ts') : null;

const DT = 1 / 240;
const terrain = new Terrain();
const world = await createPhysics(terrain); world.timestep = DT;
const wheels = [new Vector3(.9, 0, 1.4), new Vector3(-.9, 0, 1.4), new Vector3(.9, 0, -1.3), new Vector3(-.9, 0, -1.3)];
const home = new Vector3(PAD.x, terrain.padHeight + 0.45, PAD.z);
const up = new Vector3(0, 1, 0);

interface Other {
  step(t: number): void; position(): Vector3; speed(): Vector3; spin(): number; remove(): void;
}
/** `yaw` is where the other car points, `v` its speed along that. */
function other(type: 'traffic' | 'rival' | 'ghost', at: Vector3, yaw: number, v: number, player: any): Other {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), q = new Quaternion().setFromAxisAngle(up, yaw);
  if (type === 'rival') {
    const car = new Vehicle(world, terrain, wheels, at, yaw);
    car.solid && (car.solid.kind = 'rival');
    car.body.setLinvel({ x: fx * v, y: 0, z: fz * v }, true); car.roll(v);
    return {
      step: () => car.step(DT, { throttle: v ? 0.4 : 0, brake: 0, steer: 0, handbrake: !v }),
      position: () => new Vector3().copy(car.body.translation()), speed: () => new Vector3().copy(car.body.linvel()),
      spin: () => new Vector3().copy(car.body.angvel()).length(), remove: () => car.remove(),
    };
  }
  if (type === 'traffic') {
    const mesh = new Object3D(); mesh.position.copy(at); mesh.quaternion.copy(q);
    const n: any = { mesh, x: at.x, z: at.z, yaw, speed: v, s: 0, way: 1, body: null, wreck: 0, on: true };
    const solid = fresh ? traffic.npcSolid(world, n) : null;
    if (solid) crash.addSolid(world, solid);
    const move = () => { n.x += fx * n.speed * DT; n.z += fz * n.speed * DT; mesh.position.set(n.x, at.y, n.z); };
    return {
      step() {
        if (n.wreck) return;
        move();
        if (fresh) return;
        // the old traffic.step: a kinematic body, knocked loose when the player is about to hit it
        const p = player.body.translation(), pv = player.body.linvel();
        if (!n.body) {
          n.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(mesh.position.x, mesh.position.y, mesh.position.z).setRotation(q));
          world.createCollider(RAPIER.ColliderDesc.cuboid(0.85, 0.42, 1.95).setTranslation(0, 0.2, 0).setMass(1300).setFriction(0.5), n.body);
        }
        const dx = p.x - n.x, dz = p.z - n.z, ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
        const closing = -((pv.x - fx * n.speed) * dx + (pv.z - fz * n.speed) * dz) / (Math.hypot(dx, dz) || 1);
        if (closing > 1.5 && Math.abs(ahead) < 4.6 + closing * 0.05 && Math.abs(side) < 2.3 + closing * 0.03) {
          n.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          n.body.setLinvel({ x: fx * n.speed, y: 0, z: fz * n.speed }, true);
          n.wreck = 0.001;
        } else n.body.setNextKinematicTranslation(mesh.position);
      },
      position: () => new Vector3().copy(n.wreck ? n.body.translation() : mesh.position),
      speed: () => n.wreck ? new Vector3().copy(n.body.linvel()) : new Vector3(fx * n.speed, 0, fz * n.speed),
      spin: () => n.wreck ? new Vector3().copy(n.body.angvel()).length() : 0,
      remove() { if (n.body) world.removeRigidBody(n.body); n.on = false; if (solid) crash.removeSolid(world, solid); },
    };
  }
  // another player: its messages say it drives straight on; here it is moved as net.ts does it
  const root = new Object3D(); root.position.copy(at); root.quaternion.copy(q);
  const o = { model: { root, halfWidth: 0.97, halfLength: 2.2 }, state: { v: [fx * v, 0, fz * v] }, bump: { x: 0, z: 0, vx: 0, vz: 0 } };
  const solid = fresh ? net.ghostSolid(o) : null;
  if (solid) crash.addSolid(world, solid);
  let body: any = null;
  return {
    step(t) {
      const b = o.bump;
      if (fresh) net.settle(b, DT);
      root.position.set(at.x + fx * v * t + b.x, at.y, at.z + fz * v * t + b.z);
      if (fresh) return;
      if (!body) {
        body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(root.position.x, root.position.y, root.position.z).setRotation(q));
        world.createCollider(RAPIER.ColliderDesc.cuboid(0.85, 0.42, 1.95).setTranslation(0, 0.2, 0).setFriction(0.5), body);
      }
      body.setNextKinematicTranslation(root.position);
    },
    position: () => root.position.clone(),
    speed: () => new Vector3(fx * v + o.bump.vx, 0, fz * v + o.bump.vz),
    spin: () => 0,
    remove() { if (body) world.removeRigidBody(body); if (solid) crash.removeSolid(world, solid); },
  };
}

interface Result { rise: number; vy: number; spin: number; kept: number; low: number; stuck: boolean; moved: number; touched: boolean; }
function scenario(type: 'traffic' | 'rival' | 'ghost', kmh: number, otherKmh: number, angle: number, offset: number): Result {
  const car = new Vehicle(world, terrain, wheels, home, 0);
  for (let i = 0; i < 120; i++) { car.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: true }); world.step(); }
  const v = kmh / 3.6, u = otherKmh / 3.6, yaw = angle * Math.PI / 180;
  const start = new Vector3().copy(car.body.translation() as Vector3);
  car.body.setLinvel({ x: 0, y: 0, z: v }, true); car.roll(v);
  // where they are meant to meet, a quarter of a second from now
  const soon = 0.25, meet = new Vector3(start.x + offset, start.y, start.z + v * soon + 4);
  const at = meet.clone().add(new Vector3(-Math.sin(yaw) * u * soon, 0, -Math.cos(yaw) * u * soon));
  if (Math.hypot(at.x - start.x, at.z - start.z) < 4.6) at.z = start.z + 4.8;
  const it = other(type, at, yaw, u, car);
  const r: Result = { rise: 0, vy: 0, spin: 0, kept: 1, low: v, stuck: false, moved: 0, touched: false };
  let hitAt = -1, last = v, before = new Vector3(0, 0, v);
  for (let k = 0; k < 480; k++) {
    const t = (k + 1) * DT;
    car.step(DT, { throttle: v ? 0.3 : 0, brake: 0, steer: 0, handbrake: false });
    it.step(t);
    world.step();
    if (fresh) crash.collide(world);
    const p = car.body.translation(), lv = new Vector3().copy(car.body.linvel() as Vector3), q = it.position();
    if (hitAt < 0 && lv.distanceTo(before) > 0.3) hitAt = t;
    before = lv;
    const speed = Math.hypot(lv.x, lv.z);
    if (process.env.DEBUG && (p.y - start.y > 0.8 || q.y - at.y > 0.8) && r.rise <= 0.8)
      console.log('rise', type, kmh, otherKmh, angle, offset, 't', t.toFixed(2), 'me', (p.y - start.y).toFixed(2), 'it', (q.y - at.y).toFixed(2), 'at', (q.x - PAD.x).toFixed(0), (q.z - PAD.z).toFixed(0), 'ground', (terrain.height(q.x, q.z) - terrain.padHeight).toFixed(2), 'R', PAD.r);
    r.rise = Math.max(r.rise, p.y - start.y, q.y - at.y);
    r.vy = Math.max(r.vy, lv.y, it.speed().y);
    r.spin = Math.max(r.spin, new Vector3().copy(car.body.angvel() as Vector3).length(), it.spin());
    if (hitAt >= 0) {
      if (t - hitAt < 1) r.low = Math.min(r.low, speed);
      if (t - hitAt < 0.5) r.kept = v ? speed / v : 0;
    }
    last = speed;
  }
  const p = car.body.translation(), q = it.position(), pv = new Vector3().copy(car.body.linvel() as Vector3);
  r.moved = q.distanceTo(at.clone().add(new Vector3(Math.sin(yaw) * u * 2, 0, Math.cos(yaw) * u * 2)));
  // still pressed together and going nowhere
  r.stuck = hitAt >= 0 && Math.hypot(p.x - q.x, p.z - q.z) < 3.2 && pv.distanceTo(it.speed()) < 0.5 && last < v * 0.3 && Math.abs(angle) === 180;
  r.touched = hitAt >= 0;
  it.remove();
  car.remove();
  return r;
}

let failed = 0;
for (const type of ['traffic', 'rival', 'ghost'] as const) {
  const all: (Result & { name: string; kmh: number; angle: number })[] = [];
  for (const kmh of [0, 20, 60, 100, 160, 220])
    for (const [angle, speeds] of [[0, [0, 40, 80]], [15, [40, 80]], [180, [30, 60]], [135, [40]], [90, [0, 40]], [45, [40]]] as [number, number[]][])
      for (const u of speeds) for (const offset of [0, 0.9, 1.6]) {
        if (angle < 45 && u >= kmh) continue;           // they would never meet
        if (!kmh && !u) continue;
        const r = scenario(type, kmh, u, angle, offset);
        if (r.touched) all.push({ ...r, kmh, angle, name: `${kmh}/${u} km/h ${angle}° off ${offset}` });
      }
  const max = (f: (r: Result) => number) => Math.max(...all.map(f));
  const launched = all.filter(r => r.rise > 0.8 || r.vy > 4);
  // not head-on: there a near stop is what a crash does
  const moving = all.filter(r => r.kmh >= 60 && r.angle < 90);
  const dead = moving.filter(r => r.low < r.kmh / 3.6 * 0.25);
  const front = all.filter(r => r.kmh >= 60 && r.angle >= 90);
  const mean = (list: Result[]) => list.reduce((s, r) => s + r.kept, 0) / (list.length || 1);
  const stuck = all.filter(r => r.stuck);
  console.log(`--- ${type}: ${all.length} crashes`);
  console.log(`  launched (rise > 0.8 m or up > 4 m/s): ${launched.length}   highest rise ${max(r => r.rise).toFixed(2)} m, fastest upwards ${max(r => r.vy).toFixed(1)} m/s, fastest spin ${max(r => r.spin).toFixed(1)} rad/s`);
  console.log(`  dead stops (same-way hits from 60 km/h keeping < 25%): ${dead.length} of ${moving.length}   speed kept: same way ${(mean(moving) * 100).toFixed(0)}%, head-on and crossing ${(mean(front) * 100).toFixed(0)}%`);
  console.log(`  stuck together after 2 s: ${stuck.length}   the other car was knocked ${(all.reduce((s, r) => s + r.moved, 0) / all.length).toFixed(1)} m on average`);
  for (const r of [...launched, ...dead].slice(0, 3)) console.log(`    e.g. ${r.name}: rise ${r.rise.toFixed(2)} vy ${r.vy.toFixed(1)} spin ${r.spin.toFixed(1)} lowest ${(r.low * 3.6).toFixed(0)} km/h`);
  if (launched.length || dead.length || stuck.length || max(r => r.spin) > 7.1) failed++;
}
console.log(failed ? 'FAILED' : 'all crashes behave');
process.exitCode = failed ? 1 : 0;

// put back on top of another car (R in a race): it must stay a ghost until clear, then be solid, with nobody thrown
if (fresh) {
  const under = new Vehicle(world, terrain, wheels, home, 0), me = new Vehicle(world, terrain, wheels, home.clone().setX(home.x + 0.5), 0);
  under.solid.kind = 'rival';
  me.ghost = 3;
  const still = { throttle: 0, brake: 0, steer: 0, handbrake: true };
  const run = (s: number, mine = still) => { for (let i = 0; i < s / DT; i++) { under.step(DT, still); me.step(DT, mine); world.step(); crash.collide(world); } };
  const apart = () => Math.hypot(me.body.translation().x - under.body.translation().x, me.body.translation().z - under.body.translation().z);
  run(6);
  const stayed = me.ghost > 0 && apart() < 0.7 && me.body.translation().y > terrain.padHeight;
  run(3, { throttle: 0.6, brake: 0, steer: 0, handbrake: false });
  const solid = me.ghost === 0 && apart() > 4;
  console.log(`--- ghost after reset: ${stayed ? 'ok' : 'FAIL'} stays a ghost and on the ground while inside another car; ${solid ? 'ok' : 'FAIL'} solid once clear (${apart().toFixed(1)} m)`);
  if (!stayed || !solid) process.exitCode = 1;
}
