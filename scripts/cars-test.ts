// Every car of the garage on the flat pad: acceleration and speed by class.
import { Vector3 } from 'three';
import { Terrain, PAD } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createPhysics } from '../src/physics.ts';
import { Vehicle, TUNE } from '../src/vehicle.ts';
import { CARS, CLASSES, tuneFor } from '../src/cars.ts';
const terrain = new Terrain(MAPS.forest), DT = 1 / 240;
const world = await createPhysics(terrain, null); world.timestep = DT;
const car = new Vehicle(world, terrain, [new Vector3(.975,0,1.485), new Vector3(-.975,0,1.485), new Vector3(.98,0,-1.315), new Vector3(-.98,0,-1.315)], new Vector3(PAD.x, terrain.padHeight + 0.6, PAD.z - 70), 0);
const rows: Record<string, { to60: number[]; v5: number[] }> = {};
for (const spec of CARS) {
  car.tune = tuneFor(spec, TUNE);
  car.reset(new Vector3(PAD.x, terrain.padHeight + 0.6, PAD.z - 70), 0);
  const run = (s: number, throttle: number, each = (_: number) => {}) => { for (let i = 0; i < s / DT; i++) { car.step(DT, { throttle, brake: 0, steer: 0, handbrake: false }); world.step(); each(i * DT); } };
  run(1, 0);
  let to60 = 99; run(5, 1, t => { if (to60 === 99 && car.speed > 16.7) to60 = t; });
  const up = 1 - 2 * (car.body.rotation().x ** 2 + car.body.rotation().z ** 2);
  if (up < 0.9) console.log('UNSTABLE', spec.id, up);
  (rows[spec.class] ??= { to60: [], v5: [] }).to60.push(to60); rows[spec.class].v5.push(car.speed * 3.6);
}
for (const c of CLASSES) console.log(c, '0-60 s', Math.min(...rows[c].to60).toFixed(1), '-', Math.max(...rows[c].to60).toFixed(1), ' km/h after 5 s', Math.min(...rows[c].v5).toFixed(0), '-', Math.max(...rows[c].v5).toFixed(0));
