import { loadSliders, setDrive } from '../src/tuning.ts';
loadSliders(); // test the car as the game ships it
// Handling targets for a "planted but playful" arcade-sim car: npm run test:physics
import { Vector3, Quaternion } from 'three';
import { Terrain, PAD, MUD } from '../src/terrain.ts';
import { createPhysics } from '../src/physics.ts';
import { Vehicle, TUNE, type Controls } from '../src/vehicle.ts';

const terrain = new Terrain();
const world = await createPhysics(terrain);
const wheels = [new Vector3(0.975, 0, 1.485), new Vector3(-0.975, 0, 1.485),
                new Vector3(0.98, 0, -1.315), new Vector3(-0.98, 0, -1.315)];
const DT = 1 / 240;
world.timestep = DT;
const car = new Vehicle(world, terrain, wheels, new Vector3(0, terrain.height(0, -60) + 0.6, -60), 0);
const none: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const run = (seconds: number, c: Partial<Controls>, each?: (t: number) => boolean | void) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    car.step(DT, { ...none, ...c });
    world.step();
    if (each?.((i + 1) * DT)) return (i + 1) * DT;
  }
  return NaN;
};
const rot = () => new Quaternion().copy(car.body.rotation() as Quaternion);
const nose = () => new Vector3(0, 0, 1).applyQuaternion(rot());
const rollDeg = () => Math.asin(new Vector3(1, 0, 0).applyQuaternion(rot()).y) * 57.3;
const yaw = () => car.body.angvel().y;
const p = () => car.body.translation();
/** Puts the car on the big flat pad, already rolling. */
const at = (speed: number, x = PAD.x, z = PAD.z - 65) => {
  car.reset(new Vector3(x, terrain.height(x, z) + 0.55, z), 0);
  run(0.6, {});
  car.body.setLinvel({ x: 0, y: 0, z: speed }, true);
  car.roll(speed);
};
let failed = 0;
const twitch = TUNE.launchTwitch;
TUNE.launchTwitch = 0; // random, so it is measured on its own below
const overload = TUNE.overload;
TUNE.overload = 0;     // most tests hold full lock for seconds; the breakaway has its own tests
const check = (name: string, value: number, lo: number, hi: number, unit = '') => {
  const ok = value >= lo && value <= hi;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(46)} ${value.toFixed(2)}${unit}  (${lo}..${hi})`);
};

at(0, 0, -60); run(2, {});
check('stands still', p() && Math.abs(car.speed), 0, 0.15, ' m/s');
check('0-100 km/h', run(10, { throttle: 1 }, () => car.speed > 27.8), 2.4, 4.5, ' s');
at(27.8, 0, -60);
let dive = 0, rebound = 0;
const tilt = () => (Math.asin(-nose().y) + car.pitch) * 57.3;
check('100-0 km/h', run(6, { brake: 1 }, () => { dive = Math.max(dive, tilt()); return car.speed < 0.3; }), 2.5, 3.6, ' s');
run(1, {}, () => { rebound = Math.min(rebound, tilt()); });
check('nose dives under braking', dive, 2, 5, ' deg');
check('then the body rocks back', -rebound, 0.4, 3, ' deg');
at(0, 0, -250); run(9, { throttle: 1 });
check('speed after 9 s', car.speed * 3.6, 170, 260, ' km/h');
check('stays straight under power', Math.abs(p().x), 0, 0.8, ' m');

for (const kmh of [60, 100, 140]) {
  const v = kmh / 3.6;
  at(v, PAD.x - 20);
  const history: number[] = [];
  let roll = 0, slide = 0;
  run(1.4, { steer: 1, throttle: 0.5 }, () => {
    history.push(yaw()); roll = Math.max(roll, Math.abs(rollDeg() + car.lean * 57.3 * Math.sign(rollDeg() || 1))); slide = Math.max(slide, Math.abs(car.slide) * 57.3);
  });
  const steady = history.slice(-60).reduce((a, b) => a + b) / 60;
  console.log(`--- full turn at ${kmh} km/h`);
  check('cornering force', steady * car.speed / 9.81, 0.85, 1.35, ' g');
  check('answers the wheel, but not instantly', history.findIndex(y => y > steady * 0.8) * DT, 0.1, 0.45, ' s');
  check('no wild overshoot', Math.max(...history) / steady, 0.9, 1.45, 'x');
  check('body leans in the corner, but not much', roll, 1, 4, ' deg');
  check('tail stays in hand', slide, 0, kmh < 80 ? 18 : 9, ' deg'); // rear drive may step out when slow
  check('settles after letting go', run(2, {}, () => Math.abs(yaw()) < 0.06), 0, 1, ' s');
}

console.log('--- coasting and aerodynamics');
at(27.8, 0, -60); run(1.5, {});
check('lifting off slows the car (engine braking)', (27.8 - car.speed) / 1.5 / 9.81, 0.08, 0.3, ' g');
// average suspension travel on the same flat stretch, slow and very fast
const weight = (speed: number) => {
  at(speed, PAD.x, PAD.z - 40);
  let sum = 0, count = 0;
  run(0.3, { throttle: 0.4 });
  run(0.4, { throttle: 0.4 }, () => { sum += car.wheels.reduce((t, w) => t + w.compression, 0); count++; });
  return sum / count;
};
check('air presses the car down at speed', weight(70) / weight(8), 1.1, 1.5, 'x');
console.log('--- drifting');
at(25, PAD.x - 20);
let most = 0;
run(0.9, { steer: 1, handbrake: true }, () => { most = Math.max(most, Math.abs(car.slide) * 57.3); });
run(0.4, { steer: 1, throttle: 1 }, () => { most = Math.max(most, Math.abs(car.slide) * 57.3); });
check('handbrake starts a drift', most, 15, 46, ' deg');
run(1, { steer: 1, throttle: 1 });
check('drift holds on throttle (after 1 s)', Math.abs(car.slide) * 57.3, 12, 44, ' deg');
check('recovers when released', run(3, { throttle: 0.4 }, () => Math.abs(car.slide) < 0.05), 0, 1.5, ' s');
/** Biggest slip angle with full lock from a given speed, per drivetrain. */
const corner = (id: string, speed: number, throttle: number) => {
  setDrive(id);
  at(speed, PAD.x - 20);
  let worst = 0;
  run(2.5, { steer: 1, throttle }, () => { worst = Math.max(worst, Math.abs(car.slide) * 57.3); });
  return worst;
};
check('rear drive, 50 km/h, full power: tail steps out', corner('rear', 14, 1), 8, 28, ' deg');
check('rear drive, 80 km/h, full power: tail steps out', corner('rear', 22, 1), 5, 25, ' deg');
check('rear drive, 80 km/h, lifting off: grips', corner('rear', 22, 0), 0, 7, ' deg');
check('rear drive, 140 km/h, full power: settled', corner('rear', 39, 1), 0, 9, ' deg');
check('all-wheel drive, full power: planted', corner('all', 14, 1), 0, 10, ' deg');
check('front drive, full power: planted', corner('front', 14, 1), 0, 9, ' deg');
/** Pulling away hard with a little steering: how far the tail wanders. */
const launch = (id: string) => {
  setDrive(id);
  at(0, PAD.x - 20);
  let spin = 0;
  run(2, { steer: 0.25, throttle: 1 }, () => {
    for (const w of car.wheels) spin = Math.max(spin, w.omega * 0.384 - car.speed);
  });
  return spin;
};
check('rear drive spins its wheels at the start', launch('rear') / Math.max(0.5, launch('all')), 1.2, 20, 'x');
setDrive('rear');
console.log('--- start and held steering');
setDrive('rear');
const veer: number[] = [];
TUNE.launchTwitch = twitch;
for (let i = 0; i < 6; i++) {
  at(0, PAD.x - 20);
  run(2.6, { throttle: 1 });
  veer.push(Math.abs(Math.atan2(nose().x, nose().z)) * 57.3);
}
TUNE.launchTwitch = 0;
check('hard start veers off centre (average)', veer.reduce((a, b) => a + b) / veer.length, 1.5, 12, ' deg');
check('but never wildly', Math.max(...veer), 1.5, 20, ' deg');
TUNE.overload = overload;
/** Full lock for `hold` seconds, then hands off for `after`. */
const press = (kmh: number, hold: number, after = 0) => {
  at(kmh / 3.6, PAD.x - 20);
  let worst = 0;
  run(hold, { steer: 1, throttle: 0.5 }, () => { worst = Math.max(worst, Math.abs(car.slide) * 57.3); });
  if (after) run(after, { throttle: 0.3 });
  return after ? Math.abs(car.slide) * 57.3 : worst;
};
for (const kmh of [80, 120]) {
  check(`${kmh} km/h, short press: stays in line`, press(kmh, 0.8), 0, 16, ' deg');
  check(`${kmh} km/h, held 3 s: the tail has begun to come out`, press(kmh, 3), 3, 35, ' deg');
  check(`${kmh} km/h, held 6 s: a real slide, but no spin`, press(kmh, 6), 20, 60, ' deg');
  check(`${kmh} km/h, let go in time: recovers`, press(kmh, 1.5, 2), 0, 6, ' deg');
}
TUNE.overload = 0;
console.log('--- surfaces');
at(0, PAD.x); run(4, { throttle: 1 });
const onRoad = car.speed * 3.6;
at(0, MUD.x, MUD.z - 40); run(4, { throttle: 1 });
check('mud is slower than asphalt', car.speed * 3.6 / onRoad, 0.2, 0.8, 'x'); // rear drive struggles in mud, as it should
console.log('--- collisions');
import RAPIER from '@dimforge/rapier3d-compat';
import { createProps, wakeNear } from '../src/props.ts';
const props = createProps(world, terrain);
/** Drives at 60 km/h into something 12 m ahead, without touching the controls. */
const crash = (x: number, z: number) => {
  at(16.7, x, z - 12);
  wakeNear(world, props, x, z);
  let hardest = 0;
  run(1.2, {}, () => { hardest = Math.max(hardest, car.impact); });
  return hardest;
};
const barrel = props.filter(p => p.kind === 'barrel')[1];
const from = barrel.home.clone();
crash(barrel.home.x, barrel.home.z);
check('a barrel is knocked away', from.distanceTo(barrel.body!.translation() as Vector3), 3, 60, ' m');
check('and it slows the car a little', car.speed * 3.6, 30, 58, ' km/h');
const wall = world.createCollider(RAPIER.ColliderDesc.cuboid(0.8, 1.5, 0.5)
  .setTranslation(PAD.x + 1.6, terrain.padHeight + 1, PAD.z + 30));
const hit = crash(PAD.x, PAD.z + 30);
check('a wall is felt as a heavy blow', hit, 2, 25, ' m/s');
check('the car is thrown into a spin', Math.abs(Math.atan2(nose().x, nose().z)) * 57.3, 8, 180, ' deg');
world.removeCollider(wall, false);
console.log(failed ? `${failed} target(s) missed` : 'all targets met');
process.exitCode = failed ? 1 : 0;
