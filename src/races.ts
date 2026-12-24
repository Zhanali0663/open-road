// Races: what they are (data) and how one runs (pure logic, no screen or keyboard). Several racers
// could each hold their own run of the same race.
import { LANES, STREETS, lanePath } from './town.ts';
import { MAPS } from './maps.ts';
import type { CarClass } from './cars.ts';
import { buildOf, type CarSpec } from './cars.ts';
import type { Terrain } from './terrain.ts';

export type Point = [number, number];
export interface Gate { x: number; z: number; yaw: number; at: number; } // at = metres along the route
export interface Race {
  id: string; name: string; kind: string; class: CarClass; path: Point[]; gates: Gate[]; length: number;
  reward: number; gold: number;          // seconds for the gold bonus
  /** some races take only one sort of car */
  need?: Need;
}
export interface Need { name: string; fits(car: CarSpec): boolean; }
const FOUR: Need = { name: 'полный привод или внедорожник', fits: c => buildOf(c) === 'awd' || buildOf(c) === 'offroad' };
const REAR: Need = { name: 'задний привод', fits: c => c.rear === 1 };
/** Only a few: the rest of the career takes any car of the class. */
const NEEDS: Record<string, Need> = { 'b-lake': FOUR, 'a-rally': FOUR, 'a-ring': REAR };
/** Whether this car may start this race. */
export const allowed = (race: Race, car: CarSpec) => car.class === race.class && (!race.need || race.need.fits(car));

/** Evenly spaced points along a line. */
function even(points: Point[], step = 4): Point[] {
  const out: Point[] = [points[0]];
  let left = step;
  for (let i = 1; i < points.length; i++) {
    let [x, z] = points[i - 1];
    const [nx, nz] = points[i];
    let d = Math.hypot(nx - x, nz - z);
    while (d >= left) {
      x += (nx - x) / d * left; z += (nz - z) / d * left;
      out.push([x, z]);
      d -= left; left = step;
    }
    left -= d;
  }
  return out;
}

const PACE: Record<CarClass, number> = { C: 0.72, B: 0.86, A: 1, S: 1.16 };
const PAY: Record<CarClass, number> = { C: 0.5, B: 0.8, A: 1.2, S: 1.7 };

/** How long a race is at the least, m. */
const LONG: Record<CarClass, number> = { C: 2600, B: 3400, A: 4400, S: 5200 };
interface Road { points: Point[]; loop: boolean; }

/** Makes a short route longer: more laps of a circuit, or on along whichever road leads on. */
function extend(path: Point[], target: number, roads: Road[]): Point[] {
  const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  if ((path.length - 1) * 4 >= target * 0.85) return path;
  if (gap(path[0], path[path.length - 1]) < 60) {
    const out = [...path];
    for (let lap = 1; lap < 3 && (out.length - 1) * 4 < target * 0.85; lap++) out.push(...path.slice(1));
    return even(out);
  }
  let out = [...path];
  for (let joins = 0; joins < 8 && (out.length - 1) * 4 < target; joins++) {
    const end = out[out.length - 1], back = out[Math.max(0, out.length - 6)];
    const heading = Math.atan2(end[0] - back[0], end[1] - back[1]);
    let best: { road: Road; i: number; way: number; bend: number } | null = null;
    for (const road of roads) {
      const n = road.points.length;
      let i = 0;
      for (let k = 1; k < n; k++) if (gap(road.points[k], end) < gap(road.points[i], end)) i = k;
      if (gap(road.points[i], end) > 14) continue;
      for (const way of [1, -1]) {
        const at = (steps: number) => {
          const k = i + way * steps;
          return road.loop ? road.points[(k % n + n) % n] : road.points[k];
        };
        const near = at(5), far = at(30);
        // somewhere new to go, not back over the route just driven
        if (!near || !far || out.some(p => gap(p, far) < 20)) continue;
        const turn = Math.atan2(near[0] - end[0], near[1] - end[1]) - heading;
        const bend = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
        if (bend < 1.75 && (!best || bend < best.bend)) best = { road, i, way, bend };
      }
    }
    if (!best) break;
    const { road, i, way } = best, n = road.points.length;
    const more: Point[] = [];
    for (let k = 2; (out.length + more.length) * 4 < target && k < n; k++) {
      const j = i + way * k;
      if (!road.loop && (j < 0 || j >= n)) break;
      more.push(road.points[(j % n + n) % n]);
    }
    out = even([...out, ...more]);
  }
  return out;
}

/** `speed` is an A-class pace in m/s; each class gets its own gold time and prize. */
function race(cls: CarClass, id: string, name: string, kind: string, line: Point[], speed: number, starts: Point[], roads: Road[]): Race {
  // two races must not start on the same spot, or only one of them could be entered
  let path = even(line);
  while (path.length > 60 && starts.some(([x, z]) => Math.hypot(path[0][0] - x, path[0][1] - z) < 40)) path = path.slice(10);
  starts.push(path[0]);
  path = extend(path, id === 's-highway' ? 2000 : LONG[cls], roads);
  const length = (path.length - 1) * 4;
  const count = Math.max(3, Math.round(length / 160));
  const gates = Array.from({ length: count + 1 }, (_, i) => {
    const k = Math.min(path.length - 1, Math.round(i * (path.length - 1) / count));
    const [ax, az] = path[Math.max(0, k - 2)], [bx, bz] = path[Math.min(path.length - 1, k + 2)];
    return { x: path[k][0], z: path[k][1], yaw: Math.atan2(bx - ax, bz - az), at: k * 4 };
  });
  return { id, name, kind, class: cls, path, gates, length,
    reward: Math.round((2000 + length) * PAY[cls] / 100) * 100, gold: Math.round(length / (speed * PACE[cls]) * 1.03) };
}

export function createRaces(terrain: Terrain): Race[] {
  const starts: Point[] = [];
  const road = terrain.road.map(p => [p.x, p.z] as Point);
  const part = (from: number, to: number) => road.slice(Math.floor(road.length * from), Math.floor(road.length * to));
  const back = (line: Point[]) => [...line].reverse();
  const loop = [...part(0.01, 1), road[0]];
  const roads: Road[] = [{ points: even([...road, road[0]]).slice(0, -1), loop: true },
    ...LANES.map(l => ({ points: even(lanePath(l.points)), loop: false })),
    ...STREETS.map(([x0, z0, x1, z1]) => ({ points: even([[x0, z0], [x1, z1]]), loop: false }))];

  // A course is a chain of pieces of road. Points are named by their number in the road's list in town.ts
  // (for the main road, in maps.ts): where two roads meet they have a point in common.
  /** A country road from its point `a` to its point `b`, either way round. */
  const lane = (id: string, a: number, b: number): Point[] => {
    const points = LANES.find(l => l.id === id)!.points, line = lanePath(points);
    const at = (i: number) => points.slice(1, i + 1).reduce((sum, p, k) => sum + Math.ceil(Math.hypot(p[0] - points[k][0], p[1] - points[k][1]) / 3), 0);
    return a < b ? line.slice(at(a), at(b) + 1) : back(line.slice(at(b), at(a) + 1));
  };
  /** The main road from point `a` to point `b`: forwards (1) or backwards (-1) along the lap. */
  const main = (a: number, b: number, way: 1 | -1): Point[] => {
    const [i, j] = [a, b].map(k => terrain.nearestRoadIndex(...MAPS.town.road[k]));
    const n = road.length, steps = ((j - i) * way + n) % n;
    return Array.from({ length: steps + 1 }, (_, k) => road[(i + way * k + n) % n]);
  };
  const course = (...pieces: Point[][]) => pieces.flat();

  const races = [
    // class C: short and forgiving
    race('C', 'c-city', 'Первые шаги', 'Уличная', [[-180, -360], [180, -360], [180, -90], [-180, -90], [-180, -360]], 24, starts, roads),
    race('C', 'c-blocks', 'Дворы', 'Уличная', [[-360, 90], [-360, 360], [-90, 360], [-90, 180], [-360, 180]], 16, starts, roads),
    race('C', 'c-fields', 'Полевая дорожка', 'Ралли', course(lane('fields', 0, 3), lane('southwest', 2, 4)), 19, starts, roads),
    race('C', 'c-east', 'К фермам', 'Спринт', course(lane('farms', 0, 2), main(14, 15, 1), lane('orchard', 0, 2), main(18, 19, 1)), 29, starts, roads),
    race('C', 'c-hills', 'Южная грязь', 'Ралли', course(lane('hills', 0, 2), lane('knolls', 0, 3), lane('south', 5, 4)), 22, starts, roads),
    // class B
    race('B', 'b-centre', 'Сквозь центр', 'Уличная', [[-450, 180], [-180, 180], [-180, -180], [180, -180], [180, 270], [-90, 270], [-90, 360],
      [360, 360], [360, -270], [90, -270], [90, 90], [450, 90]], 25, starts, roads),
    race('B', 'b-villages', 'Три деревни', 'Спринт', course(lane('west', 5, 6), lane('millway', 2, 0), lane('north', 1, 0), [[0, 450], [270, 450]], lane('northgate', 0, 2), lane('meadow', 0, 3)), 29, starts, roads),
    race('B', 'b-forest', 'Западный лес', 'Ралли', course(lane('woods', 0, 3), lane('brook', 0, 2), main(6, 9, 1)), 25, starts, roads),
    race('B', 'b-lake', 'Вокруг озера', 'Ралли', course(lane('grove', 2, 3), lane('shore', 0, 3), lane('south', 3, 4), lane('lakeside', 3, 0)), 25, starts, roads),
    race('B', 'b-descent', 'Восточный спуск', 'Спринт', course(lane('lake', 0, 2), lane('descent', 0, 2), lane('ridge', 0, 3), lane('stairs', 5, 0), lane('dunes', 1, 0)), 27, starts, roads),
    // class A
    race('A', 'a-ring', 'Городское кольцо', 'Уличная', [[-180, -360], [360, -360], [360, 360], [-360, 360], [-360, -360], [-180, -360]], 30, starts, roads),
    race('A', 'a-loop', 'Кольцо долины', 'Кольцевая', loop, 38, starts, roads),
    race('A', 'a-south', 'Южное ожерелье', 'Спринт', course(lane('knolls', 0, 3), lane('south', 5, 3), lane('shore', 3, 0), lane('hills', 3, 2)), 31, starts, roads),
    race('A', 'a-north', 'Северный тракт', 'Спринт', course(lane('north', 0, 3), lane('highnorth', 0, 4), lane('pass', 18, 14)), 35, starts, roads),
    race('A', 'a-rally', 'Восточные холмы', 'Ралли', course(lane('dunes', 0, 2), lane('gully', 0, 5), lane('ridge', 6, 9), lane('wild', 2, 1),
      lane('pines', 0, 2), lane('south', 8, 7)), 25, starts, roads),
    // class S: long and fast
    race('S', 's-highway', 'Разгон на трассе', 'Дрэг', part(0.02, 0.09), 34, starts, roads),
    race('S', 's-loop', 'Большой круг наоборот', 'Кольцевая', back(loop), 40, starts, roads),
    race('S', 's-south', 'Ночной гонщик', 'Спринт', course(lane('southwest', 7, 3), lane('mesa', 6, 0)), 33, starts, roads),
    race('S', 's-west', 'Через всю долину', 'Спринт', course(lane('west', 7, 0), [[-450, 0], [-180, 0], [-180, 450], [0, 450], [0, 580]], lane('north', 0, 5)), 36, starts, roads),
    race('S', 's-dirt', 'Дикий север', 'Ралли', course(main(12, 9, -1), lane('meadow', 3, 0), lane('brook', 2, 0), lane('woods', 3, 0), lane('west', 6, 7)), 22, starts, roads),
    // out in the country
    race('C', 'c-farm', 'Хутора', 'Ралли', course(lane('wild', 3, 0), main(19, 18, -1), lane('orchard', 2, 0)), 23, starts, roads),
    race('C', 'c-meadow', 'Западные луга', 'Спринт', course(lane('westgate', 0, 2), lane('west', 2, 5)), 28, starts, roads),
    race('C', 'c-fields-back', 'Рощи и холмы', 'Ралли', course(lane('grovegate', 0, 2), lane('grove', 1, 3), lane('hills', 3, 1)), 22, starts, roads),
    race('C', 'c-quiet', 'Тропы плато', 'Ралли', course(lane('canyon', 4, 0), lane('mesa', 2, 3), lane('cliffs', 4, 2)), 22, starts, roads),
    race('B', 'b-gravel', 'Южный грейдер', 'Ралли', course(lane('wild', 0, 1), lane('pines', 0, 2), lane('south', 8, 7), lane('saddle', 3, 0), lane('hills', 1, 0)), 25, starts, roads),
    race('B', 'b-west', 'Вокруг плато', 'Спринт', course(lane('west', 1, 3), lane('mesa', 0, 3), lane('cliffs', 4, 0)), 28, starts, roads),
    race('B', 'b-woods-back', 'Подъём на вершину', 'Ралли', course(lane('summit', 6, 0), lane('pass', 14, 18)), 22, starts, roads),
    race('B', 'b-hamlets', 'Озёрное кольцо', 'Спринт', course(lane('lake', 0, 1), lane('lake', 9, 2)), 31, starts, roads),
    race('A', 'a-marathon', 'Долинный марафон', 'Спринт', course(lane('eastgate', 0, 3), main(14, 10, -1), lane('descent', 3, 0), lane('lake', 2, 0), lane('north', 4, 3)), 34, starts, roads),
    race('A', 'a-hills-back', 'Горный перевал', 'Ралли', lane('pass', 0, 21), 23, starts, roads),
    race('A', 'a-riverside', 'Вдоль реки', 'Спринт', course(main(18, 25, 1), lane('southgate', 2, 0), [[180, -450], [-450, -450]]), 35, starts, roads),
    race('A', 'a-gravel', 'Дальняя грязь', 'Ралли', course(lane('crosscut', 2, 0), lane('west', 1, 2), lane('fields', 0, 1), lane('cliffs', 0, 4),
      lane('mesa', 3, 5), lane('badlands', 0, 3), lane('south', 1, 0)), 23, starts, roads),
    race('S', 's-east', 'Восточная стрела', 'Спринт', course(main(6, 10, 1), lane('descent', 3, 2), lane('ridge', 0, 9)), 39, starts, roads),
    race('S', 's-north', 'Северный шторм', 'Спринт', course(lane('pass', 14, 18), lane('highnorth', 4, 0), lane('north', 3, 4), lane('lake', 0, 4)), 39, starts, roads),
    race('S', 's-villages', 'Сёла на скорости', 'Спринт', course(main(2, 6, 1), lane('meadow', 0, 3), main(9, 15, 1)), 37, starts, roads),
    race('S', 's-track', 'Южная стрела', 'Спринт', lane('south', 10, 2), 40, starts, roads),
    // the edges of the map and the newest roads; appended, so the order of the older races stays
    race('C', 'c-outback', 'Дальняя окраина', 'Ралли', course(lane('outback', 0, 3), lane('south', 9, 7)), 25, starts, roads),
    race('C', 'c-badlands', 'Бесплодные земли', 'Ралли', course(lane('badlands', 0, 3), lane('south', 1, 4), lane('lakeside', 3, 0)), 25, starts, roads),
    race('C', 'c-shore', 'Малое озеро', 'Ралли', course(lane('hollow', 0, 2), lane('hills', 2, 3), lane('shore', 0, 3), lane('south', 3, 5), lane('knolls', 3, 0)), 25, starts, roads),
    race('C', 'c-saddle', 'Седловина', 'Ралли', course(lane('south', 9, 7), lane('saddle', 3, 0), lane('hills', 1, 0)), 25, starts, roads),
    race('C', 'c-pond', 'Мельничный пруд', 'Спринт', course(lane('pond', 0, 2), lane('millway', 0, 2), lane('woods', 0, 3)), 26, starts, roads),
    race('C', 'c-meander', 'Речная петля', 'Спринт', course(lane('meander', 0, 2), lane('dunes', 0, 2), lane('gully', 0, 5)), 24, starts, roads),
    race('C', 'c-riverway', 'Северный берег', 'Спринт', course(lane('riverway', 0, 3), lane('lake', 8, 4)), 30, starts, roads),
    race('C', 'c-heights', 'Под хребтом', 'Ралли', course(lane('badlands', 3, 0), lane('canyon', 4, 0), lane('heights', 3, 1)), 23, starts, roads),
    race('B', 'b-farwest', 'Крайний запад', 'Ралли', course(lane('heights', 0, 3), lane('mesa', 2, 5), lane('badlands', 0, 3)), 26, starts, roads),
    race('B', 'b-farsouth', 'Южный предел', 'Спринт', lane('south', 0, 7), 33, starts, roads),
    race('B', 'b-eastedge', 'Восточная окраина', 'Ралли', course(lane('stairs', 0, 5), lane('ridge', 3, 8), lane('outback', 0, 3)), 26, starts, roads),
    race('B', 'b-biglake', 'Большое озеро', 'Кольцевая', lane('lake', 1, 9), 31, starts, roads),
    race('B', 'b-summit', 'Тропа к вершине', 'Ралли', course(lane('heights', 3, 0), lane('summit', 4, 0), lane('pass', 14, 18)), 23, starts, roads),
    race('B', 'b-gorge', 'Над ущельем', 'Спринт', course(main(18, 20, 1), lane('hills', 0, 1), lane('saddle', 0, 3), lane('south', 7, 9), lane('outback', 3, 0)), 27, starts, roads),
    race('B', 'b-riverway', 'Приозёрный тракт', 'Спринт', course(lane('highnorth', 4, 1), lane('riverway', 0, 3), lane('lake', 8, 9), lane('lake', 1, 2), lane('descent', 0, 3)), 32, starts, roads),
    race('B', 'b-grove', 'Юго-западные рощи', 'Ралли', course(lane('crosscut', 0, 2), lane('grove', 0, 3), lane('lakeside', 0, 3), lane('south', 4, 2)), 27, starts, roads),
    race('A', 'a-rim-south', 'Край карты: юг', 'Спринт', course(lane('badlands', 0, 3), lane('south', 1, 9)), 34, starts, roads),
    race('A', 'a-rim-east', 'Восточный кряж', 'Спринт', course(lane('south', 7, 9), lane('outback', 3, 0), lane('ridge', 8, 0), lane('descent', 2, 0)), 32, starts, roads),
    race('A', 'a-rim-west', 'Западный рубеж', 'Ралли', course(lane('mesa', 6, 2), lane('heights', 3, 0), lane('summit', 4, 0), lane('pass', 14, 18)), 27, starts, roads),
    race('A', 'a-wild', 'Глухомань', 'Ралли', course(lane('hollow', 0, 2), lane('knolls', 0, 3), lane('south', 5, 3), lane('shore', 3, 0), lane('grove', 3, 0), lane('crosscut', 2, 0)), 27, starts, roads),
    race('A', 'a-southring', 'Кольцо плато', 'Кольцевая', course(lane('mesa', 0, 6), lane('southwest', 3, 2), lane('fields', 3, 0), lane('west', 2, 3)), 30, starts, roads),
    race('A', 'a-polar', 'Дуга севера', 'Спринт', course(lane('riverway', 3, 0), lane('highnorth', 1, 4), lane('pass', 18, 14), lane('summit', 0, 6)), 28, starts, roads),
    race('A', 'a-outer-east', 'Овраги востока', 'Ралли', course(lane('wild', 0, 2), lane('ridge', 9, 6), lane('gully', 5, 0), lane('dunes', 2, 0), lane('meander', 2, 0)), 27, starts, roads),
    race('A', 'a-southwest', 'Юго-западный тракт', 'Спринт', lane('southwest', 0, 7), 35, starts, roads),
    race('S', 's-rim-south', 'Южная дуга', 'Спринт', course(lane('southwest', 2, 4), lane('south', 0, 9)), 40, starts, roads),
    race('S', 's-rim-east', 'Восточный предел', 'Спринт', course(lane('descent', 0, 2), lane('ridge', 0, 8), lane('outback', 0, 3), lane('south', 9, 6)), 36, starts, roads),
    race('S', 's-rim-north', 'Полярная трасса', 'Спринт', course(lane('lake', 2, 8), lane('riverway', 3, 0), lane('highnorth', 1, 4), lane('pass', 18, 14)), 37, starts, roads),
    race('S', 's-rim-west', 'Западный предел', 'Спринт', course(lane('summit', 6, 4), lane('heights', 0, 3), lane('mesa', 2, 6), lane('southwest', 3, 4), lane('south', 0, 2)), 33, starts, roads),
    race('S', 's-lakes', 'Вокруг северного озера', 'Спринт', course(lane('north', 0, 3), lane('highnorth', 0, 1), lane('riverway', 0, 3), lane('lake', 8, 9), lane('lake', 1, 0), lane('north', 4, 5)), 36, starts, roads),
    race('S', 's-grand-south', 'Большой южный тур', 'Ралли', course(lane('pines', 0, 2), lane('south', 8, 1), lane('badlands', 3, 0)), 32, starts, roads),
    race('S', 's-west-gates', 'Западные ворота', 'Спринт', course(lane('westgate', 0, 2), lane('west', 2, 3), lane('mesa', 0, 6), lane('southwest', 3, 0)), 37, starts, roads),
    race('S', 's-north-ring', 'Полярное кольцо', 'Кольцевая', course(lane('lake', 2, 8), lane('riverway', 3, 0), lane('highnorth', 1, 0), lane('north', 3, 4), lane('lake', 0, 2)), 37, starts, roads),
  ];
  for (const r of races) r.need = NEEDS[r.id];
  return races;
}

export interface Run { race: Race; next: number; time: number; countdown: number; }
export const startRun = (race: Race): Run => ({ race, next: 1, time: 0, countdown: 3 });

/** Advances a run by dt for a racer at (x, z). Returns what happened. */
export function stepRun(run: Run, x: number, z: number, dt: number): 'count' | 'go' | 'gate' | 'finish' | null {
  if (run.countdown > 0) {
    const was = Math.ceil(run.countdown);
    run.countdown -= dt;
    return run.countdown <= 0 ? 'go' : Math.ceil(run.countdown) !== was ? 'count' : null;
  }
  run.time += dt;
  const g = run.race.gates[run.next];
  if (Math.hypot(x - g.x, z - g.z) > 13) return null;
  return ++run.next === run.race.gates.length ? 'finish' : 'gate';
}

/** Money for a finished run: the prize, a quarter more for gold, a tenth for beating one's best. */
export function prize(run: Run, best: number | undefined) {
  const gold = run.time <= run.race.gold, record = !best || run.time < best;
  return { gold, record, money: Math.round(run.race.reward * (1 + (gold ? 0.25 : 0) + (record && best ? 0.1 : 0))) };
}
