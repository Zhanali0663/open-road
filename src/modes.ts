// Special race modes: which races have one and their rules. Pure logic, no screen.
import { MODES, type Mode } from './icons.ts';
import type { Race, Run } from './races.ts';

export type Special = Extract<Mode, 'knockout' | 'countdown' | 'attack'>;
/** By race id; every race not listed here is a classic one. */
const SPECIAL: Record<string, Special> = {
  'c-east': 'knockout', 'c-fields': 'countdown', 'c-meadow': 'attack',
  'b-centre': 'knockout', 'b-west': 'countdown', 'b-lake': 'attack',
  'a-ring': 'knockout', 'a-marathon': 'countdown', 'a-hills-back': 'attack',
  's-loop': 'knockout', 's-north': 'countdown', 's-west': 'attack',
};
export const ABOUT: Record<Special, string> = {
  knockout: 'последний по таймеру выбывает',
  countdown: 'успей до нуля: каждый чекпоинт добавляет время',
  attack: 'один на трассе: золото, серебро или бронза по времени',
};
export const specialOf = (race: Race): Special | null => SPECIAL[race.id] ?? null;
/** The kind decides the badge and the name everywhere: menus, maps and the world. */
export function applyModes(races: Race[]) {
  // the same in a room with friends: everybody must see the same kinds
  for (const r of races) { const s = specialOf(r); if (s) r.kind = MODES[s].name; }
}

/** Times to beat in a time attack, s. */
export const medalTimes = (race: Race) => [race.gold, Math.round(race.gold * 1.15), Math.round(race.gold * 1.35)];
/** 1 gold, 2 silver, 3 bronze, 4 nothing. */
export const medal = (race: Race, time: number) => 1 + medalTimes(race).filter(t => time > t).length;

const perGate = (race: Race) => race.gold * 1.35 / (race.gates.length - 1);
/** Seconds left in a checkpoint race. */
export const timeLeft = (run: Run) => 8 + perGate(run.race) * run.next - run.time;

/** How often the last one drops out, s: spread over most of the race, however many there are. */
export const knockEvery = (race: Race, rivals: number) => Math.max(7, Math.min(22, race.gold * 0.7 / Math.max(1, rivals)));
/** When the first one drops out (race time): much longer, the player starts at the back and the others
 *  get away at full power. */
export const firstKnock = (race: Race, rivals: number) => Math.max(25, knockEvery(race, rivals) + 16);
