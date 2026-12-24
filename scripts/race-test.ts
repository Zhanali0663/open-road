// Many whole races, a stand-in player against three rivals: do any stall or crawl, do they bump, who wins?
//   node scripts/race-test.ts                     every race once, in 2 processes (--shards 4 for more)
//   node scripts/race-test.ts --only a-wild,b-west   just these; --bots 0-3 sets the difficulty; --rows prints every race
//   node scripts/race-test.ts --src <dir> --seeds 2    an older copy of src/, two runs of every race
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const arg = (name: string, or: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const src = resolve(arg('src', fileURLToPath(new URL('../src', import.meta.url))));
const seeds = Number(arg('seeds', '1')), shards = Number(arg('shards', String(Math.min(2, availableParallelism())))), shard = Number(arg('shard', '-1'));

interface Row {
  id: string; seed: number; place: number; player: number; rivals: number[]; unfinished: number;
  crawl: number; longest: number; resets: number; touches: number; side: number; driven: number; where: string[];
}

if (shard < 0) {
  const rows: Row[] = [];
  await Promise.all(Array.from({ length: shards }, (_, i) => new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--shard', String(i)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    child.stdout.on('data', d => text += d);
    child.on('close', code => {
      for (const line of text.split('\n')) if (line.startsWith('{')) rows.push(JSON.parse(line));
      code ? fail(new Error(`shard ${i} failed`)) : done();
    });
  })));
  const sum = (f: (r: Row) => number) => rows.reduce((s, r) => s + f(r), 0), rivals = sum(r => r.rivals.length);
  const places = [1, 2, 3, 4, 5, 6, 7, 8].map(p => Math.round(rows.filter(r => r.place === p).length / rows.length * 100));
  const spread = rows.flatMap(r => r.rivals.filter(t => t).map(t => t / r.player - 1)).sort((a, b) => a - b);
  console.log(`${rows.length} races, ${rivals} rival drives`);
  console.log(`rival crawling (under 22 km/h after the start): ${(sum(r => r.crawl) / rivals).toFixed(1)} s per rival per race, longest ${Math.max(...rows.map(r => r.longest)).toFixed(1)} s, share of driving ${(sum(r => r.crawl) / sum(r => r.driven) * 100).toFixed(2)}%`);
  console.log(`put back on the road: ${sum(r => r.resets)}   did not finish: ${sum(r => r.unfinished)}`);
  console.log(`bumps between cars: ${(sum(r => r.touches) / rows.length).toFixed(1)} per race, of them side by side ${(sum(r => r.side) / rows.length).toFixed(1)}`);
  console.log(`stand-in player places 1-8: ${places.join('% ')}%   rival time against player's: ${(spread[Math.floor(spread.length * 0.1)] * 100).toFixed(0)}% … ${(spread[Math.floor(spread.length / 2)] * 100).toFixed(0)}% … ${(spread[Math.floor(spread.length * 0.9)] * 100).toFixed(0)}% (10th, middle, 90th)`);
  if (process.argv.includes('--rows')) for (const r of rows.sort((a, b) => a.id < b.id ? -1 : 1))
    console.log('  ', r.id.padEnd(14), 'place', r.place, 'me', r.player.toFixed(0), 'rivals', r.rivals.map(t => t.toFixed(0)).join(' '), 'resets', r.resets, 'crawl', r.crawl.toFixed(0), 'bumps', r.touches);
  const worst = rows.filter(r => r.where.length).sort((a, b) => b.crawl - a.crawl).slice(0, 6);
  for (const r of worst) console.log('  ', r.id, 'seed', r.seed, 'crawl', r.crawl.toFixed(0), 'resets', r.resets, r.where.slice(0, 3).join(' | '));
} else {
  const load = (file: string) => import(pathToFileURL(resolve(src, file)).href);
  (globalThis as any).location = { hostname: 'test', search: '', protocol: 'http:' };
  const bots = arg('bots', '1');
  (globalThis as any).localStorage = { getItem: (k: string) => k === 'openroad.bots' ? bots : null, setItem() {} };
  const { Vector3 } = await import('three');
  const { loadSliders } = await load('tuning.ts');
  loadSliders();
  const { Terrain } = await load('terrain.ts');
  const { MAPS } = await load('maps.ts');
  const { createPhysics } = await load('physics.ts');
  const { Vehicle, TUNE } = await load('vehicle.ts');
  const { CARS, tuneFor } = await load('cars.ts');
  const { createRaces, startRun, stepRun } = await load('races.ts');
  const ai = await load('ai.ts');
  const crash = existsSync(resolve(src, 'crash.ts')) ? await load('crash.ts') : null;

  const bodies = process.argv.includes('--src') ? null : await import('./bodies.ts');

  const terrain = new Terrain(MAPS.town), DT = 1 / 240;
  const world = await createPhysics(terrain); world.timestep = DT;
  const wheels = [new Vector3(.8, 0, 1.3), new Vector3(-.8, 0, 1.3), new Vector3(.8, 0, -1.3), new Vector3(-.8, 0, -1.3)];
  const races = createRaces(terrain);
  const off = { throttle: 0, brake: 0.6, steer: 0, handbrake: false }, hold = { throttle: 0, brake: 0, steer: 0, handbrake: true };
  const only = arg('only', '');
  for (let seedNo = 1; seedNo <= seeds; seedNo++) for (const [n, race] of races.entries()) {
    if ((n + seedNo) % shards !== shard || (only && !only.split(',').includes(race.id)) || n % Number(arg('step', '1'))) continue;
    let seed = seedNo * 7919 + n * 131 + 1;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    Math.random = random;                        // the same races every time
    const count = ai.fieldSize ? ai.fieldSize(race, n % 3 === 0) : 3;
    const pool = CARS.filter((c: any) => c.class === race.class && !c.solo && existsSync(new URL(`../public/assets/cars/${c.id}.glb`, import.meta.url)));     // as rivals.ts picks them
    const cars = Array.from({ length: count + 1 }, (_, i) => {
      const g = race.gates[0];
      const spec = pool[n % pool.length], at = new Vector3(g.x, -50, g.z);
      // an older copy of the sources gets plain wheels, the current one its real sizes
      const car = bodies ? bodies.buildCar(world, terrain, spec, at, g.yaw) : new Vehicle(world, terrain, wheels, at, g.yaw);
      if (!bodies) car.tune = tuneFor(spec, TUNE);
      if (i && car.solid) car.solid.kind = 'rival';
      return car;
    });
    const put = (car: any, k: number, side: number) => {
      const [x, z] = race.path[k], [nx, nz] = race.path[k + 1], yaw = Math.atan2(nx - x, nz - z);
      const px = x + Math.cos(yaw) * side, pz = z - Math.sin(yaw) * side;
      car.reset(new Vector3(px, terrain.roadHeight(px, pz) + 0.7, pz), yaw);
    };
    // the stand-in (car 0) starts at the back, like the player
    put(cars[0], 2, -3.1);
    const me = { car: cars[0], driver: ai.createDriver(race.path, ai.planSpeeds(race.path, terrain, cars[0].tune.gripFront, 0.86)), run: startRun(race), controls: hold as any, finished: 0 };
    const nerves = ai.createNerves('keen', random), track = ai.createTracker(race.path);
    let driven = 0, mess = 15 + random() * 40, tick = 0, pace = 0, lx = 0, lz = 0;

    // the rivals: the game's own code where there is some, else what rivals.ts used to do
    let rivals: any[], stepRivals: (t: number) => void;
    if (ai.createPack) {
      const pack = ai.createPack(race, terrain, cars.slice(1), random);
      rivals = pack.racers;
      stepRivals = () => pack.step(DT, me.car.body.translation());
    } else {
      const tempers = ai.rollField(3, random);
      rivals = cars.slice(1).map((car, i) => {
        put(car, 4 + i * 2, i % 2 ? 3.1 : -3.1);
        return { car, driver: ai.createDriver(race.path, ai.planSpeeds(race.path, terrain, car.tune.gripFront, ai.SKILL[tempers[i]][i])), run: startRun(race),
          controls: hold, finished: null as number | null, temper: tempers[i], nerves: ai.createNerves(tempers[i], random), resets: 0,
          own: { power: car.tune.power, drag: car.tune.drag, front: car.tune.gripFront, rear: car.tune.gripRear } };
      });
      stepRivals = () => {
        const player = me.car.body.translation();
        const think = tick % 8 === 1;
        if (think) { pace += (Math.min(90, Math.hypot(player.x - lx, player.z - lz) / (DT * 8)) - pace) * 0.2; lx = player.x; lz = player.z; }
        for (const r of rivals) {
          const p = r.car.body.translation(), q = r.car.body.rotation();
          if (think) {
            const others = [player, ...rivals.filter(o => o !== r).map(o => o.car.body.translation())];
            const lead = r.driver.index * 4 - driven, done = driven / race.length, push = ai.chase(r.temper, lead, done);
            r.car.tune.power = r.own.power * (1 + 0.35 * push); r.car.tune.drag = r.own.drag * (1 - 0.2 * push);
            r.car.tune.gripFront = r.own.front * (1 + 0.12 * push); r.car.tune.gripRear = r.own.rear * (1 + 0.12 * push);
            r.controls = r.run.countdown > 0 ? hold : r.finished !== null ? r.driver.stop(r.car)
              : r.driver.drive(r.car, others, DT * 8, race.gates[r.run.next].at / 4, push ? 1 + 0.12 * push : r.nerves(lead, done, DT * 8), ai.patience(r.temper, lead, done, pace));
          }
          if (r.driver.lost || 1 - 2 * (q.x * q.x + q.z * q.z) < 0.35 || p.y < -60) {
            r.driver.lost = false; r.resets++;
            put(r.car, Math.min(race.path.length - 2, r.driver.index), 0);
          }
          r.car.step(DT, r.controls);
          if (r.finished === null && stepRun(r.run, p.x, p.z, DT) === 'finish') r.finished = r.run.time;
        }
      };
    }

    const stats = rivals.map(() => ({ crawl: 0, now: 0, longest: 0, driven: 0 }));
    const touching = new Set<number>(), where: string[] = [];
    let touches = 0, side = 0;
    const limit = race.gold * 2 + 40;
    for (let t = 0; t < limit && !(me.finished && rivals.every(r => r.finished !== null)); t += DT) {
      const think = tick++ % 8 === 0;
      const p = me.car.body.translation(), q = me.car.body.rotation();
      if (think) {
        driven = track(p.x, p.z);
        if ((mess -= DT * 8) < -2.5) mess = 25 + random() * 45;
        const others = rivals.map(o => { const a = o.car.body.translation(), v = o.car.body.linvel(); return { x: a.x, z: a.z, vx: v.x, vz: v.z }; });
        me.controls = me.run.countdown > 0 ? hold : me.finished ? me.driver.stop(me.car) : mess < 0 ? off
          : me.driver.drive(me.car, others, DT * 8, race.gates[me.run.next].at / 4, nerves(0, driven / race.length, DT * 8));
      }
      if (me.driver.lost || 1 - 2 * (q.x * q.x + q.z * q.z) < 0.35) {
        put(me.car, Math.min(race.path.length - 2, me.driver.index), 0); me.driver.lost = false;
        if (me.car.ghost !== undefined) me.car.ghost = 3;
      }
      me.car.step(DT, me.controls);
      stepRivals(t);
      world.step();
      if (crash) crash.collide(world);
      if (!me.finished && stepRun(me.run, p.x, p.z, DT) === 'finish') me.finished = me.run.time;

      if (think) {
        rivals.forEach((r, i) => {
          const s = stats[i];
          if (r.finished !== null || r.run.time < 5) return;
          s.driven += DT * 8;
          if (Math.abs(r.car.speed) < 6) {
            s.crawl += DT * 8; s.now += DT * 8; s.longest = Math.max(s.longest, s.now);
            if (s.now >= 1.5 && s.now < 1.5 + DT * 8) { const a = r.car.body.translation(); where.push(`rival ${i} at ${a.x.toFixed(0)},${a.z.toFixed(0)} m${r.driver.index * 4}`); }
          } else s.now = 0;
        });
        // bumps: two car-shaped boxes meeting, counted once each time
        for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
          if ((cars[i].ghost ?? 0) > 0 || (cars[j].ghost ?? 0) > 0) continue;
          const a = cars[i].body.translation(), b = cars[j].body.translation(), r = cars[i].body.rotation();
          const fx = 2 * (r.x * r.z + r.w * r.y), fz = 1 - 2 * (r.x * r.x + r.y * r.y);
          const along = (b.x - a.x) * fx + (b.z - a.z) * fz, across = (b.x - a.x) * fz - (b.z - a.z) * fx, key = i * 16 + j;
          if (Math.abs(along) < 4.6 && Math.abs(across) < 2.1) {
            if (!touching.has(key)) { touching.add(key); touches++; if (Math.abs(along) < 3.5) side++; }
          } else if (Math.abs(along) > 5.2 || Math.abs(across) > 2.5) touching.delete(key);
        }
      }
    }
    const times = rivals.map(r => r.finished ?? 0);
    const place = me.finished ? 1 + times.filter(t => t && t < me.finished).length : count + 1;
    console.log(JSON.stringify({ id: race.id, seed: seedNo, place, player: me.finished || limit, rivals: times, unfinished: times.filter(t => !t).length,
      crawl: stats.reduce((s, x) => s + x.crawl, 0), longest: Math.max(...stats.map(s => s.longest)), driven: stats.reduce((s, x) => s + x.driven, 0),
      resets: rivals.reduce((s, r) => s + (r.resets ?? 0), 0), touches, side, where }));
    for (const car of cars) car.remove();
  }
}
