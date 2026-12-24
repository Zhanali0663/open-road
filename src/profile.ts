// What belongs to one player, as plain data: easy to save now and to send over a network later.
import { CARS, CLASSES, START_MONEY, carById, type CarClass, type CarSpec } from './cars.ts';

export interface Stats {
  drift: number; distance: number; topSpeed: number; air: number; jump: number; nearMiss: number; smashed: number;
  chain: number; races: number; wins: number; golds: number; stars: number; spins: number; upgrades: number;
}
export interface Profile {
  money: number; car: string; owned: string[]; best: Record<string, number>;
  /** races finished in the first three, with the best place taken */
  passed: Record<string, number>;
  xp: number; level: number; spins: number; stats: Stats; done: string[];
  daily: { date: string; base: Partial<Stats>; claimed: string[] };
  upgrades: Record<string, number[]>; paint: Record<string, number>;
  stars: number[]; barns: number[]; zones: Record<string, { best: number; stars: number }>;
  /** While the developer code is on: the save as it was before, to be put back. */
  cheat: string | null;
  /** Which set of race routes the records in `best` were driven on. */
  routes?: number;
  /** Which car list `owned` belongs to: 2 = one car for each model. */
  cars?: number;
  /** Chapters whose bonus has been paid, by class, and 'champion' for the whole career: never paid again. */
  chapters: string[];
}

const KEY = 'openroad.profile';
const fresh = (): Profile => ({
  money: START_MONEY, car: CARS[0].id, owned: [CARS[0].id], best: {}, passed: {}, xp: 0, level: 1, spins: 1,
  stats: { drift: 0, distance: 0, topSpeed: 0, air: 0, jump: 0, nearMiss: 0, smashed: 0, chain: 0, races: 0, wins: 0, golds: 0, stars: 0, spins: 0, upgrades: 0 },
  done: [], daily: { date: '', base: {}, claimed: [] }, upgrades: {}, paint: {}, stars: [], barns: [], zones: {}, cheat: null, chapters: [],
});
let current: Profile | null = null;

// The cars of the old list, by the model they wore, with what they cost then.
const OLD: Record<string, string> = {
  compact: 'compact-car:0 microcar:4000 1960s-compact-car:7000 atomic-age-car:14000',
  minivan: '1960s-microbus:9000',
  pickup: '1950s-pickup-truck:11000 lowrider:60000',
  hatchback: 'tuk-tuk:3000 1980s-hatchback:22000 1990s-hatchback:26000 1970s-hatchback:19000 hatchback:50000',
  sedan: 'taxi:18000 1990s-police-car:30000 1970s-sedan:21000 sedan:48000 classic-car:65000 1980s-sedan:45000',
  wagon: '1990s-taxi:17000 1980s-station-wagon:23000 1990s-station-wagon:27000 station-wagon:33000 police-car:75000',
  offroad: '1990s-off-roader:36000 1990s-sedan:47000',
  coupe: '1970s-coupe:52000 1960s-convertible:55000 1950s-roadster:58000 electric-car:70000 coupe:130000 convertible:140000 rally-car:220000',
  suv: 'suv:62000 1990s-suv:49000',
  sport: '1960s-sports-car:160000 1980s-sports-car:175000 muscle-car:180000 1990s-sports-car:200000 sports-car:260000 race-car:320000',
};
/** Turns a save of the old list into one of the new: every model owned stays owned (with its paint and
 *  parts), and half the price of the extra cars of the same model is paid back, 150 000 $ at most. */
export function migrate(p: Profile) {
  if (p.cars === 2) return;
  // a save that lost its number may hold cars of the new list already
  const former = new Set(Object.values(OLD).flatMap(list => list.split(' ').map(s => s.split(':')[0])));
  const kept = new Set<string>(p.owned.filter(id => !former.has(id) && CARS.some(c => c.id === id))), paint: Profile['paint'] = {}, upgrades: Profile['upgrades'] = {};
  let back = 0, car = p.car;
  for (const [body, list] of Object.entries(OLD)) {
    const had = list.split(' ').map(s => s.split(':')).filter(([id]) => p.owned.includes(id));
    if (!had.length) continue;
    kept.add(body);
    const prices = had.map(([, price]) => Number(price)).sort((a, b) => b - a);
    back += prices.slice(1).reduce((a, b) => a + b / 2, 0);
    for (const [id] of had) {
      if (p.paint[id] !== undefined && (paint[body] === undefined || id === p.car)) paint[body] = p.paint[id];
      p.upgrades[id]?.forEach((level, i) => { (upgrades[body] ??= [0, 0, 0, 0])[i] = Math.max(upgrades[body][i], level); });
    }
    if (had.some(([id]) => id === p.car)) car = body;
  }
  Object.assign(p, { owned: [...kept], car, paint, upgrades, cars: 2 });
  p.money += Math.min(150000, Math.round(back));
}

/** How many races each chapter of the career holds. */
export const CHAPTER_RACES = 17;
export const passedIn = (p: Profile, cls: string) => Object.keys(p.passed).filter(id => id.startsWith(`${cls.toLowerCase()}-`)).length;
/** For a save from before the paid chapters were written down: works out which they must have been. */
export function chaptersDone(p: Profile): string[] {
  // a chapter held nine races before the newest were added: whoever went on to a later one had done those
  const done: string[] = CLASSES.filter((cls, i) => passedIn(p, cls) >= CHAPTER_RACES
    || (passedIn(p, cls) >= 9 && CLASSES.slice(i + 1).some(later => passedIn(p, later) > 0)));
  return CLASSES.every(cls => passedIn(p, cls) >= CHAPTER_RACES) ? [...done, 'champion'] : done;
}
/** Whether cars of a class are on sale: the chapter of the class before has to be done. */
export function classOpen(p: Profile, cls: CarClass) {
  const before = CLASSES[CLASSES.indexOf(cls) - 1];
  return !!p.cheat || !before || p.chapters.includes(before) || passedIn(p, before) >= CHAPTER_RACES;
}

/** Makes a save whole: whatever is missing or of the wrong kind is taken from a new profile. */
export function mend(saved: unknown): Profile {
  const p = fresh(), from = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const box = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const figure = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  /** the entries of a table that are of the right kind */
  const table = (v: unknown, good: (x: unknown) => boolean) => Object.fromEntries(Object.entries(box(v) ? v : {}).filter(([, x]) => good(x)));
  const list = (v: unknown, kind: string) => [...new Set(Array.isArray(v) ? v.filter(x => typeof x === kind) : [])];
  for (const key of ['money', 'xp', 'level', 'spins'] as const) if (figure(from[key])) p[key] = Math.max(key === 'level' ? 1 : 0, from[key]);
  if (typeof from.car === 'string') p.car = from.car;
  if (list(from.owned, 'string').length) p.owned = list(from.owned, 'string') as string[];
  for (const key of ['best', 'passed', 'paint'] as const) p[key] = table(from[key], figure) as Record<string, number>;
  Object.assign(p.stats, table(from.stats, figure));
  p.done = list(from.done, 'string') as string[];
  p.chapters = list(from.chapters, 'string') as string[];
  p.stars = list(from.stars, 'number') as number[];
  p.barns = list(from.barns, 'number') as number[];
  if (box(from.daily) && typeof from.daily.date === 'string')
    p.daily = { date: from.daily.date, base: table(from.daily.base, figure), claimed: list(from.daily.claimed, 'string') as string[] };
  // parts are bought from none to three
  p.upgrades = Object.fromEntries(Object.entries(table(from.upgrades, Array.isArray))
    .map(([id, v]) => [id, [0, 1, 2, 3].map(i => Math.max(0, Math.min(3, Math.round(Number((v as unknown[])[i])) || 0)))]));
  p.zones = table(from.zones, v => box(v) && figure(v.best) && figure(v.stars)) as Profile['zones'];
  if (figure(from.routes)) p.routes = from.routes;
  if (figure(from.cars)) p.cars = from.cars;
  // what a newer version may have added is not lost
  for (const key in from) if (!(key in p) && key !== 'routes' && key !== 'cars') (p as unknown as Record<string, unknown>)[key] = from[key];
  try { if (typeof from.cheat === 'string' && box(JSON.parse(from.cheat))) p.cheat = from.cheat; } catch { /* the code was not on */ }
  return p;
}

/** The one profile of this page: everybody who asks gets the same object. */
export function loadProfile(): Profile {
  if (current) return current;
  let saved: Partial<Profile> | null = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* broken save: start again */ }
  const p = mend(saved), old = !Array.isArray(saved?.chapters);
  // endless money without the way back would stay for ever
  if (!p.cheat && p.money >= ENDLESS) p.money = START_MONEY;
  if (Array.isArray(saved?.owned)) migrate(p);
  p.cars = 2;
  // races driven before the career existed count as passed
  p.stars = p.stars.filter(i => i < 10);
  for (const id of Object.keys(p.best)) p.passed[id] ??= 3;
  if (old) p.chapters = chaptersDone(p);
  if (p.routes !== 3) { p.best = {}; p.routes = 3; }
  // the first car is everybody's
  // the buses and service vehicles are out of the garage: whoever bought one gets the price back
  for (const [id, price] of Object.entries({ schoolbus: 16000, garbage: 20000, citybus: 25000, roadservice: 74000, firetruck: 78000, towtruck: 170000, ambulance: 180000,
    // the old-fashioned boxes, gone for modern cars
    ukrainer: 4000, colby: 16000, sialia: 28000, chapman: 29000, ute: 66000, fairheaven: 68000 }))
    if (p.owned.includes(id)) { p.owned = p.owned.filter(o => o !== id); p.money += price; }
  if (!p.owned.includes(CARS[0].id)) p.owned.unshift(CARS[0].id);
  if (!CARS.some(c => c.id === p.car) || !owns(p, carById(p.car))) p.car = CARS[0].id;
  return current = p;
}
let wiped = false;
/** Forgets everything earned. Settings stay; the page must be loaded again afterwards. */
export function resetProgress() {
  wiped = true;       // what is still in memory must not be written back on the way out
  for (const key of Object.keys(localStorage))
    if (key === KEY || key.startsWith('openroad.trap') || key.startsWith('openroad.ghost.')) localStorage.removeItem(key);
}
// the game open in a second tab must not write the old progress back
globalThis.addEventListener?.('storage', e => {
  if (e.key === KEY && e.newValue === null) { wiped = true; location.reload(); }
});
export function saveProfile(p: Profile) {
  if (wiped) return;
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* kept for this visit only */ }
}
export const owns = (p: Profile, car: CarSpec) => !!p.cheat || p.owned.includes(car.id);
/** Switches to a car, buying it first if need be. False when the class is still closed or there is not enough money. */
export function takeCar(p: Profile, id: string) {
  const car = carById(id);
  if (!owns(p, car)) {
    if (!classOpen(p, car.class) || p.money < car.price) return false;
    p.money -= car.price;
    p.owned.push(car.id);
  }
  p.car = car.id;
  saveProfile(p);
  return true;
}
export const ENDLESS = 1_000_000_000;
/** The developer code: on gives everything, off puts the save back exactly as it was. */
export function toggleCheat(p: Profile) {
  if (p.cheat) {
    const raw = JSON.parse(p.cheat), before = mend(raw);
    Object.assign(p, before, { cheat: null, cars: before.cars });
    if (!Array.isArray(raw.chapters)) p.chapters = chaptersDone(p);
    migrate(p);
  }
  else {
    p.cheat = JSON.stringify(p);
    p.money = ENDLESS;
  }
  saveProfile(p);
  return !!p.cheat;
}
