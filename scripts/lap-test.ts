import { loadSliders, setDrive } from '../src/tuning.ts';
loadSliders(); // test the car as the game ships it
// Autopilot drives a full lap and reports anything suspicious: npm run test:lap
import { Vector3, Quaternion } from 'three';
import { Terrain } from '../src/terrain.ts';
import { createPhysics } from '../src/physics.ts';
import { Vehicle } from '../src/vehicle.ts';

import { MAPS } from '../src/maps.ts';
for (const map of Object.values(MAPS).filter(m => !process.argv[2] || m.id === process.argv[2])) {
console.log('==', map.id);
const terrain = new Terrain(map);
const world = await createPhysics(terrain);
const wheels = [new Vector3(0.975, 0, 1.485), new Vector3(-0.975, 0, 1.485),
                new Vector3(0.98, 0, -1.315), new Vector3(-0.98, 0, -1.315)];
const DT = 1 / 240;
world.timestep = DT;
const road = terrain.road, n = road.length;
let slope = 0;
road.forEach((p, i) => { slope = Math.max(slope, Math.abs(road[(i + 5) % n].y - p.y) / 10); });
console.log('lap length m', n * 2, 'max road slope %', (slope * 100).toFixed(0));

for (const target of [25, 45]) {
  const car = new Vehicle(world, terrain, wheels, new Vector3(0, road[0].y + 0.7, -250), 0);
  let index = terrain.nearestRoadIndex(0, -250), done = 0, air = 0, worst = 0, minUp = 1, under = 0, off = 0, top = 0, t = 0;
  for (; t < 600 && done < n; t += DT) {
    const p = car.body.translation();
    for (let k = 0; k < 20; k++) {
      const a = road[index], b = road[(index + 1) % n];
      if ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z) <= 0) break;
      index = (index + 1) % n; done++;
    }
    const q = new Quaternion().copy(car.body.rotation() as Quaternion);
    const aim = road[(index + 6 + Math.round(car.speed / 4)) % n];
    const local = new Vector3(aim.x - p.x, 0, aim.z - p.z).applyQuaternion(q.clone().invert());
    const angle = Math.atan2(local.x, local.z);
    // brake early enough for every bend in the next 240 m (about 0.85 g in corners, 0.7 g on the brakes)
    let want = target;
    for (let j = 4; j < 120; j += 4) {
      const u = road[(index + j) % n].clone().sub(road[(index + j - 4) % n]).setY(0).normalize();
      const v = road[(index + j + 4) % n].clone().sub(road[(index + j) % n]).setY(0).normalize();
      const radius = 8 / Math.max(0.001, u.angleTo(v));
      want = Math.min(want, Math.sqrt(0.85 * 9.81 * radius + 2 * 6.9 * j * 2));
    }
    // running wide: lift off, like any driver would
    if (Math.abs(angle) > 0.2) want = Math.min(want, Math.max(12, 45 - Math.abs(angle) * 60));
    want = Math.max(12, want);
    const fwd = new Vector3(0, 0, 1).applyQuaternion(q);
    car.step(DT, { throttle: car.speed < want ? 1 : 0, brake: car.speed > want + 1 ? 1 : 0,
                   steer: Math.max(-1, Math.min(1, angle * 3)), handbrake: false });
    world.step();
    const h = p.y - terrain.height(p.x, p.z);
    if (h < 0.1) under++;
    worst = Math.max(worst, h);
    if (car.wheels.every(w => !w.grounded)) air += DT;
    minUp = Math.min(minUp, new Vector3(0, 1, 0).applyQuaternion(q).y);
    off = Math.max(off, terrain.distanceToRoad(p.x, p.z));
    top = Math.max(top, car.speed * 3.6);
  }
  console.log({ target: target * 3.6, finished: done >= n, seconds: +t.toFixed(0), topKmh: +top.toFixed(0),
    airSeconds: +air.toFixed(1), stepsBelowGround: under, maxHeight: +worst.toFixed(2),
    maxFromCentre: +off.toFixed(1), minUpright: +minUp.toFixed(2) });
  world.removeRigidBody(car.body);
}
}
