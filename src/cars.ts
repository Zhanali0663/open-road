// The garage as plain data. A car is known by its permanent id, so later a server or another
// player can be told "drives 'pickup'" and build exactly the same thing.
import { TUNE } from './vehicle.ts';
import { LOOKS, type Look } from './looks.ts';

/** a number from -1 to 1 that is always the same for the same car and trait */
const quirk = (id: string, trait: number) => {
  let h = trait * 2654435761;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 2001) / 1000 - 1;
};

export type CarClass = 'C' | 'B' | 'A' | 'S';
export const CLASSES: CarClass[] = ['C', 'B', 'A', 'S'];
export interface CarSpec extends Look {
  id: string; class: CarClass; price: number;
  power: number; mass: number; grip: number; rear: number;
  /** too heavy to draw several of: the player's only, never a rival */
  solo?: boolean;
}

/** While true every car is open and free: for development, switch off for the release. */
export const DEV_UNLOCK = true;   // shows the developers' "unlock all" button; false for release
export const START_MONEY = 5000;

// [id, price, power ×, mass kg, grip ×, rear drive share]
type Row = [string, number, number, number, number, number];
const ROWS: Record<CarClass, Row[]> = {
  // one car for each model, never two cars out of the same one; twelve in every class, from the cheapest up
  C: [['compact', 0, 0.3, 1050, 0.95, 0], ['olympic95', 4000, 0.36, 1150, 0.95, 0], ['minibus', 8000, 0.62, 2300, 0.94, 1],
    ['postvan', 10000, 0.52, 2100, 0.94, 1], ['minivan', 12000, 0.49, 1650, 0.95, 1], ['tiara83', 14000, 0.36, 1050, 0.97, 1], ['compact07', 17000, 0.33, 1000, 0.98, 0],
    ['kiri86', 19000, 0.38, 1150, 0.96, 1], ['murphy92', 22000, 0.46, 1550, 0.96, 1], ['illinois90', 25000, 0.54, 1700, 0.95, 1], ['hatchback', 28000, 0.35, 1150, 0.99, 0],
    ['lolita91', 30000, 0.35, 1000, 1.0, 1]],
  B: [['taxi', 60000, 0.6, 1600, 0.99, 1], ['pickup', 63000, 0.61, 1850, 0.99, 1], ['conquer89', 65000, 0.6, 1750, 0.99, 1],
    ['saloon', 69000, 0.5, 1300, 0.99, 1], ['ace', 72000, 0.48, 1200, 1.01, 0], ['kiri94', 75000, 0.56, 1350, 1.01, 1], ['phoenix93', 78000, 0.66, 1600, 1.0, 1],
    ['sedan', 81000, 0.56, 1400, 1.01, 1], ['wagon', 84000, 0.6, 1550, 1.01, 0.6], ['urban', 86000, 0.66, 1650, 1.01, 0.6], ['kiri10', 88000, 0.6, 1450, 1.02, 0],
    ['trinity03', 90000, 0.73, 1700, 1.02, 1]],
  A: [['offroad', 150000, 0.8, 1900, 1.01, 0.6], ['suv', 160000, 0.87, 1850, 1.02, 0.6], ['libeccio', 170000, 0.7, 1150, 1.03, 0],
    ['sigil', 186000, 0.86, 1550, 1.03, 0.6], ['police', 195000, 0.9, 1750, 1.04, 1], ['phoenix', 204000, 1.02, 1700, 1.0, 1], ['exterminator00', 210000, 0.95, 1550, 1.02, 1],
    ['milano', 216000, 0.7, 1080, 1.05, 0], ['asti', 224000, 0.72, 1100, 1.05, 0.6], ['tozzo', 228000, 0.86, 1400, 1.04, 0.6], ['coupe', 234000, 0.88, 1350, 1.03, 1],
    ['thunderbolt', 240000, 0.96, 1450, 1.04, 1]],
  S: [['azura', 245000, 1.24, 1320, 1.1, 0.6], ['apx', 260000, 1.35, 1400, 1.09, 1], ['jdm99', 270000, 1.42, 1500, 1.13, 0.6], ['granturismo', 285000, 1.65, 1550, 1.11, 1],
    ['nfr', 315000, 1.34, 1250, 1.13, 1], ['sport', 350000, 1.45, 1300, 1.12, 1], ['stinger', 390000, 1.48, 1350, 1.13, 1], ['jaguar', 430000, 1.55, 1400, 1.14, 1],
    ['saba', 475000, 1.57, 1450, 1.14, 1], ['aero', 520000, 1.6, 1330, 1.16, 1], ['veloce', 640000, 1.58, 1420, 1.15, 0.6], ['concept', 800000, 1.65, 1300, 1.17, 0.6]],
};
export const CARS: CarSpec[] = CLASSES.flatMap(cls => ROWS[cls].map(([id, price, power, mass, grip, rear]) =>
  ({ id, ...LOOKS[id], class: cls, price, power, mass, grip, rear, solo: ['concept', 'jaguar', 'granturismo'].includes(id) })));
export const carById = (id: string) => CARS.find(c => c.id === id) ?? CARS[0];

/** What a car was made for: it decides how it takes asphalt and how it takes dirt. */
export type Build = 'offroad' | 'awd' | 'sport' | 'road';
const OFFROAD = ['offroad', 'suv', 'pickup', 'conquer89'];
export function buildOf(car: CarSpec): Build {
  if (OFFROAD.includes(car.id)) return 'offroad';
  if (car.rear === 0.6) return 'awd';
  return ['milano', 'libeccio', 'coupe', 'thunderbolt', 'ace'].includes(car.id) || (car.class === 'S' && car.rear === 1) ? 'sport' : 'road';
}
export const BUILDS: Record<Build, { name: string; tarmac: number; loose: number; soft: number; drag: number }> = {
  // grip on asphalt ×, grip off it ×, how much soft ground holds it ×, air drag × (top speed)
  offroad: { name: 'Внедорожник', tarmac: 0.95, loose: 1.2, soft: 0.45, drag: 1.1 },
  awd: { name: 'Полный привод', tarmac: 0.99, loose: 1.1, soft: 0.7, drag: 1.03 },
  road: { name: 'Городская', tarmac: 1, loose: 1, soft: 1, drag: 1 },
  sport: { name: 'Спорт для асфальта', tarmac: 1.04, loose: 0.86, soft: 1.35, drag: 0.95 },
};

/** The handling of one car: the shared settings (and sliders) bent towards this model. */
export function tuneFor(car: CarSpec, base: typeof TUNE = TUNE): typeof TUNE {
  // base.mass is 1400 unless the developer's weight slider moved it
  const build = BUILDS[buildOf(car)];
  const mass = car.mass * base.mass / 1400, heft = mass / 1400, s = car.class === 'S';
  // engine character, about the same peak power: trucks pull from low down, sports cars want revs
  const torque = ['pickup', 'conquer89', 'offroad', 'suv', 'minivan', 'postvan'].includes(car.id) ? [[900, 430], [2500, 560], [4500, 590], [6000, 520], [7200, 455], [7900, 300]]
    : s ? [[900, 300], [2500, 420], [4500, 540], [6000, 560], [7200, 485], [7900, 320]] : base.torque;
  return {
    ...base,
    mass,
    torque,
    // off the asphalt each build has its own grip and loses its own share of speed on grass, sand and mud
    soft: build.soft,
    looseGrip: build.loose,
    // each model has its own gearing, brakes, springs and steering on top of the figures in the table
    finalDrive: base.finalDrive * (1 + 0.1 * quirk(car.id, 1)),
    driftAngle: base.driftAngle * (1 + 0.2 * quirk(car.id, 2)),
    drag: base.drag * build.drag * 1.05 * (1 + 0.15 * quirk(car.id, 3)),
    // inertia, springs, dampers and bars follow the mass in Vehicle.step: scaling them here too did it twice
    spring: base.spring * (1 + 0.18 * quirk(car.id, 4)),
    // the fast classes are held back the most: the streets of a town are not a motorway
    power: base.power * car.power * { C: 1.04, B: 0.94, A: 0.86, S: 0.8 }[car.class],
    gripFront: base.gripFront * car.grip * build.tarmac, gripRear: base.gripRear * car.grip * build.tarmac * (s ? 0.97 : 1),
    rearDrive: car.rear,
    brakeTorque: base.brakeTorque * heft * car.grip * (1 + 0.14 * quirk(car.id, 5)),
    // the fast class has to be handled with care: livelier nose, tail that lets go sooner
    yawDamping: base.yawDamping * heft * (s ? 0.65 : 1),
    steerRate: base.steerRate * (s ? 1.2 : 1) * (1 + 0.15 * quirk(car.id, 6)),
    overload: base.overload * (s ? 1.45 : car.class === 'C' ? 0.6 : 1),
    launchTwitch: base.launchTwitch * (s ? 1.7 : car.class === 'C' ? 0.4 : 1),
    downforceFront: base.downforceFront * (s ? 0.8 : 1), downforceRear: base.downforceRear * (s ? 0.8 : 1),
  };
}

/** The car's figures, with its own wheel size and the gearing kept the same. */
export function tunedFor(car: CarSpec, radius: number | undefined, base: typeof TUNE = TUNE) {
  const t = tuneFor(car, base), r = radius ?? t.wheelRadius;
  t.finalDrive *= r / t.wheelRadius;
  t.wheelRadius = r;
  return t;
}
