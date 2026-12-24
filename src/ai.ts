// The computer drivers. They only press the same pedals and turn the same wheel as the player, in cars
// with the same physics. Catching up and waiting is mostly the driver trying harder or easing off, then a
// little more or less engine (never over 1.1 of the player's), changed so slowly that it cannot be seen.
import { Quaternion, Vector3 } from 'three';
import { TUNE, type Vehicle, type Controls } from './vehicle.ts';
import { CARS, tuneFor } from './cars.ts';
import { startRun, stepRun, type Point, type Race, type Run } from './races.ts';
import type { Terrain } from './terrain.ts';

const LINE = 2;        // m either side of the middle the racing line may use
const lines = new WeakMap<Point[], number[]>();

/** The racing line, as metres to the left of each point of the route: the route pulled tight like a
 *  rubber band inside the width of the road, so corners are entered wide, clipped and left wide. */
export function racingLine(path: Point[]) {
  let off = lines.get(path);
  if (off) return off;
  const n = path.length;
  lines.set(path, off = new Array<number>(n).fill(0));
  const nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 2)], b = path[Math.min(n - 1, i + 2)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    nx[i] = (b[1] - a[1]) / len; nz[i] = -(b[0] - a[0]) / len;
  }
  const px = (i: number) => path[i][0] + nx[i] * off![i], pz = (i: number) => path[i][1] + nz[i] * off![i];
  // far-apart neighbours first (the shape of whole bends), then near ones (no kinks)
  for (const span of [8, 4, 2, 1])
    for (let pass = 0; pass < 40; pass++)
      for (let i = span; i < n - span; i++) {
        const mx = (px(i - span) + px(i + span)) / 2 - px(i), mz = (pz(i - span) + pz(i + span)) / 2 - pz(i);
        off[i] = Math.max(-LINE, Math.min(LINE, off[i] + (mx * nx[i] + mz * nz[i]) * 0.5));
      }
  return off;
}

/** The fastest a driver would take each point of a route: corners first, then braking before them. */
export function planSpeeds(path: Point[], terrain: Terrain, grip: number, skill: number) {
  const n = path.length, speeds = new Array<number>(n), off = racingLine(path);
  const g = 9.81 * grip;
  const line = path.map((p, i): Point => {
    const a = path[Math.max(0, i - 2)], b = path[Math.min(n - 1, i + 2)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] + (b[1] - a[1]) / len * off[i], p[1] - (b[0] - a[0]) / len * off[i]];
  });
  for (let i = n - 1; i >= 0; i--) {
    const a = line[Math.max(0, i - 3)], b = line[i], c = line[Math.min(n - 1, i + 3)];
    let turn = Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1]);
    turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    const arc = (Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1])) / 2;
    const ground = terrain.surface(b[0], b[1]).grip;
    const corner = turn > 0.01 && i > 0 && i < n - 1 ? Math.sqrt(skill * g * ground * arc / turn) : 100;
    const next = i < n - 1 ? Math.hypot(line[i + 1][0] - b[0], line[i + 1][1] - b[1]) : 4;
    const braking = i < n - 1 ? Math.sqrt(speeds[i + 1] ** 2 + 2 * skill * 0.72 * g * ground * next) : 100;
    speeds[i] = Math.min(corner, braking, 100);
  }
  return speeds;
}

const references = new Map<string, { grip: number; drive: number; mass: number; drag: number }>();
/** The time to beat on a race, s: a clean run in the middle car of the class, worked out from the route
 *  itself, so it follows any change of the roads or the cars. */
export function goldTime(race: Race, terrain: Terrain) {
  return Math.round(paperRun(race, terrain)[race.path.length - 1] * GOLD_FACTOR);
}
/** Seconds to each point of the route for a tidy run worked out on paper. */
export function paperRun(race: Race, terrain: Terrain) {
  let car = references.get(race.class);
  if (!car) {
    const pool = CARS.filter(c => c.class === race.class && !c.solo).map(c => {
      const t = tuneFor(c, TUNE);
      return { grip: t.gripFront, drive: Math.max(...t.torque.map(([rpm, nm]) => rpm * nm)) / 9549 * 900 * t.power, mass: t.mass, drag: t.drag };
    }).sort((a, b) => a.drive / a.mass - b.drive / b.mass);
    references.set(race.class, car = pool[pool.length >> 1]);
  }
  // measured on a dry road, whatever the weather is when it is asked for
  const wet = terrain.wet;
  terrain.wet = false;
  const limit = planSpeeds(race.path, terrain, car.grip, 0.85);
  let v = 0, time = 0;
  const at = [0];
  for (let i = 1; i < race.path.length; i++) {
    const [x, z] = race.path[i], d = Math.hypot(x - race.path[i - 1][0], z - race.path[i - 1][1]), ground = terrain.surface(x, z);
    const push = Math.min(car.grip * ground.grip * 9.81 * 0.6, car.drive / car.mass / Math.max(1, v));
    const a = push - car.drag * v * v / car.mass - ground.drag * 9.81;
    const to = Math.max(5, Math.min(limit[i], Math.sqrt(Math.max(0, v * v + 2 * a * d))));
    time += 2 * d / (v + to);
    v = to;
    at.push(time);
  }
  terrain.wet = wet;
  return at;
}
/** Gold against the sum on paper. A player's own good run measured 1.10 of it, so gold asks for better. */
const GOLD_FACTOR = 1.04;

/** Gold times from the route and the car, each worked out the first time somebody asks for it. */
export function setGoldTimes(races: Race[], terrain: Terrain) {
  for (const race of races) {
    let time = 0;
    Object.defineProperty(race, 'gold', { enumerable: true, configurable: true, get: () => (time ||= goldTime(race, terrain)) });
  }
}

/** A "kind" rival eases off more when far ahead; a "keen" one is out to win. */
export type Temper = 'kind' | 'keen';
export const SKILL: Record<Temper, number[]> = { kind: [0.68, 0.66, 0.64, 0.62, 0.6], keen: [0.84, 0.81, 0.79, 0.77, 0.75] };
/** The difficulty chosen in the settings (also used by the battle royale, by number).
 *  `skill` of the tyres used in corners, `power` share of the engine, `launch` engine off the line,
 *  `slips` how often a mistake comes, `wander` how far from the racing line they stray, `aim` between
 *  which two figures (m ahead of the player) the best rival means to finish: around 0 it is a toss-up. */
export const BOTS = [
  { name: 'лёгкая', skill: 0.92, power: 0.84, launch: 0.9, slips: 1.6, wander: 1.6, aim: [-120, -10] },
  { name: 'средняя', skill: 1.05, power: 1.02, launch: 1.04, slips: 0.8, wander: 0.8, aim: [-35, 35] },
  { name: 'сложная', skill: 1.09, power: 1.06, launch: 1.07, slips: 0.6, wander: 0.6, aim: [-10, 60] },
  { name: 'эксперт', skill: 1.12, power: 1.09, launch: 1.1, slips: 0.35, wander: 0.3, aim: [10, 90] },
];
export function botLevel() {
  const n = Number(globalThis.localStorage?.getItem('openroad.bots') ?? 1);
  return BOTS[n] ? n : 1;
}
export function setBotLevel(n: number) { globalThis.localStorage?.setItem('openroad.bots', String(n)); }

/** The drivers one meets: each with a habit of their own. `skill` is added to the grip they dare to use,
 *  `power` scales the engine, `launch` is extra off the line, `slips` how often mistakes come, `wander` how
 *  loose the line is, `bold` how close they sit on somebody's tail, `late` what they find near the finish. */
export interface Persona {
  name: string; about: string; colour: number;
  skill: number; power: number; launch: number; slips: number; wander: number; bold: number; late: number;
}
const persona = (name: string, about: string, colour: number, own: Partial<Persona> = {}): Persona =>
  ({ name, about, colour, skill: 0, power: 1, launch: 0, slips: 1, wander: 1, bold: 1, late: 0, ...own });
export const PERSONAS: Persona[] = [
  persona('Вихрь', 'тормозит в последний момент', 0xe05a10, { skill: 0.03, slips: 1.7 }),
  persona('Профессор', 'ровно и без ошибок', 0x1546c0, { slips: 0.3, wander: 0.3 }),
  persona('Таран', 'висит на бампере', 0x17181c, { bold: 1.6, wander: 1.3 }),
  persona('Тихоня', 'осторожен, но хорош под конец', 0xe8e8e4, { skill: -0.03, bold: 0.7, slips: 0.6, late: 0.05 }),
  persona('Ракета', 'быстрее всех со старта', 0xc01818, { launch: 0.06, skill: -0.02, late: -0.03 }),
  persona('Марафонец', 'прибавляет к финишу', 0x12703a, { power: 0.96, late: 0.07 }),
  persona('Лихач', 'мотается по всей дороге', 0xe8b30c, { wander: 2.2, slips: 1.4, power: 1.05, bold: 1.3 }),
  persona('Штурман', 'чисто проходит повороты', 0x0d8a9a, { skill: 0.04, power: 0.95, wander: 0.5 }),
  persona('Новичок', 'часто ошибается', 0x5b25b5, { skill: -0.06, slips: 2 }),
];
/** As many different drivers as asked for. */
export const pickCast = (count: number, random: () => number = Math.random) =>
  PERSONAS.map(p => [random(), p] as const).sort((a, b) => a[0] - b[0]).map(([, p]) => p).slice(0, count);

/** How many rivals a race has: the one place that decides it. A weak computer gets the fewest. */
export function fieldSize(race: Race, knockout: boolean, weak = false) {
  return weak ? 5 : knockout ? 7 : race.length >= 4000 ? 6 : 5;
}

/** Who is out to win: the number differs from race to race, and so does where they start. */
export function rollField(count: number, random: () => number = Math.random): Temper[] {
  const r = random(), keen = r < 0.3 ? 0 : r < 0.66 ? 1 : r < 0.9 ? 2 : 3;
  const field = Array.from({ length: count }, (_, i): Temper => (i < keen ? 'keen' : 'kind'));
  return field.map(t => [random(), t] as const).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

/** A person does not drive the same all race: now and then brakes late or gets careful. */
export function createNerves(temper: Temper = 'kind', random: () => number = Math.random, slips = 1) {
  let wait = (5 + random() * 10) / slips, left = 0, mood = 1;
  return (_lead: number, _done: number, dt: number) => {
    if (left > 0) left -= dt;
    else {
      mood = 1;
      if ((wait -= dt) < 0) {
        const late = random() < (temper === 'keen' ? 0.6 : 0.4);
        mood = late ? 1.05 : 0.93;                    // late on the brakes (may run wide) or careful
        left = 1 + random() * 1.5;
        wait = (7 + random() * 11) / slips;
      }
    }
    return mood;
  };
}

/** Follows somebody along the route: how many metres of it are behind them. */
export function createTracker(path: Point[]) {
  let index = 0;
  return (x: number, z: number, from?: number) => {
    if (from !== undefined) index = from;
    let best = Infinity, at = index;
    for (let i = Math.max(0, index - 10); i < Math.min(path.length, index + 30); i++) {
      const d = (path[i][0] - x) ** 2 + (path[i][1] - z) ** 2;
      if (d < best) { best = d; at = i; }
    }
    return (index = at) * 4;
  };
}

/** Another car as a driver sees it. */
export interface Neighbour { x: number; z: number; vx?: number; vz?: number; }

const SLACK = 12, AHEAD = 150, BEHIND = 90;   // m from its place: no change within, then up to full over these
const ROAD = 4.3;        // m either side of the route a driver will use
const APART = 2.9;       // m between the middles of two cars side by side
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function createDriver(path: Point[], speeds: number[], random: () => number = () => 0.5) {
  let index = 0, offset = 0, slow = 0, backing = 0, stuck = 0, line = 0, newLine = 0, started = false;
  const local = new Vector3(), inverse = new Quaternion(), race = racingLine(path);
  return {
    get index() { return index; },
    /** Time was wound back: the driver is at this point of the route again. */
    seek(i: number) { index = i; slow = backing = stuck = 0; },
    /** True when the driver gave up and wants to be put back on the road (costs time, like for a player). */
    lost: false,
    /** How close this one dares to sit behind another, ×. */
    bold: 1,
    /** How far from the racing line this one strays, ×. */
    wander: 1,
    /** `gate` is the point of the route that has to be passed through next. */
    drive(car: Vehicle, others: Neighbour[], dt: number, gate = path.length, pace = 1, cap = Infinity): Controls {
      const p = car.body.translation();
      // where on the route we are: only ever look a little ahead, so a loop is not cut short
      let best = Infinity;
      for (let i = index, end = Math.min(path.length, index + 14); i < end; i++) {
        const d = (path[i][0] - p.x) ** 2 + (path[i][1] - p.z) ** 2;
        if (d < best) { best = d; index = i; }
      }
      const speed = car.speed;
      // ran wide past a gate: like a player, it has to go back for it
      const missed = index > gate + 7;
      if (missed) index = Math.max(0, gate - 12);
      inverse.copy(car.body.rotation() as Quaternion).invert();

      // the route here: which way it goes and which way is its left
      const from = path[Math.max(0, index - 1)], to = path[Math.min(path.length - 1, index + 1)];
      const norm = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      const tx = (to[0] - from[0]) / norm, tz = (to[1] - from[1]) / norm;
      const mine = (p.x - path[index][0]) * tz - (p.z - path[index][1]) * tx;
      // the first moment: stay where the grid put us, then drift to a line of one's own
      // (`offset` and `line` are how far to the left of the racing line, `want` of the middle of the road)
      if (!started) { started = true; offset = line = clamp(mine, -ROAD, ROAD) - race[index]; newLine = 3 + random() * 4; }
      if ((newLine -= dt) < 0) { newLine = 6 + random() * 9; line = (random() - 0.5) * 1.8 * this.wander; }
      const k = Math.min(path.length - 1, index + Math.round((7 + Math.abs(speed) * 0.45) / 4));

      let want = race[k] + line, low = -ROAD - 0.8, high = ROAD + 0.8, follow = Infinity, shove = 0, beside = false;
      for (const o of others) {
        const rx = o.x - p.x, rz = o.z - p.z;
        if (rx * rx + rz * rz > 60 * 60) continue;
        const along = rx * tx + rz * tz, across = rx * tz - rz * tx;
        const theirs = (o.vx ?? 0) * tx + (o.vz ?? 0) * tz, drift = (o.vx ?? 0) * tz - (o.vz ?? 0) * tx;
        const closing = speed - theirs, lat = mine + across;
        if (Math.abs(along) < 6.5 && Math.abs(across) < 7) {
          // side by side: leave them their room and hold one's own, moving away if they lean over
          beside = true;
          const soon = lat + clamp(drift, -4, 4) * 0.35;
          if (across > 0) high = Math.min(high, soon - APART); else low = Math.max(low, soon + APART);
          if (Math.abs(across) < APART) shove -= Math.sign(across || 1) * (APART - Math.abs(across)) * 0.11;
          // nose to tail and not yet clear of each other: do not drive into them
          if (along > 2.5 && Math.abs(across) < 2.2) follow = Math.min(follow, Math.max(6, theirs + (along - 5) * 1.2));
        } else if (along > 0 && along < 12 + Math.max(0, closing) * 1.6) {
          if (Math.abs(lat - race[index] - offset) > APART && Math.abs(across) > 2.3) continue;
          // slower and in the way: take the side with room, the one nearer to where we are
          const left = lat + APART + 0.3, right = lat - APART - 0.3;
          const goLeft = left > ROAD + 0.8 ? false : right < -ROAD - 0.8 ? true : Math.abs(left - mine) < Math.abs(right - mine);
          want = goLeft ? Math.max(want, left) : Math.min(want, right);
          if (Math.abs(across) < 2.3 && closing > -1)
            follow = Math.min(follow, Math.max(theirs < 4 ? 7 : 6, theirs + Math.max(0, along - 6 / this.bold) * 0.9 * this.bold));
        } else if (along < 0 && along > -14 && theirs > speed + 2) {
          // being caught: no sudden moves across their path
          want = across > 0 ? Math.min(want, mine) : Math.max(want, mine);
        }
      }
      // squeezed between two: the middle of what is left, and no more throttle than them
      want = low > high ? (low + high) / 2 : clamp(want, low, high);
      // tight bends and slow corners leave less width to play with
      const tight = speeds[k] < 14 ? 2.6 : ROAD + 0.8;
      want = clamp(want, -tight, tight);
      const rate = beside ? 5 : 3;
      offset += clamp(want - race[k] - offset, -rate * dt, rate * dt);
      const side = clamp(race[k] + offset, -tight, tight);

      const [ax, az] = path[k], [bx, bz] = path[Math.max(0, k - 1)];
      const len = Math.hypot(ax - bx, az - bz) || 1;
      // positive offset = to the left of the route
      local.set(ax + (az - bz) / len * side - p.x, 0, az - (ax - bx) / len * side - p.z).applyQuaternion(inverse);
      const angle = Math.atan2(local.x, local.z);
      let target = speeds[Math.min(path.length - 1, index + 1 + Math.round(Math.abs(speed) * 0.15 / 4))] * pace;
      if (Math.abs(angle) > 0.45) target = Math.min(target, 15);
      target = Math.min(cap, follow, Math.max(9, target));

      // stuck against something: back out, and if that does not help ask to be put back
      this.lost = missed || best > 28 * 28 || stuck > 1;
      if (this.lost) { stuck = slow = backing = 0; }
      if (backing > 0) {
        backing -= dt;
        return { throttle: 0, brake: 1, steer: angle > 0 ? -1 : 1, handbrake: false };
      }
      slow = Math.abs(speed) < 2 ? slow + dt : 0;
      if (slow > 1.2) { slow = 0; backing = 0.9; stuck++; }
      if (speed > 8) stuck = 0;

      return {
        throttle: speed < target - 2 ? 1 : speed < target ? 0.55 : 0,
        brake: speed > target + 1.5 ? Math.min(1, (speed - target) / 5) : 0,
        steer: clamp(angle * 2.8 + shove, -1, 1),
        handbrake: false,
      };
    },
    /** Past the finish line: roll to a stop. */
    stop(car: Vehicle): Controls {
      return { throttle: 0, brake: car.speed > 2 ? 0.6 : 0, steer: 0, handbrake: car.speed <= 2 };
    },
  };
}

export interface Racer {
  car: Vehicle; driver: ReturnType<typeof createDriver>; run: Run; controls: Controls; temper: Temper; who: Persona;
  finished: number | null; resets: number;
}
const HOLD: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: true };

/** A field of computer drivers on the grid of a race, ahead of the player. */
/** `first`: the point of the route the front of the grid begins at (a room puts its players before it). */
export function createPack(race: Race, terrain: Terrain, cars: Vehicle[], random: () => number = Math.random, first = 2,
  cast: Persona[] = pickCast(cars.length, random)) {
  // who is how good today: 0 is the one out to win, the rest come further and further behind
  const ranks = cars.map((_, i) => [random(), i] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const track = createTracker(race.path);
  const spot = new Vector3();
  let tick = 0, driven = 0;
  const level = BOTS[botLevel()];
  let px = NaN, pz = 0, pvx = 0, pvz = 0;

  function place(car: Vehicle, index: number, side: number) {
    const k = Math.min(race.path.length - 2, Math.max(0, index));
    const [x, z] = race.path[k], [nx, nz] = race.path[k + 1];
    const yaw = Math.atan2(nx - x, nz - z);
    const ox = x + Math.cos(yaw) * side, oz = z - Math.sin(yaw) * side;
    car.reset(spot.set(ox, terrain.roadHeight(ox, oz) + 0.7, oz), yaw);
    return yaw;
  }

  const order = cars.map((_, i) => [random(), i] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const field = cars.map((car, i) => {
    const rank = ranks[i], temper: Temper = rank < 2 ? 'keen' : 'kind', slot = order[i], who = cast[i % cast.length];
    place(car, first + slot * 2, slot % 2 ? -3.1 : 3.1);
    // nobody is quite the same from one race to the next
    // never more than the tyres have: past that they only run wide
    const form = Math.min(0.99, (0.91 - 0.02 * rank + who.skill + (random() - 0.5) * 0.02) * level.skill);
    const driver = createDriver(race.path, planSpeeds(race.path, terrain, car.tune.gripFront, form), random);
    driver.wander = level.wander * who.wander;
    driver.bold = who.bold;
    return {
      car, temper, driver, who,
      run: startRun(race), controls: HOLD as Controls, finished: null as number | null, resets: 0, tipped: 0, last: -100, skip: 0,
      nerves: createNerves(temper, random, level.slips * who.slips), gap: 0, after: 0,
      strength: 1 - 0.025 * rank,
      // the race script (E. Jimenez, "The Pure Advantage"): where against the player it means to be, m,
      // near the start and at the finish
      early: 90 - 35 * rank,
      late: rank ? -30 * rank + (random() - 0.5) * 30 : level.aim[0] + random() * (level.aim[1] - level.aim[0]),
      // good and bad minutes: everybody's own slow wave
      wave: 6.283 / (60 + random() * 50), phase: random() * 6.283,
      own: { power: car.tune.power },
    };
  });

  return {
    racers: field,
    /** Remembers every driver, for the rewind. */
    save() {
      const kept = field.map(r => {
        const b = r.car.body;
        return { r, p: b.translation(), q: b.rotation(), v: b.linvel(), w: b.angvel(), run: { ...r.run }, finished: r.finished, after: r.after, index: r.driver.index, gap: r.gap };
      });
      const led = driven;
      return () => {
        for (const { r, p, q, v, w, run, finished, after, index, gap } of kept) {
          if (!field.includes(r)) continue;
          r.car.body.setTranslation(p, true); r.car.body.setRotation(q, true);
          r.car.body.setLinvel(v, true); r.car.body.setAngvel(w, true);
          r.car.roll(Math.hypot(v.x, v.z));
          Object.assign(r.run, run);
          Object.assign(r, { finished, after, gap, tipped: 0, last: -100, skip: 0 });
          r.driver.seek(index);
        }
        driven = led;
        track(px, pz, Math.floor(led / 4));
      };
    },
    /** One physics step, before the world moves on. */
    /** `people`: other players of a room, to be steered round like anybody. */
    step(dt: number, player: { x: number; z: number }, people: Neighbour[] = []) {
      // the drivers think 30 times a second; the cars are simulated every step like the player's
      const every = Math.round(1 / 30 / dt), think = tick++ % every === 0, span = dt * every;
      let seen: (Neighbour & { who: object | null })[] = [];
      if (think) {
        driven = track(player.x, player.z);
        const jumped = !(Math.hypot(player.x - px, player.z - pz) < 8);
        pvx = jumped ? 0 : pvx + ((player.x - px) / span - pvx) * 0.5;
        pvz = jumped ? 0 : pvz + ((player.z - pz) / span - pvz) * 0.5;
        px = player.x; pz = player.z;
        seen = [{ x: px, z: pz, vx: pvx, vz: pvz, who: null }, ...field.map(r => {
          const p = r.car.body.translation(), v = r.car.body.linvel();
          return { x: p.x, z: p.z, vx: v.x, vz: v.z, who: r };
        }), ...people.map(o => ({ ...o, who: null }))];
      }
      for (const r of field) {
        const p = r.car.body.translation(), q = r.car.body.rotation();
        if (think) {
          // how far ahead of the player this one is, in metres of route
          const at = r.driver.index * 4, lead = at - driven, done = driven / race.length;
          // Catching up and waiting: each drives to a place relative to the player that moves from `early`
          // to `late` as the race goes. Nothing near that place, then more with distance (N. Melder,
          // "A Rubber-Banding System", Game AI Pro ch. 42); off at the start
          let asked = 0;
          if (r.run.time > 12 && done > 0.05) {
            const off = lead - (r.early + (r.late - r.early) * clamp(done / 0.8, 0, 1));
            asked = Math.sign(off) * clamp((Math.abs(off) - SLACK) / (off > 0 ? AHEAD : BEHIND), 0, 1);
          }
          r.gap += clamp(asked - r.gap, -0.15 * span, 0.15 * span);
          const ahead = Math.max(0, r.gap);
          // near the finish less help: a late push of the player's counts
          const behind = Math.max(0, -r.gap) * (done > 0.85 ? 0.6 : 1);
          // first the driver eases off or tries harder; only past half of that does the engine change
          const nerve = Math.min(1, ahead * 2), heavy = Math.max(0, ahead * 2 - 1);
          const own = level.power * r.who.power * r.strength;
          let power = own * (1 - 0.25 * heavy + 0.15 * behind);
          // a car slowed to a crawl must still be able to get going
          if (Math.abs(r.car.speed) < 15) power = Math.max(power, own);
          // off the line everybody gives it all, so the player does not stroll into the lead
          const launch = clamp((20 - r.run.time) / 10, 0, 1);
          power += Math.max(0, level.launch + r.who.launch - power) * launch;
          r.car.tune.power = r.own.power * Math.min(1.12, power);
          const mood = 1 + 0.025 * Math.sin(r.run.time * r.wave + r.phase) + (done > 0.6 ? r.who.late : 0);
          const others = seen.filter(o => o.who !== r);
          if (r.run.countdown > 0) r.controls = HOLD;
          // past the finish: carry on a few seconds out of the way of those still racing, then stop
          else if (r.finished !== null) r.controls = (r.after += span) < 3 ? r.driver.drive(r.car, others, span, undefined, 0.7, 16) : r.driver.stop(r.car);
          else r.controls = r.driver.drive(r.car, others, span, race.gates[r.run.next].at / 4,
            r.nerves(lead, done, span) * mood * (1 - 0.14 * nerve + 0.06 * behind));
        }
        r.tipped = 1 - 2 * (q.x * q.x + q.z * q.z) < 0.35 ? r.tipped + dt : 0;
        if (r.driver.lost && r.finished === null || r.tipped > 1.5 || p.y < -60) {
          r.driver.lost = false;
          r.tipped = 0;
          r.resets++;
          // stuck twice in one place: something there is in the way, so it is put down beyond it
          r.skip = r.driver.index - r.last < 6 ? r.skip + 8 : 0;
          r.last = r.driver.index;
          // back on the road already rolling, and unsolid for a moment so it cannot land in anybody
          const yaw = place(r.car, r.driver.index + r.skip, 0);
          r.car.body.setLinvel({ x: Math.sin(yaw) * 12, y: 0, z: Math.cos(yaw) * 12 }, true);
          r.car.roll(12);
          r.car.ghost = 3;
        }
        r.car.step(dt, r.controls);
        if (r.finished === null && stepRun(r.run, p.x, p.z, dt) === 'finish') r.finished = r.run.time;
      }
    },
  };
}
