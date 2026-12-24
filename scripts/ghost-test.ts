// The ghost of the best run: is a recording true, small, tied to its course, and is the shelf kept in bounds?
//   node scripts/ghost-test.ts
import { Euler, Quaternion, Vector3 } from 'three';
(globalThis as any).location = { hostname: 'test', search: '', protocol: 'http:' };
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
const { Terrain } = await import('../src/terrain.ts');
const { MAPS } = await import('../src/maps.ts');
const { createPhysics } = await import('../src/physics.ts');
const { CARS } = await import('../src/cars.ts');
const { createRaces, startRun, stepRun } = await import('../src/races.ts');
const { createDriver, planSpeeds } = await import('../src/ai.ts');
const { buildCar } = await import('./bodies.ts');
const { createRecorder, createShelf, poseAt, pack, gapText, routeMark, ROOM } = await import('../src/ghost.ts');

let bad = 0;
const check = (name: string, ok: boolean, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'BAD '} ${name} ${more}`); };
/** localStorage as a table; `quota` letters at most. */
const table = (quota = Infinity) => {
  const m = new Map<string, string>();
  return { m, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => { m.delete(k); },
    setItem(k: string, v: string) { if ([...m].reduce((s, [a, b]) => s + (a === k ? 0 : b.length), v.length) > quota) throw new Error('full'); m.set(k, v); } };
};

const terrain = new Terrain(MAPS.town), DT = 1 / 240;
const world = await createPhysics(terrain);
world.timestep = DT;
const races = createRaces(terrain);

for (const id of ['c-city', 'a-hills-back', 's-loop']) {
  const race = races.find(r => r.id === id)!, g = race.gates[0], run = startRun(race);
  const car = buildCar(world, terrain, CARS.find(c => c.class === race.class && !c.solo)!, new Vector3(g.x, terrain.roadHeight(g.x, g.z) + 0.7, g.z), g.yaw);
  const driver = createDriver(race.path, planSpeeds(race.path, terrain, car.tune.gripFront, 0.8)), recorder = createRecorder();
  let controls = { throttle: 0, brake: 0, steer: 0, handbrake: true }, frame = 0, wait = 0, end = false, moved = 0;
  const truth: number[][] = [], q = new Quaternion(), e = new Euler(0, 0, 0, 'YXZ');
  recorder.start();
  for (let tick = 0; !end && tick < 240 * 500; tick++) {
    if (run.countdown <= 0 && tick % 8 === 0) controls = driver.drive(car, [], DT * 8, race.gates[run.next].at / 4);
    car.step(DT, controls);
    world.step();
    wait += DT;
    // frames of uneven length, like a weak laptop's
    if (tick % [4, 5, 9, 4, 14][frame % 5]) continue;
    frame++;
    const p = car.body.translation(), event = stepRun(run, p.x, p.z, wait);
    wait = 0;
    if (run.countdown > 0) continue;
    // put back on the road once: a jump, not a drive
    e.setFromQuaternion(q.copy(car.body.rotation() as Quaternion), 'YXZ');
    recorder.add(run.time, p.x, p.y, p.z, e.y, e.x, e.z);
    truth.push([run.time, p.x, p.y, p.z, e.y, e.x, e.z]);
    if (event === 'gate' || event === 'finish') recorder.gate(run.time);
    end = event === 'finish';
    if (driver.lost) { driver.lost = false; moved++; const k = driver.index, [x, z] = race.path[k], [nx, nz] = race.path[k + 1]; car.reset(new Vector3(x, terrain.roadHeight(x, z) + 0.7, z), Math.atan2(nx - x, nz - z)); }
  }
  const made = recorder.done(run.time);
  check(`${id}: finished and recorded`, end && !!made, `${run.time.toFixed(1)} s, ${made?.count} moments, put back ${moved} times`);
  if (!made) continue;
  const store = table(), shelf = createShelf(store as any);
  shelf.save(race, made);
  const size = [...store.m.values()][0].length;
  check(`${id}: small`, size < 14_000, `${(size / 1024).toFixed(1)} kB, ${(size / made.count).toFixed(1)} letters a moment`);
  const back = shelf.load(race)!;
  check(`${id}: read back`, !!back && back.gates.length === race.gates.length - 1 && back.time === made.time);
  const out = new Float32Array(6), far: number[] = [], turn: number[] = [], side: number[] = [];
  let shake = 0, wx = 0, wz = 0;
  for (const [t, x, y, z, yaw] of truth) if (poseAt(back, t, out)) {
    const ex = out[0] - x, ez = out[2] - z;
    far.push(Math.hypot(ex, out[1] - y, ez));
    turn.push(Math.abs(Math.atan2(Math.sin(out[3] - yaw), Math.cos(out[3] - yaw))));
    side.push(Math.hypot(ex - wx, ez - wz)); wx = ex; wz = ez;
  }
  const at = (list: number[], share: number) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * share)];
  shake = at(side, 0.95);
  check(`${id}: true to the drive`, at(far, 0.99) < 0.1 && at(turn, 0.99) < 0.02, `99% within ${(at(far, 0.99) * 100).toFixed(1)} cm and ${(at(turn, 0.99) * 57.3).toFixed(2)}°, shake a frame ${(shake * 100).toFixed(1)} cm`);
  check(`${id}: over at the end`, !poseAt(back, back.time + 1, out) && poseAt(back, 0, out));
  // another course under the same name
  const other = { ...race, path: race.path.map(([x, z], i) => [i === 9 ? x + 3 : x, z] as [number, number]) };
  check(`${id}: a changed course drops it`, routeMark(other) !== routeMark(race) && !shelf.load(other) && !store.m.size);
  car.remove();
}

// --- the shelf: bounds, broken entries, a full browser
const long = createRecorder();
long.start();
for (let t = 0; t < 200; t += 1 / 60) long.add(t, Math.sin(t / 5) * 900, Math.sin(t), Math.cos(t / 7) * 900, t / 3, Math.sin(t * 2) / 9, Math.cos(t * 3) / 9);
const big = { ...long.done(200)!, gates: [] as number[] };
console.log(`     a made-up long run: ${(pack(big.data, big.count).length / 1024).toFixed(1)} kB`);
let clock = 1;
Date.now = () => clock++;
{
  const store = table(), shelf = createShelf(store as any, 100_000);
  store.m.set('openroad.profile', 'x'.repeat(5000));
  for (const r of races) shelf.save(r, { ...big, gates: r.gates.slice(1).map(() => 1) });
  const used = [...store.m].filter(([k]) => k.startsWith('openroad.ghost.')).reduce((s, [, v]) => s + v.length, 0);
  check('the shelf keeps its size', used <= 100_000 && used > 50_000, `${used} letters`);
  check('the newest stays, the oldest went, others untouched', !!shelf.load(races.at(-1)!) && !shelf.load(races[0]) && store.m.get('openroad.profile')!.length === 5000);
}
{
  const store = table(40_000), shelf = createShelf(store as any);
  for (const r of races.slice(0, 9)) shelf.save(r, { ...big, gates: r.gates.slice(1).map(() => 1) });
  check('a full browser: older ghosts make room', !!shelf.load(races[8]));
  store.m.set('openroad.ghost.c-city', '{"v":1,"broken');
  check('a broken entry is dropped', !shelf.load(races[0]) && !store.m.has('openroad.ghost.c-city'));
}
{
  const r = createRecorder();
  r.start();
  for (let t = 0; t < 4; t += 0.016) r.add(t, t < 2 ? t * 20 : 500 + t * 20, 0, 0, 0, 0, 0);
  const rec = r.done(4)!, out = new Float32Array(6);
  let nowhere = 0;
  for (let t = 0; t < 3.9; t += 0.004) { poseAt(rec, t, out); if (out[0] > 45 && out[0] < 535) nowhere++; }
  check('being put back is a jump, not a flight', !nowhere, `${nowhere}`);
  r.start();
  r.add(0, 0, 0, 0, 3.1, 0, 0); r.add(0.3, 0, 0, 0, -3.1, 0, 0);
  for (let t = 0.4; t < 2; t += 0.1) r.add(t, 0, 0, 0, -3.1, 0, 0);
  poseAt(r.done(2)!, 0.15, out);
  check('turning past half a circle goes the short way', Math.abs(Math.abs(Math.atan2(Math.sin(out[3]), Math.cos(out[3]))) - Math.PI) < 0.06);
  r.start();
  for (let t = 0; t < 700; t += 0.1) r.add(t, t, 0, 0, 0, 0, 0);
  check('an endless run is not kept', r.done(700) === null);
}
check('the gap is written the Russian way', gapText(-0.83) === '−0,8 с' && gapText(1.2) === '+1,2 с' && gapText(0.01) === '±0,0 с', [gapText(-0.83), gapText(1.2), gapText(0.01)].join(' '));
console.log(`room for all: ${ROOM} letters`);
console.log(bad ? `${bad} BAD` : 'all good');
process.exit(bad ? 1 : 0);
