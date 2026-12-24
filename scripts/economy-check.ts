// The money of a whole career: what every chapter brings, and how long the next class has to be saved for.
// Run: node scripts/economy-check.ts
import { Terrain } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createRaces } from '../src/races.ts';
import { CARS, CLASSES, carById, type CarClass } from '../src/cars.ts';
import { loadProfile, takeCar, classOpen, passedIn, chaptersDone, CHAPTER_RACES } from '../src/profile.ts';
import { careerOrder, daily, passRace, reward, upgradePrice, WHEEL } from '../src/progress.ts';

let bad = 0;
const check = (ok: boolean, what: string) => { if (!ok) { bad++; console.log('BAD', what); } };
const usd = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} $`;
const races = createRaces(new Terrain(MAPS.town)), order = careerOrder(races);

// --- the garage ---
const RANGE: Record<CarClass, [number, number]> = { C: [0, 30000], B: [40000, 90000], A: [120000, 240000], S: [240000, 900000] };
for (const cls of CLASSES) {
  const cars = CARS.filter(c => c.class === cls), rivals = cars.filter(c => !c.solo);
  console.log(`${cls}: ${cars.length} cars, ${rivals.length} for rivals · ${cars.map(c => `${c.id} ${c.price / 1000}k`).join(', ')}`);
  check(rivals.length >= 4, `${cls}: too few rivals`);
  check(cars.every((c, i) => c.price >= RANGE[cls][0] && c.price <= RANGE[cls][1] && (!i || c.price > cars[i - 1].price)), `${cls}: prices`);
  check(races.filter(r => r.class === cls).length === CHAPTER_RACES, `${cls}: CHAPTER_RACES is out of date`);
}
check(Math.abs(WHEEL.reduce((sum, w) => sum + w.share, 0) - 1) < 1e-9, 'the shares of the wheel');

// --- a player who wins every race; everything below is a guess at an ordinary one ---
const GOLD = 0.5, CLEAN = 0.5;                      // share of races won with a gold time, and without a crash
const PRIZE = (1 + 0.25 * GOLD) * (1 + 0.25 * CLEAN);
const STUNTS = 100, STUNT_XP = 250;                 // from stunt chains, for each race and the drive to it
const FINDS = 3 * 300 + 4 * 400 + 5 * 100 + 10 * 60; // in each chapter: stars, zone stars, cameras, boards
const TASK_EVERY = 4;                               // races for one task of the day
const TOP: Record<CarClass, number> = { C: 170, B: 210, A: 215, S: 260 };
const days = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
const p = loadProfile();
const task = days.flatMap(d => daily(structuredClone(p), d)).reduce((sum, t) => sum + t.reward, 0) / (days.length * 3);
const turn = WHEEL.reduce((sum, w) => sum + w.money * w.share, 0);
console.log(`\na win pays ×${PRIZE.toFixed(2)} on average · a task ${usd(task)} · a turn of the wheel ${usd(turn)}`);

const income = { races: 0, rest: 0 };
const others = (sum: number) => { p.money += sum; income.rest += sum; };
/** Achievements, levels and the wheel; the tasks of the day are counted apart, as they change with the date. */
function settle() {
  const had = p.money, today = daily(p);
  p.daily.claimed = today.map(t => t.id);
  reward(p);
  p.money += p.spins * turn;
  p.spins = 0;
  income.rest += p.money - had;
}
function win(prize: number, metres: number, cls: CarClass) {
  const s = p.stats;
  p.money += prize * PRIZE; income.races += prize * PRIZE;
  s.races++; s.wins++; s.golds = Math.floor(Object.keys(p.passed).length * GOLD);
  s.distance += metres + 1500; s.topSpeed = Math.max(s.topSpeed, TOP[cls]);
  s.drift += 300; s.nearMiss += 2; s.smashed += 4; s.chain = Math.max(s.chain, 150 * s.races); s.jump = Math.min(30, 8 + s.races);
  p.xp += 900 + STUNT_XP;
  others(STUNTS + task / TASK_EVERY);
}
/** One level of every part for the car being driven. */
const parts = () => { p.upgrades[p.car] = [1, 1, 1, 1]; p.stats.upgrades += 4; p.money -= 4 * upgradePrice(carById(p.car), 0); };

const EXTRA: Partial<Record<CarClass, [number, number]>> = { B: [0, 0], A: [1, 6], S: [2, 8] };
let total = 0;
for (const [i, cls] of CLASSES.entries()) {
  const own = order.filter(r => r.class === cls), next = CLASSES[i + 1] as CarClass | undefined;
  const goal = next && CARS.filter(c => c.class === next && c.price).sort((a, b) => a.price - b.price)[0];
  income.races = income.rest = 0;
  const before = p.money;
  // after a few races come better parts, and in class C a better car than the free one
  let spent = 0, when = 0;
  if (goal) check(!classOpen(p, next!) && !takeCar({ ...p, money: 1e9, owned: [...p.owned] }, goal.id), `${next} is on sale too early`);
  for (const [k, race] of own.entries()) {
    win(race.reward, race.length, cls);
    const had = p.money;
    passRace(p, race.id, cls, 1, own.length);
    income.rest += p.money - had;
    if (k % 6 === 1) { p.stars.push(p.stars.length); p.stats.stars++; p.xp += 500; others(FINDS / 3); }
    settle();
    if (k === 5) { const was = p.money; if (cls === 'C') takeCar(p, 'minivan'); parts(); spent = was - p.money; }
    check(p.money >= 0, `${cls}: in debt`);
    if (goal && !when && p.money >= goal.price) when = k + 1;
  }
  total += income.races + income.rest;
  console.log(`\n${cls}: began with ${usd(before)} · prizes ${usd(income.races)} · the rest ${usd(income.rest)} (bonus, achievements, levels, wheel, finds) · level ${p.level}`);
  if (!goal || !next) { console.log(`   ended with ${usd(p.money)}`); break; }
  check(classOpen(p, next), `${next} is not on sale after ${cls}`);
  let extra = 0;
  const ended = p.money, usual = own.reduce((sum, r) => sum + r.reward, 0) / own.length, metres = own.reduce((sum, r) => sum + r.length, 0) / own.length;
  while (p.money < goal.price && extra < 500) { win(usual, metres, cls); settle(); extra++; }
  console.log(`   ended with ${usd(ended)}${spent ? ` after ${usd(spent)} for ${cls === 'C' ? 'a car and ' : ''}parts` : ''} · cheapest ${next}: ${goal.id} ${usd(goal.price)} · ${when ? `enough after race ${when} of ${own.length}` : `extra races needed: ${extra}`}`);
  const [least, most] = EXTRA[next]!;
  check(extra >= least && extra <= most && (!when || when >= own.length - 3), `the way to class ${next}: wanted ${least}-${most} extra races`);
  check(takeCar(p, goal.id), `${goal.id} cannot be bought`);
  console.log(`   bought; left ${usd(p.money)}`);
}
console.log(`\nthe whole career by its races: ${usd(total)} · all cars together cost ${usd(CARS.reduce((sum, c) => sum + c.price, 0))}`);

// --- a chapter that has grown is finished again: no second bonus ---
{
  const q = structuredClone(p), had = q.money;
  delete q.passed['c-city'];
  passRace(q, 'c-city', 'C', 1, CHAPTER_RACES);
  check(q.money === had, 'a chapter bonus was paid twice');
  const old = structuredClone(p);
  check(chaptersDone(old).length === 5, 'an old save with everything done');
  for (const r of races) if (r.class !== 'C') delete old.passed[r.id];
  check(chaptersDone(old).join() === 'C' && passedIn(old, 'C') === CHAPTER_RACES, 'an old save after the first chapter');
}
console.log(bad ? `${bad} bad` : 'all fine');
process.exitCode = bad ? 1 : 0;
