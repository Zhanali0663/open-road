// The tail: does it come out gradually when the wheel is held, can it be caught, can it be spun?
// Prints the slip angle over time.   node scripts/drift-test.ts [src dir of an older copy]
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Quaternion, Vector3 } from 'three';

const src = resolve(process.argv[2] ?? new URL('../src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const load = (file: string) => import(pathToFileURL(resolve(src, file)).href);
const { loadSliders, setDrive } = await load('tuning.ts');
loadSliders();
const { Terrain, PAD } = await load('terrain.ts');
const { createPhysics } = await load('physics.ts');
const { Vehicle, TUNE } = await load('vehicle.ts');
const { CARS, tuneFor } = await load('cars.ts');

const DT = 1 / 240;
const terrain = new Terrain();
const world = await createPhysics(terrain); world.timestep = DT;
const wheels = [new Vector3(0.975, 0, 1.485), new Vector3(-0.975, 0, 1.485), new Vector3(0.98, 0, -1.315), new Vector3(-0.98, 0, -1.315)];
TUNE.launchTwitch = 0;

interface C { throttle: number; brake: number; steer: number; handbrake: boolean; }
type Pilot = (t: number, slip: number) => Partial<C>;
let failed = 0;
/** Runs one manoeuvre from a given speed, with keys ramped like the real ones. */
function drive(kmh: number, seconds: number, pilot: Pilot, id?: string) {
  const car = new Vehicle(world, terrain, wheels, new Vector3(PAD.x, terrain.padHeight + 0.55, PAD.z), 0);
  if (id) car.tune = tuneFor(CARS.find((c: any) => c.id === id), TUNE);
  const none = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  for (let i = 0; i < 144; i++) { car.step(DT, none); world.step(); }
  car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true); car.roll(kmh / 3.6);
  let steer = 0, jump = 0, was = 0;
  const trace: number[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = i * DT, p = car.body.translation();
    // the pad is small: the car is carried back to its middle, the ground is the same everywhere on it
    if (Math.hypot(p.x - PAD.x, p.z - PAD.z) > PAD.r - 20) car.body.setTranslation({ x: PAD.x, y: p.y, z: PAD.z }, true);
    const q = new Quaternion().copy(car.body.rotation()), v = car.body.linvel();
    const nose = new Vector3(0, 0, 1).applyQuaternion(q), left = new Vector3(1, 0, 0).applyQuaternion(q);
    // the angle all the way round, so a spin shows as more than 90 degrees
    const slip = Math.hypot(v.x, v.z) > 3 ? Math.atan2(v.x * left.x + v.z * left.z, v.x * nose.x + v.z * nose.z) * 180 / Math.PI : 0;
    const c = { ...none, ...pilot(t, slip) };
    const rate = c.steer === 0 || Math.sign(c.steer) !== Math.sign(steer) ? 9 : 4.5;
    steer += Math.max(-rate * DT, Math.min(rate * DT, c.steer - steer));
    car.step(DT, { ...c, steer });
    world.step();
    if (i % 24 === 0) {
      trace.push(Math.round(Math.abs(slip)));
      if (i) jump = Math.max(jump, Math.abs(slip) - was);
      was = Math.abs(slip);
    }
  }
  car.remove();
  return { trace, peak: Math.max(...trace), jump };
}
const show = (name: string, r: ReturnType<typeof drive>) =>
  console.log(name.padEnd(44), 'peak', String(r.peak).padStart(3), 'growth', String(Math.round(r.jump)).padStart(3), '| every 0.3 s:', r.trace.filter((_, i) => i % 3 === 0).join(' '));
const check = (what: string, ok: boolean) => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); };

setDrive('rear');
for (const kmh of [60, 90, 120, 160]) {
  const r = drive(kmh, 6, () => ({ steer: 1, throttle: 0.7 }));
  show(`${kmh} km/h, hold left 6 s, throttle 70%`, r);
  check('no spin, stays within reach of counter-steer', r.peak <= 55);
  check('comes out gradually (under 12 deg per 0.1 s)', r.jump < 12);
}
for (const kmh of [90, 130]) {
  const full = drive(kmh, 5, () => ({ steer: 1, throttle: 1 }));
  show(`${kmh} km/h, hold left 5 s, full throttle`, full);
  check('full throttle slides more than 40%, gradually', full.peak >= drive(kmh, 5, () => ({ steer: 1, throttle: 0.4 })).peak && full.jump < 14);
  // the driver sees the tail and turns the wheel the other way for a moment, then straightens
  const caught = drive(kmh, 6, (t, slip) => t < 3 ? { steer: 1, throttle: 0.8 } : { steer: Math.abs(slip) > 6 ? Math.sign(slip) * 0.8 : 0, throttle: 0.4 });
  show(`${kmh} km/h, counter-steer after 3 s`, caught);
  check('caught within 2 s, no flick to the other side', caught.trace.slice(50).every(a => a < 8));
  const lift = drive(kmh, 6, t => t < 3 ? { steer: 1, throttle: 0.8 } : {});
  show(`${kmh} km/h, hands off after 3 s`, lift);
  check('comes back by itself', lift.trace.slice(50).every(a => a < 8));
  const careless = drive(kmh, 6, () => ({ steer: 1, throttle: 1, handbrake: true }));
  show(`${kmh} km/h, full lock + throttle + handbrake`, careless);
  check('bad driving spins the car', careless.peak > 90);
}
const held = drive(100, 7, (t, slip) => t < 0.8 ? { steer: 1, throttle: 0.6, handbrake: true }
  : { steer: Math.abs(slip) > 32 ? 0 : 1, throttle: 0.8 });
show('100 km/h, handbrake drift, steered by hand', held);
check('a drift can be held', held.trace.slice(15, 60).every(a => a > 3 && a < 60));
const fed = drive(100, 9, t => ({ steer: 1, throttle: 1, handbrake: t < 0.8 }));
show('100 km/h, drift, never let go', fed);
check('a fed drift comes round in the end, not at once', fed.peak > 90 && fed.trace.slice(0, 15).every(a => a < 75));
const tap = drive(120, 2, t => ({ steer: t < 0.7 ? 1 : 0, throttle: 0.7 }));
show('120 km/h, short press', tap);
check('a short press stays in line', tap.peak < 14);
setDrive('own');
for (const id of ['compact', 'sedan', 'coupe', 'sport']) {
  const r = drive(100, 5, () => ({ steer: 1, throttle: 0.8 }), id);
  show(`${id}: 100 km/h, hold 5 s`, r);
  check('controllable', r.peak <= 65 && r.jump < 14);
}
console.log(failed ? `${failed} drift target(s) missed` : 'all drift targets met');
process.exitCode = failed ? 1 : 0;
