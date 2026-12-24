// The handling sliders: each one scales a few values of the car. Saved in the browser.
import { TUNE, type Vehicle } from './vehicle.ts';

type Key = keyof typeof TUNE;
export interface Slider {
  id: string; /** the tab of the settings window it is on */ tab: 'cam' | 'steer' | 'car'; name: string; less: string; more: string;
  start: number; // default position, -1 … 1
  /** values multiplied by (factor at the slider's end) ^ position */
  scales: Partial<Record<Key, number>>;
}

export const SLIDERS: Slider[] = [
  { id: 'camh', tab: 'cam', start: 0, name: 'Высота камеры', less: 'ниже', more: 'выше', scales: { camHeight: 2.2 } },
  { id: 'camd', tab: 'cam', start: 0, name: 'Расстояние до машины', less: 'ближе', more: 'дальше', scales: { camDist: 1.8 } },
  { id: 'camt', tab: 'cam', start: 0, name: 'Наклон взгляда', less: 'вниз, на машину', more: 'вверх, вдаль', scales: { camLook: 2.6 } },
  { id: 'camf', tab: 'cam', start: 0, name: 'Угол обзора', less: 'уже', more: 'шире', scales: { camFov: 1.35 } },
  { id: 'camr', tab: 'cam', start: 0, name: 'Ощущение скорости (обзор растёт)', less: 'слабее', more: 'сильнее', scales: { camRush: 2 } },
  { id: 'caml', tab: 'cam', start: 0, name: 'Плавность за машиной', less: 'жёсткая', more: 'отстаёт', scales: { camLag: 2.2 } },
  { id: 'camera', tab: 'cam', start: 0, name: 'Вид сбоку в заносе', less: 'за машиной', more: 'сбоку', scales: { driftCamera: 1.6 } },
  { id: 'shake', tab: 'cam', start: 0, name: 'Тряска', less: 'нет', more: 'сильнее', scales: { camShake: 3 } },
  { id: 'steer', tab: 'steer', start: -0.6, name: 'Руль', less: 'плавный', more: 'резкий', scales: { steerRate: 1.8, yawDamping: 1.4 } },
  { id: 'drift', tab: 'steer', start: 0.2, name: 'Угол дрифта', less: 'меньше', more: 'больше', scales: { driftAngle: 1.45 } },
  { id: 'snap', tab: 'steer', start: 0, name: 'Срыв, если держать руль', less: 'редко', more: 'быстро', scales: { overload: 1.6 } },
  { id: 'spin', tab: 'steer', start: 0, name: 'Свобода вращения (пончики)', less: 'труднее', more: 'легче', scales: { spin: 2 } },
  { id: 'slip', tab: 'steer', start: 0, name: 'Лёгкость дрифта', less: 'цепко', more: 'скользко', scales: { driftSlip: 1.5 } },
  { id: 'maxang', tab: 'steer', start: 0, name: 'Предел угла заноса', less: 'меньше', more: 'больше', scales: { maxDrift: 1.5 } },
  { id: 'lock', tab: 'steer', start: 0, name: 'Поворот колёс', less: 'меньше', more: 'больше', scales: { maxSteer: 1.5 } },
  { id: 'lean', tab: 'car', start: 1, name: 'Крен в повороте', less: 'меньше', more: 'больше', scales: { bodyRoll: 3, antiRoll: 0.45 } },
  { id: 'dive', tab: 'car', start: 0.4, name: 'Клевок при торможении', less: 'меньше', more: 'больше', scales: { bodyPitch: 2.2 } },
  { id: 'soft', tab: 'car', start: 0.6, name: 'Подвеска', less: 'жёсткая', more: 'мягкая', scales: { spring: 0.75, damper: 0.75, reboundDamper: 0.75 } },
  { id: 'grip', tab: 'car', start: 0.3, name: 'Сцепление шин', less: 'скользит', more: 'цепкая', scales: { gripFront: 1.2, gripRear: 1.2 } },
  { id: 'twitch', tab: 'car', start: 0, name: 'Рывки на старте', less: 'меньше', more: 'больше', scales: { launchTwitch: 2.5 } },
  { id: 'gripf', tab: 'car', start: 0, name: 'Зацеп передних колёс', less: 'меньше', more: 'больше', scales: { gripFront: 1.25 } },
  { id: 'gripr', tab: 'car', start: 0, name: 'Зацеп задних колёс', less: 'меньше', more: 'больше', scales: { gripRear: 1.25 } },
  { id: 'power', tab: 'car', start: 0, name: 'Мощность двигателя', less: 'слабее', more: 'мощнее', scales: { power: 3 } },
  { id: 'brakes', tab: 'car', start: 0, name: 'Тормоза', less: 'слабее', more: 'сильнее', scales: { brakeTorque: 2.5 } },
  { id: 'weight', tab: 'car', start: 0, name: 'Вес машины', less: 'легче', more: 'тяжелее', scales: { mass: 2 } },
  { id: 'aero', tab: 'car', start: 0, name: 'Прижимная сила', less: 'меньше', more: 'больше', scales: { downforceFront: 5, downforceRear: 5 } },
  { id: 'drag', tab: 'car', start: 0, name: 'Сопротивление воздуха', less: 'быстрее', more: 'медленнее', scales: { drag: 3 } },
];

export const DRIVES = [
  { id: 'own', name: 'Как у машины', rearDrive: 1 },
  { id: 'rear', name: 'Задний', rearDrive: 1 },
  { id: 'all', name: 'Полный', rearDrive: 0.62 },
  { id: 'front', name: 'Передний', rearDrive: 0 },
];

const KEY = 'openroad.handling';
const DRIVE_KEY = 'openroad.drive';
export let drive = 'own';
/** What the developer chose for the player's car; null leaves each car its own drive. */
export let driveChoice: number | null = null;

export function setDrive(id: string, keep = true) {
  const d = DRIVES.find(x => x.id === id) ?? DRIVES[0];
  drive = d.id;
  TUNE.rearDrive = d.rearDrive;
  driveChoice = d.id === 'own' ? null : d.rearDrive;
  if (!keep) return;
  try { localStorage.setItem(DRIVE_KEY, drive); } catch { /* not saved, still applied */ }
}
const base = { ...TUNE };

/** Everything as one line of text, to send back to the developer. */
export function summary() {
  return [`Привод: ${DRIVES.find(d => d.id === drive)!.name}`,
    ...SLIDERS.map(s => `${s.name}: ${Math.round(values[s.id] * 100)}`)].join('; ');
}
/** position of every slider, -1 … 1 */
export const values: Record<string, number> = {};

// Camera figures are read from TUNE as they stand. Car figures in TUNE stay at the factory setting (that is
// what rivals get); what the player changed is laid over the player's own car by applySliders().
const isCamera = (key: string) => key.startsWith('cam') || key === 'driftCamera';

export function setSlider(id: string, position: number, keep = true) {
  values[id] = Math.max(-1, Math.min(1, position || 0));
  for (const s of SLIDERS)
    for (const [key, factor] of Object.entries(s.scales) as [Key, number][]) {
      const at = isCamera(key) ? values[s.id] ?? s.start : s.start;
      // zero shake means none at all
      (TUNE[key] as number) = key === 'camShake' && at <= -1 ? 0 : (base[key] as number) * factor ** at;
    }
  if (!keep) return;
  try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* not saved, still applied */ }
}

const untouched = new WeakMap<object, typeof TUNE>();
/** Lays the player's settings over their car; cheap enough to call every frame. */
export function applySliders(car: Vehicle) {
  if (car.tune === TUNE) car.tune = { ...TUNE };
  let was = untouched.get(car.tune);
  if (!was) untouched.set(car.tune, was = { ...car.tune });
  const factors: Partial<Record<Key, number>> = {};
  for (const s of SLIDERS)
    for (const [key, factor] of Object.entries(s.scales) as [Key, number][])
      if (!isCamera(key)) factors[key] = (factors[key] ?? 1) * factor ** ((values[s.id] ?? s.start) - s.start);
  for (const key in factors) (car.tune[key as Key] as number) = (was[key as Key] as number) * factors[key as Key]!;
  car.tune.rearDrive = driveChoice ?? was.rearDrive;
}

export function loadSliders() {
  let saved: Record<string, number> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* start from factory */ }
  for (const s of SLIDERS) setSlider(s.id, saved[s.id] ?? s.start);
  let d: string | null = null;
  try { d = localStorage.getItem(DRIVE_KEY); } catch { /* default */ }
  setDrive(d ?? 'own');
}
