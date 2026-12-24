// The computer driver takes every race alone, in a car of the race's class: does it get there, and how fast?
//   node scripts/ai-test.ts [skill] [race id,race id…]
import { Vector3 } from 'three';
import { existsSync } from 'node:fs';
import { loadSliders } from '../src/tuning.ts';
import { Terrain } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createPhysics } from '../src/physics.ts';
import { CARS } from '../src/cars.ts';
import { buildCar } from './bodies.ts';
import { createRaces, startRun, stepRun } from '../src/races.ts';
import { createDriver, createNerves, planSpeeds } from '../src/ai.ts';
loadSliders();
const terrain = new Terrain(MAPS.town), DT = 1 / 240;
const world = await createPhysics(terrain); world.timestep = DT;
const only = process.argv[3]?.split(',');
const skill = Number(process.argv[2] ?? 0.85);
let seed = 1;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;   // the same mistakes every run
let failed = 0;
for (const [i, race] of createRaces(terrain).entries()) {
  if (only && !only.includes(race.id)) continue;
  const g = race.gates[0], pool = CARS.filter(c => c.class === race.class && !c.solo && existsSync(new URL(`../public/assets/cars/${c.id}.glb`, import.meta.url))), spec = pool[i % pool.length];
  const car = buildCar(world, terrain, spec, new Vector3(g.x, terrain.roadHeight(g.x, g.z) + 0.7, g.z), g.yaw);
  const driver = createDriver(race.path, planSpeeds(race.path, terrain, car.tune.gripFront, skill));
  const run = startRun(race); run.countdown = 0;
  const nerves = createNerves('kind', random);
  let resets = 0, t = 0, done = false, controls = { throttle: 0, brake: 0, steer: 0, handbrake: false }, n = 0;
  for (; t < race.gold * 2.5 + 30 && !done; t += DT) {
    if (n++ % 8 === 0) controls = driver.drive(car, [], DT * 8, race.gates[run.next].at / 4, nerves(0, 0, DT * 8));
    const p = car.body.translation();
    const up = 1 - 2 * (car.body.rotation().x ** 2 + car.body.rotation().z ** 2);
    if (driver.lost || up < 0.3) {
      const k = Math.min(race.path.length - 2, driver.index), [x, z] = race.path[k], [nx, nz] = race.path[k + 1];
      if (only && resets < 6) console.log('   reset at', Math.round(p.x), Math.round(p.z), 'route', Math.round(x), Math.round(z), 'gate', Math.round(race.gates[run.next].x), Math.round(race.gates[run.next].z), 'kmh', Math.round(car.speed * 3.6), 'up', up.toFixed(2));
      car.reset(new Vector3(x, terrain.roadHeight(x, z) + 0.7, z), Math.atan2(nx - x, nz - z)); resets++; driver.lost = false;
    }
    car.step(DT, controls); world.step();
    done = stepRun(run, p.x, p.z, DT) === 'finish';
  }
  if (!done) failed++;
  console.log(race.id.padEnd(14), race.class, spec.id.padEnd(20), done ? `${run.time.toFixed(0)} s` : `NOT FINISHED gate ${run.next}/${race.gates.length - 1} at ${Math.round(car.body.translation().x)},${Math.round(car.body.translation().z)}`, `gold ${race.gold}`, resets ? `resets ${resets}` : '');
  car.remove();
}
console.log(failed ? `${failed} races not finished` : 'every race finished');
