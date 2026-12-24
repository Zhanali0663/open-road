// Is every car of a class drivable, and are they about equally fast? Straight line, brakes, corner, the
// steepest climb of the class's races from a standstill, and one race of the class alone against the clock.
//   node scripts/balance.ts [C|B|A|S] [race id]
import { Quaternion, Vector3 } from 'three';
import { loadSliders } from '../src/tuning.ts';
import { Terrain, PAD } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createPhysics } from '../src/physics.ts';
import { CARS, CLASSES } from '../src/cars.ts';
import { createRaces, startRun, stepRun, type Race } from '../src/races.ts';
import { createDriver, planSpeeds } from '../src/ai.ts';
import { buildCar } from './bodies.ts';
import type { Vehicle, Controls } from '../src/vehicle.ts';

loadSliders();
const terrain = new Terrain(MAPS.town), DT = 1 / 240, none: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const world = await createPhysics(terrain); world.timestep = DT;
const flat = await createPhysics(new Terrain(MAPS.forest), null); flat.timestep = DT;
const pad = new Terrain(MAPS.forest), LAP: Record<string, string> = { C: 'c-meadow', B: 'b-west', A: 'a-southwest', S: 's-track' };
const races = createRaces(terrain);
const upright = (car: Vehicle) => { const q = car.body.rotation(); return 1 - 2 * (q.x * q.x + q.z * q.z); };
const run = (w: typeof world, car: Vehicle, s: number, c: Partial<Controls>, each?: (t: number) => boolean | void) => {
  for (let i = 0; i < s / DT; i++) { car.step(DT, { ...none, ...c }); w.step(); if (each?.((i + 1) * DT)) return (i + 1) * DT; }
  return s;
};
/** The steepest 40 m uphill of a list of races: where it starts and the slope. */
function steepest(list: Race[]) {
  let best = { grade: 0, race: list[0], k: 0 };
  for (const race of list) for (let k = 4; k + 10 < race.path.length; k++) {
    const grade = (terrain.roadHeight(...race.path[k + 10]) - terrain.roadHeight(...race.path[k])) / 40;
    if (grade > best.grade) best = { grade, race, k };
  }
  return best;
}
let failed = 0;
for (const cls of CLASSES.filter(c => !process.argv[2] || c === process.argv[2])) {
  const own = races.filter(r => r.class === cls), hill = steepest(own), lap = races.find(r => r.id === (process.argv[3] ?? LAP[cls]))!;
  console.log(`== ${cls}: steepest climb ${(hill.grade * 100).toFixed(0)}% in ${hill.race.id}, lap ${lap.id} ${lap.length} m`);
  const laps: number[] = [];
  for (const spec of CARS.filter(c => c.class === cls)) {
    const issues: string[] = [];
    let car = buildCar(flat, pad, spec), low = 1;
    const at = (kmh: number, x = PAD.x, z = PAD.z - 70) => {
      car.reset(new Vector3(x, pad.padHeight + 0.6, z), 0); run(flat, car, 0.6, {});
      car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true); car.roll(kmh / 3.6);
    };
    // the pad is short: the car is carried back and drives on, the ground is the same everywhere
    const back = () => { const p = car.body.translation(); if (Math.hypot(p.x - PAD.x, p.z - PAD.z) > PAD.r - 15) car.body.setTranslation({ x: PAD.x, y: p.y, z: PAD.z - 60 }, true); };
    at(0); car.tune.launchTwitch = 0;
    let to60 = 99, to100 = 99;
    run(flat, car, 30, { throttle: 1 }, t => { back(); low = Math.min(low, upright(car)); if (to60 === 99 && car.speed > 16.67) to60 = t; if (to100 === 99 && car.speed > 27.8) to100 = t; });
    const top = car.speed * 3.6;
    at(100);
    const from = car.body.translation().z, x0 = car.body.translation().x;
    run(flat, car, 8, { brake: 1 }, () => { low = Math.min(low, upright(car)); return car.speed < 0.3; });
    const stop = car.body.translation().z - from, aside = Math.abs(car.body.translation().x - x0);
    at(70, PAD.x - 20);
    let g = 0, n = 0, slide = 0;
    run(flat, car, 2.2, { steer: 0.7, throttle: 0.35 }, t => { low = Math.min(low, upright(car)); slide = Math.max(slide, Math.abs(car.slide) * 57.3); if (t > 1.2) { g += Math.abs(car.body.angvel().y * car.speed) / 9.81; n++; } });
    g /= n;
    // swerving left and right at speed, as round an obstacle
    at(Math.min(100, top * 0.9));
    for (let t = 0; t < 4; t += DT) { back(); car.step(DT, { ...none, throttle: 0.5, steer: Math.sin(t * 4) > 0 ? 1 : -1 }); flat.step(); low = Math.min(low, upright(car)); }
    car.remove();

    car = buildCar(world, terrain, spec);
    const [hx, hz] = hill.race.path[hill.k], [mx, mz] = hill.race.path[hill.k + 1];
    car.reset(new Vector3(hx, terrain.roadHeight(hx, hz) + 0.7, hz), Math.atan2(mx - hx, mz - hz));
    const up = createDriver(hill.race.path.slice(hill.k), planSpeeds(hill.race.path.slice(hill.k), terrain, car.tune.gripFront, 0.8));
    let c = none, tick = 0, climb = 0;
    for (let t = 0; t < 25 && !climb; t += DT) { if (tick++ % 8 === 0) c = up.drive(car, [], DT * 8); car.step(DT, c); world.step(); if (up.index >= 12) climb = t; }
    if (!climb) issues.push('CANNOT CLIMB');

    const g0 = lap.gates[0], race = startRun(lap); race.countdown = 0;
    car.reset(new Vector3(g0.x, terrain.roadHeight(g0.x, g0.z) + 0.7, g0.z), g0.yaw);
    const driver = createDriver(lap.path, planSpeeds(lap.path, terrain, car.tune.gripFront, 0.8));
    let done = false, resets = 0, peak = 0, lowest = 1; tick = 0;
    for (let t = 0; t < lap.gold * 3 && !done; t += DT) {
      if (tick++ % 8 === 0) c = driver.drive(car, [], DT * 8, lap.gates[race.next].at / 4);
      if (driver.lost || upright(car) < 0.3) {
        const k = Math.min(lap.path.length - 2, driver.index), [x, z] = lap.path[k], [nx, nz] = lap.path[k + 1];
        car.reset(new Vector3(x, terrain.roadHeight(x, z) + 0.7, z), Math.atan2(nx - x, nz - z)); resets++; driver.lost = false;
      }
      car.step(DT, c); world.step();
      const p = car.body.translation(); peak = Math.max(peak, car.speed * 3.6); lowest = Math.min(lowest, upright(car));
      done = stepRun(race, p.x, p.z, DT) === 'finish';
    }
    car.remove();
    if (done) laps.push(race.time); else issues.push('DID NOT FINISH');
    if (resets) issues.push(`resets ${resets}`);
    if (low < 0.9 || lowest < 0.7) issues.push(`TIPS ${low.toFixed(2)} ${lowest.toFixed(2)}`);
    if (aside > 1) issues.push(`brakes aside ${aside.toFixed(1)} m`);
    failed += issues.length ? 1 : 0;
    console.log(`${spec.id.padEnd(12)} 0-60 ${to60.toFixed(1)}  0-100 ${to100.toFixed(1)}  top ${top.toFixed(0)}  100-0 ${stop.toFixed(0)} m  corner ${g.toFixed(2)} g slide ${slide.toFixed(0)}  climb ${climb.toFixed(1)} s  lap ${done ? race.time.toFixed(1) : '-'} (peak ${peak.toFixed(0)}, gold ${lap.gold}) ${issues.join(', ')}`);
  }
  const spread = (Math.max(...laps) / Math.min(...laps) - 1) * 100;
  console.log(`   laps ${Math.min(...laps).toFixed(1)} - ${Math.max(...laps).toFixed(1)}: ${spread.toFixed(0)}% apart ${spread > 12 ? 'TOO MUCH' : 'ok'}`);
  if (spread > 12) failed++;
}
console.log(failed ? `${failed} problems` : 'every class is balanced');
process.exitCode = failed ? 1 : 0;
