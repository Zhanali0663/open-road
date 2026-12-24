// «Вышибала», the battle royale over the whole map: its rules as plain figures. No screen here.
// Everybody starts in the weakest car; better ones wait in purple smoke or are won in duels; the safe circle
// closes; the last few race for one far point. One side (single player, or the maker of the room) keeps the
// Match; everybody else only reads it.
import type { Point } from './races.ts';
import { SITES } from './town.ts';

/** What the authority says about a running match. Short names: it travels inside a room message. */
export interface Match {
  i: number;              // which match
  s: number;              // seed: circles, cars in the smoke and the names of the bots come from it
  t: number;              // s since the start; below 0 is the choosing of a place and the countdown
  u: number[];            // the players, by their room numbers; they come first
  n: number;              // how many bots follow them
  h: number[];            // patience left outside the circle, 100 … 0, players only
  v: number[];            // the car of everyone: its number in ROSTER
  k: number[];            // duels won
  o: number[];            // who is out, first one first
  p: number;              // smokes of this stage already emptied, one bit each
  d: number[][];          // duels with players in them: a, b, x, z
  b: string;              // bots: where they are, see pack()
  f?: number[];           // the last race: x, z of its finish
  w?: number;             // the winner, once there is one
  g?: Record<number, number>;   // cars won in duels, waiting for their winner's yes or no
}
/** The match as it travels in a room message: every figure as short as it may be. */
export const told = (m: Match, bots: { x: number; z: number; yaw: number; speed: number }[]): Match =>
  ({ ...m, t: Math.round(m.t * 10) / 10, h: m.h.map(Math.round), d: m.d.map(d => d.map(Math.round)), b: pack(bots) });
/** What one player asks of the authority: a duel with number c, or to be taken out (q). */
/** … or to take the car of smoke t, or to say yes (g 1) or no (g 0) to a car won. */
export interface Blows { i: number; c?: number; q?: number; t?: number; g?: number; }

/** Cars by level, weakest first: by how fast they get along real roads (scripts/royale-test.ts drive), not by price. */
export const LADDER = [['compact', 'olympic95'], ['hatchback', 'compact07', 'kiri86', 'tiara83'],
  ['saloon', 'taxi', 'lolita91', 'murphy92', 'minivan', 'illinois90'], ['sedan', 'wagon', 'pickup', 'ace', 'kiri94', 'conquer89'],
  ['offroad', 'suv', 'kiri10', 'urban', 'libeccio', 'phoenix93', 'trinity03'], ['coupe', 'police', 'milano', 'sigil', 'asti'],
  ['azura', 'phoenix', 'tozzo', 'thunderbolt', 'exterminator00'], ['sport', 'granturismo', 'apx', 'nfr', 'jdm99'],
  ['jaguar', 'veloce', 'stinger', 'saba'], ['aero', 'concept']];
export const ROSTER = LADDER.flat();
const LEVELS = LADDER.flatMap((list, i) => list.map(() => i + 1));
export const levelOf = (car: number) => LEVELS[car] ?? 1;
export const carOfLevel = (level: number, random: () => number) => {
  const list = LADDER[Math.max(0, Math.min(LADDER.length, level) - 1)];
  return ROSTER.indexOf(list[Math.floor(random() * list.length)]);
};

export const PICK = 7, READY = 4;         // s to choose a place on the map; the last of them stand ready
export const OUTSIDE = 20;                 // s of patience outside the circle
export const GOAL = 18, SMOKE = 9;         // m: how near counts as there
/** s, radius: the circle waits, then closes, again and again */
const STAGES: [number, number][] = [[0, 3400], [55, 3400], [120, 2100], [150, 2100], [200, 1200], [225, 1200], [270, 650], [290, 650], [325, 320]];
export const LAST = 335;                   // s after which the last race begins, however many are left
export const FEW = 4;                      // … or as soon as no more than this many are left

export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Circle { x: number; z: number; r: number; at: number; }
/** All circles of a match. Each lies wholly inside the one before, round a spot on a road. */
export function circlesOf(seed: number, spots: Point[]): Circle[] {
  const random = seeded(seed ^ 0x5a17);
  const circles: Circle[] = [{ x: 0, z: 0, r: STAGES[0][1], at: 0 }];
  for (let i = 1; i < STAGES.length; i++) {
    // no two matches close alike: each moment and each size differ somewhat
    const last = circles[i - 1], same = STAGES[i][1] === STAGES[i - 1][1];
    const at = STAGES[i][0] + Math.round((random() - 0.5) * 24);
    const r = same ? last.r : Math.round(STAGES[i][1] * (0.82 + random() * 0.36));
    if (same) { circles.push({ ...last, at }); continue; }
    const inside = spots.filter(([x, z]) => Math.hypot(x - last.x, z - last.z) < last.r - r);
    const [x, z] = inside.length ? inside[Math.floor(random() * inside.length)] : [last.x, last.z];
    circles.push({ x, z, r, at });
  }
  return circles;
}
/** The safe circle at a moment, the one it is closing to, and how long until it next moves (or stops). */
export function zoneAt(circles: Circle[], t: number) {
  let i = 0;
  while (i < circles.length - 1 && t >= circles[i + 1].at) i++;
  const from = circles[i], to = circles[Math.min(i + 1, circles.length - 1)], end = i === circles.length - 1;
  const f = end ? 0 : Math.max(0, t - from.at) / (to.at - from.at);
  const now = { x: from.x + (to.x - from.x) * f, z: from.z + (to.z - from.z) * f, r: from.r + (to.r - from.r) * f };
  const closing = from.r !== to.r;       // only then is it known where to
  const next = closing ? to : circles.slice(i + 1).find(c => c.r < from.r) ?? from;
  return { now, next, closing, left: end ? Math.max(0, LAST - t) : Math.max(0, to.at - t), stage: i >> 1 };
}

export interface Drop { x: number; z: number; car: number; }
/** The cars standing in purple smoke during one stage: on roads, inside the circle to come. */
export function dropsOf(seed: number, stage: number, circle: Circle, spots: Point[]): Drop[] {
  const random = seeded(seed ^ (0x71c3 + stage * 7919)), out: Drop[] = [];
  const inside = spots.filter(([x, z]) => Math.hypot(x - circle.x, z - circle.z) < circle.r * 0.95);
  const many = [26, 18, 13, 9, 6][stage] ?? 6, apart = circle.r / Math.sqrt(many) * 0.8;
  // some wait at the places of the map (town.ts, SITES): there is a reason to know them, and to meet there
  const places = SITES.flatMap(s => {
    const near = inside.filter(([x, z]) => Math.hypot(x - s.x, z - s.z) < 75);
    return near.length && random() < 0.6 ? [near.reduce((a, b) => (Math.hypot(a[0] - s.x, a[1] - s.z) < Math.hypot(b[0] - s.x, b[1] - s.z) ? a : b))] : [];
  });
  for (let tries = 0; tries < 400 && out.length < many && inside.length; tries++) {
    const [x, z] = tries < places.length ? places[tries] : inside[Math.floor(random() * inside.length)];
    if (out.some(d => Math.hypot(d.x - x, d.z - z) < apart * (1 - tries / 500))) continue;
    // later stages hide better cars; now and then something far better
    const level = ([2, 4, 5, 7, 8][stage] ?? 8) + Math.floor(random() * 2.4) + (random() < 0.12 ? 2 : 0);
    out.push({ x, z, car: carOfLevel(level, random) });
  }
  return out;
}

const NAMES = ['Гром', 'Рысь', 'Лихач', 'Туман', 'Шторм', 'Кобра', 'Метель', 'Барс', 'Искра', 'Вихрь', 'Беркут', 'Дымок', 'Комета', 'Волк', 'Ястреб', 'Пуля', 'Стриж', 'Фара', 'Кедр', 'Сокол'];
export const nameOfBot = (seed: number, i: number) => NAMES[(seed + i * 7) % NAMES.length];

// one bot is eight characters: x and z in metres (three each, base 36), heading and speed (one each)
const HALF = 3200;
const code = (n: number, width: number) => Math.max(0, Math.min(36 ** width - 1, Math.round(n))).toString(36).padStart(width, '0');
export const pack = (bots: { x: number; z: number; yaw: number; speed: number }[]) =>
  bots.map(b => code((b.x + HALF) * 7, 3) + code((b.z + HALF) * 7, 3) + code(Math.round(((b.yaw / (Math.PI * 2)) % 1 + 1) % 1 * 36) % 36, 1) + code(b.speed / 2, 1)).join('');
export const unpack = (text: string) => Array.from({ length: text.length >> 3 }, (_, i) => {
  const at = (from: number, n: number) => parseInt(text.slice(i * 8 + from, i * 8 + from + n), 36);
  return { x: at(0, 3) / 7 - HALF, z: at(3, 3) / 7 - HALF, yaw: at(6, 1) / 36 * Math.PI * 2, speed: at(7, 1) * 2 };
});

/** How a car of this level drives a road: the fastest it can go at each point, corners and braking included.
 *  With `end` it comes to the last point no faster than that. */
export function paceOf(path: Point[], level: number, skill: number, end = Infinity): Float32Array {
  const top = (29 + level * 1.7) * Math.min(1.28, skill + 0.05), grip = (6.9 + level * 0.18) * skill, pace = new Float32Array(path.length).fill(top);
  for (let i = 3; i < path.length - 3; i++) {
    const [ax, az] = path[i - 3], [bx, bz] = path[i], [cx, cz] = path[i + 3];
    const turn = Math.abs(wrap(Math.atan2(cx - bx, cz - bz) - Math.atan2(bx - ax, bz - az)));
    const length = Math.hypot(cx - ax, cz - az) / 2;
    if (turn > 0.02) pace[i] = Math.max(6.5, Math.min(top, Math.sqrt(grip * length / turn)));
  }
  pace[path.length - 1] = Math.min(pace[path.length - 1], end);
  for (let i = path.length - 2; i >= 0; i--) {
    const d = Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
    pace[i] = Math.min(pace[i], Math.sqrt(pace[i + 1] ** 2 + 2 * 7 * d));
  }
  return pace;
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** How hard such a car pulls away at a speed, m/s². */
export const pullOf = (level: number, speed: number) => Math.min(4.5 + level * 0.35, (90 + level * 32) / Math.max(5, speed));

/** Something that runs along a road: a bot as the authority drives it. */
export interface Rolling { x: number; z: number; yaw: number; speed: number; path: Point[]; pace: Float32Array | null; at: number; keen?: number; }
/** Moves it on by dt, at the pace of its road or, if given, towards the speed `want`. False at the end of the road. */
export function advance(d: Rolling, level: number, dt: number, want?: number): boolean {
  if (!d.pace || d.at >= d.path.length - 1) { d.speed = Math.max(0, d.speed - 8 * dt); return false; }
  const k = Math.floor(d.at), a = d.path[k], b = d.path[k + 1], length = Math.max(0.5, Math.hypot(b[0] - a[0], b[1] - a[1]));
  const to = Math.min(want ?? Infinity, d.pace[k]);
  d.speed = Math.max(0, d.speed + Math.max(-8, Math.min(pullOf(level, d.speed) * (d.keen ?? 1), (to - d.speed) * 3)) * dt);
  d.at = Math.min(d.path.length - 1, d.at + d.speed * dt / length);
  const f = Math.min(1, d.at - k), p = d.path[Math.min(d.path.length - 1, k + 2)];
  d.x = a[0] + (b[0] - a[0]) * f; d.z = a[1] + (b[1] - a[1]) * f;
  if (d.speed > 0.2) d.yaw += wrap(Math.atan2(p[0] - a[0], p[1] - a[1]) - d.yaw) * Math.min(1, dt * 6);
  return true;
}
/** Whether a road leads back the way it came from. */
export const isBehind = (yaw: number, path: Point[]) => {
  const to = path[Math.min(4, path.length - 1)];
  return Math.abs(wrap(Math.atan2(to[0] - path[0][0], to[1] - path[0][1]) - yaw)) > 1.9;
};
/** The skill of the bots by the difficulty from the settings; nobody is in the same form every time. */
export const skillOf = (level: number) => [0.82, 1.02, 1.16, 1.28][level] ?? 1.02;
export const formOf = (random: () => number) => 0.96 + random() * 0.1;

/** How many should still be driving at a moment, so that a match neither drags nor empties at once. */
export const wantedAlive = (total: number, t: number) => t < 40 ? total : Math.max(2, total - (total - 3) * Math.min(1, (t - 40) / 270));

/** What a place pays. */
export const purse = (place: number, total: number, won: number) =>
  ([3000, 1800, 1200][place - 1] ?? (place <= total / 2 ? 500 : 200)) + won * 150;
