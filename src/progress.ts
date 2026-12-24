// Levels, the wheel of prizes, upgrades, achievements and daily tasks. Pure data, no screen.
import { CARS, type CarSpec } from './cars.ts';
import { classOpen, passedIn, saveProfile, type Profile, type Stats } from './profile.ts';
export { classOpen, passedIn };

export const xpFor = (level: number) => 400 * (level - 1) ** 2;
export const money = (n: number) => (n > 1e8 ? '∞ $' : `${Math.round(n).toLocaleString('ru-RU')} $`);

export interface Goal { id: string; name: string; about: string; stat(p: Profile): number; goal: number; reward: number; }
const stat = (key: keyof Stats) => (p: Profile) => p.stats[key];
/** a row of rising goals for one figure */
const ladder = (id: string, name: string, about: (n: number) => string, read: (p: Profile) => number, steps: [number, number][]): Goal[] =>
  steps.map(([goal, reward], i) => ({ id: `${id}${i}`, name: `${name} ${['I', 'II', 'III', 'IV'][i]}`, about: about(goal), stat: read, goal, reward }));

export const ACHIEVEMENTS: Goal[] = [
  ...ladder('race', 'Гонщик', n => `Финишировать в гонках: ${n}`, stat('races'), [[1, 400], [10, 1200], [30, 4000], [100, 12000]]),
  ...ladder('win', 'Чемпион', n => `Побед: ${n}`, stat('wins'), [[1, 400], [10, 2400], [36, 10000]]),
  ...ladder('gold', 'Золото', n => `Золотых времён: ${n}`, stat('golds'), [[3, 800], [15, 4000], [36, 16000]]),
  ...ladder('drift', 'Дрифтер', n => `Очков дрифта всего: ${n}`, stat('drift'), [[2000, 400], [20000, 1600], [100000, 6000]]),
  ...ladder('chain', 'Комбо', n => `Одна цепочка трюков на ${n} очков`, stat('chain'), [[1000, 400], [5000, 1600], [20000, 6000]]),
  ...ladder('km', 'Путешественник', n => `Проехать ${n / 1000} км`, stat('distance'), [[10000, 400], [100000, 2400], [500000, 10000]]),
  ...ladder('speed', 'Скорость', n => `Разогнаться до ${n} км/ч`, stat('topSpeed'), [[130, 200], [180, 1000], [230, 4000]]),
  ...ladder('jump', 'Прыгун', n => `Прыгнуть на ${n} м`, stat('jump'), [[10, 200], [25, 1000], [45, 4000]]),
  ...ladder('near', 'На волоске', n => `Опасных обгонов: ${n}`, stat('nearMiss'), [[10, 400], [100, 2000]]),
  ...ladder('smash', 'Разрушитель', n => `Сбить предметов: ${n}`, stat('smashed'), [[25, 200], [250, 1200]]),
  ...ladder('star', 'Звездочёт', n => `Собрать звёзд: ${n}`, stat('stars'), [[3, 600], [10, 4000]]),
  ...ladder('barn', 'Искатель', n => `Найти машин в сараях: ${n}`, p => p.barns.length, [[1, 600], [6, 4000]]),
  ...ladder('garage', 'Коллекционер', n => `Машин в гараже: ${n}`, p => p.owned.length, [[3, 1200], [6, 6000], [11, 20000]]),
  ...ladder('tune', 'Механик', n => `Улучшений куплено: ${n}`, stat('upgrades'), [[3, 400], [12, 2400]]),
  ...ladder('level', 'Легенда', n => `Уровень водителя ${n}`, p => p.level, [[5, 1200], [15, 6000], [30, 24000]]),
];

interface Task { id: string; about: string; key: keyof Stats; goal: number; reward: number; }
const TASKS: Task[] = [
  { id: 'd-race', about: 'Финишируй в 3 гонках', key: 'races', goal: 3, reward: 1500 },
  { id: 'd-win', about: 'Выиграй гонку', key: 'wins', goal: 1, reward: 1250 },
  { id: 'd-drift', about: 'Набери 3000 очков дрифта', key: 'drift', goal: 3000, reward: 1000 },
  { id: 'd-km', about: 'Проедь 8 км', key: 'distance', goal: 8000, reward: 750 },
  { id: 'd-near', about: 'Сделай 10 опасных обгонов', key: 'nearMiss', goal: 10, reward: 1250 },
  { id: 'd-smash', about: 'Сбей 20 предметов', key: 'smashed', goal: 20, reward: 750 },
  { id: 'd-air', about: 'Пробудь в воздухе 5 секунд', key: 'air', goal: 5, reward: 1250 },
  { id: 'd-star', about: 'Собери 3 звезды', key: 'stars', goal: 3, reward: 1000 },
];
/** Three tasks that change every day, the same for everybody on that day. */
export function daily(p: Profile, date = new Date().toISOString().slice(0, 10)) {
  if (p.daily.date !== date) p.daily = { date, base: { ...p.stats }, claimed: [] };
  const day = Math.floor(Date.parse(date) / 86400000);
  return [0, 3, 6].map(step => {
    const t = TASKS[(day + step) % TASKS.length];
    return { ...t, now: Math.min(t.goal, p.stats[t.key] - (p.daily.base[t.key] ?? 0)), claimed: p.daily.claimed.includes(t.id) };
  });
}

/** A new level pays this much times its number. */
export const LEVEL_PAY = 150;
/** Pays out whatever has just been earned; returns what to tell the player. */
export function reward(p: Profile) {
  const news: string[] = [];
  while (p.xp >= xpFor(p.level + 1)) {
    p.level++;
    p.spins++;
    p.money += LEVEL_PAY * p.level;
    news.push(`Уровень ${p.level}! +${money(LEVEL_PAY * p.level)} и колесо призов`);
  }
  for (const a of ACHIEVEMENTS) if (!p.done.includes(a.id) && a.stat(p) >= a.goal) {
    p.done.push(a.id);
    p.money += a.reward;
    news.push(`Достижение «${a.name}» +${money(a.reward)}`);
  }
  for (const t of daily(p)) if (!t.claimed && t.now >= t.goal) {
    p.daily.claimed.push(t.id);
    p.money += t.reward;
    p.xp += 500;
    news.push(`Задание дня выполнено: ${t.about} +${money(t.reward)}`);
  }
  if (news.length) saveProfile(p);
  return news;
}

/** The money slots of the wheel in the order they stand on it; the seventh slot is «Машина». */
export const WHEEL: { money: number; share: number }[] = [
  { money: 300, share: 0.3 }, { money: 1500, share: 0.14 }, { money: 600, share: 0.27 },
  { money: 5000, share: 0.06 }, { money: 1000, share: 0.22 }, { money: 15000, share: 0.01 },
];
/** `slot` is where the wheel stops: 0-5 as in WHEEL, 6 for a car. */
export interface Prize { label: string; slot: number; money?: number; car?: CarSpec; }
/** One turn of the free wheel: money mostly, now and then a car. */
export function spin(p: Profile, random = Math.random): Prize | null {
  if (p.spins < 1) return null;
  p.spins--;
  p.stats.spins++;
  // the fast classes are only ever earned, and nothing comes from a class still closed
  const missing = CARS.filter(c => !p.owned.includes(c.id) && (c.class === 'C' || c.class === 'B') && classOpen(p, c.class));
  let prize: Prize;
  if (missing.length && random() < 0.04) {
    // cheaper cars come up much more often
    const weights = missing.map(c => 1 / (c.price + 5000));
    let pick = random() * weights.reduce((a, b) => a + b, 0);
    const car = missing.find((_, i) => (pick -= weights[i]) <= 0) ?? missing[0];
    p.owned.push(car.id);
    prize = { label: `Машина: ${car.name} (${car.class})`, slot: WHEEL.length, car };
  } else {
    let pick = random();
    const slot = Math.max(0, WHEEL.findIndex(w => (pick -= w.share) < 0)), sum = WHEEL[slot].money;
    p.money += sum;
    prize = { label: money(sum), slot, money: sum };
  }
  saveProfile(p);
  return prize;
}

export const UPGRADES = [
  { name: 'Двигатель', about: '+8% мощности' },
  { name: 'Шины', about: '+3% сцепления' },
  { name: 'Облегчение', about: '−5% веса' },
  { name: 'Тормоза', about: '+12% торможения' },
];
export const levelsOf = (p: Profile, id: string) => p.upgrades[id] ?? [0, 0, 0, 0];
export const upgradePrice = (car: CarSpec, level: number) => Math.round((1000 + car.price * 0.04) * (level + 1) / 100) * 100;
/** The car's table figures with its parts fitted. */
export const upgraded = (car: CarSpec, [engine, tyres, weight]: number[]): CarSpec =>
  ({ ...car, power: car.power * (1 + 0.08 * engine), grip: car.grip * (1 + 0.03 * tyres), mass: Math.round(car.mass * (1 - 0.05 * weight)) });

/** The career: one chapter per class, begun when the one before is done. */
export const CHAPTERS = [
  { cls: 'C', name: 'Новичок' }, { cls: 'B', name: 'Звезда города' },
  { cls: 'A', name: 'Мастер дорог' }, { cls: 'S', name: 'Легенда фестиваля' },
] as const;
/** The career is one line of races: chapter after chapter, inside a chapter in the order of the list. */
const ordered = new WeakMap<object, unknown[]>();         // asked for many times a frame: worked out once for each list
export function careerOrder<T extends { class: string }>(all: T[]): T[] {
  let list = ordered.get(all) as T[] | undefined;
  if (!list) ordered.set(all, list = CHAPTERS.flatMap(c => all.filter(r => r.class === c.cls)));
  return list;
}
/** The one race not yet passed that exists for the player; nothing when all are done. */
export const nextRace = <T extends { id: string; class: string }>(p: Profile, all: T[]) =>
  careerOrder(all).find(r => !(r.id in p.passed));
/** Stars for a place: three for the first, one for the third. */
export const starsFor = (place: number) => Math.max(0, 4 - place);
export const starsOf = (p: Profile) => Object.values(p.passed).reduce((sum, place) => sum + starsFor(place), 0);
/** Stars that open the race number `i` of the career (the first is 0). With three a race there are up to
 *  four to choose from, with two exactly one, with one some race has to be driven again, and better. */
export const starsNeeded = (i: number) => Math.max(0, 2 * i - 1);
const MOST_AHEAD = 4;
/** The races not yet passed that are there to choose from, all of the chapter the player is in. */
export function openAhead<T extends { id: string; class: string }>(p: Profile, all: T[]) {
  const line = careerOrder(all), first = nextRace(p, all);
  if (!first) return [] as T[];
  const stars = starsOf(p);
  return line.filter((r, i) => !(r.id in p.passed) && r.class === first.class && stars >= starsNeeded(i)).slice(0, MOST_AHEAD);
}
/** Whether a race exists at all for this player: passed ones and those open. The others are not shown anywhere. */
export const isRaceOpen = <T extends { id: string; class: string }>(p: Profile, race: T, all: T[]) =>
  !!p.cheat || race.id in p.passed || openAhead(p, all).some(r => r.id === race.id);
/** What finishing a chapter pays, and the whole career on top. */
export const CHAPTER_PAY = [3000, 6000, 12000, 40000], CHAMPION_PAY = 100000;
/** Records a finish; returns what it opened or completed. */
export function passRace(p: Profile, id: string, cls: string, place: number, inChapter: number) {
  if (place > 3) return [];
  const news: string[] = [], first = !(id in p.passed);
  p.passed[id] = Math.min(place, p.passed[id] ?? 9);
  if (!first) return news;
  const i = CHAPTERS.findIndex(c => c.cls === cls), done = passedIn(p, cls);
  // races may be added to a chapter later: its bonus is still paid only once
  if (done >= inChapter && !p.chapters.includes(cls)) {
    const sum = CHAPTER_PAY[i];
    p.chapters.push(cls);
    p.money += sum; p.spins += 2;
    news.push(`Этап «${CHAPTERS[i].name}» пройден целиком! +${money(sum)} и 2 колеса призов`);
    if (i < CHAPTERS.length - 1) news.push(`Открыт этап «${CHAPTERS[i + 1].name}»!`);
  }
  if (!p.chapters.includes('champion') && CHAPTERS.every(c => passedIn(p, c.cls) >= inChapter)) {
    p.chapters.push('champion');
    p.money += CHAMPION_PAY;
    news.push(`Вы чемпион фестиваля Open Road! +${money(CHAMPION_PAY)}`);
  }
  return news;
}
