// «Вышибала»: its rules without a screen. Circles, cars in the smoke, packing, size of a room message, pace.
import { Terrain } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { STREETS, LANES, lanePath } from '../src/town.ts';
import { createRouter, resample } from '../src/route.ts';
import type { Point } from '../src/races.ts';
import * as R from '../src/royale.ts';

let bad = 0;
const check = (ok: boolean, text: string) => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', text); };
const terrain = new Terrain(MAPS.town), half = terrain.size / 2 - 120, router = createRouter(terrain);
const roads: Point[][] = [terrain.road.map(p => [p.x, p.z] as Point), ...STREETS.map(([a, b, c, d]) => [[a, b], [c, d]] as Point[]), ...LANES.map(l => lanePath(l.points) as Point[])];
const spots = roads.flatMap(r => resample(r, 55, 1e6)).filter(([x, z]) => Math.abs(x) < half && Math.abs(z) < half);
const far = router.metresFrom(0, -60);
check(spots.every(s => Number.isFinite(far(...s))), `${spots.length} places, all joined by roads`);

let nested = 0, outside = 0, fewest = 99, worst = 0;
for (let seed = 1; seed <= 200; seed++) {
  const circles = R.circlesOf(seed, spots);
  circles.forEach((c, i) => { if (i && Math.hypot(c.x - circles[i - 1].x, c.z - circles[i - 1].z) > circles[i - 1].r - c.r + 1e-6) nested++; });
  for (let k = 0; k < 5; k++) {
    const c = circles[Math.min(circles.length - 1, k * 2 + 2)], drops = R.dropsOf(seed, k, c, spots);
    fewest = Math.min(fewest, drops.length); worst = Math.max(worst, drops.length);
    outside += drops.filter(d => Math.hypot(d.x - c.x, d.z - c.z) > c.r || !R.ROSTER[d.car]).length;
  }
}
check(!nested, 'every circle lies inside the one before');
check(!outside && fewest > 0 && worst < 31, `smokes inside the circle to come, ${fewest} to ${worst} of them`);

const random = R.seeded(3), bots = Array.from({ length: 500 }, () => ({ x: (random() - 0.5) * 6000, z: (random() - 0.5) * 6000, yaw: (random() - 0.5) * 20, speed: random() * 60 }));
const back = R.unpack(R.pack(bots));
const off = Math.max(...back.map((b, i) => Math.hypot(b.x - bots[i].x, b.z - bots[i].z))), turn = Math.max(...back.map((b, i) => Math.acos(Math.min(1, Math.cos(b.yaw - bots[i].yaw)))));
check(off < 0.15 && turn < 0.09, `packed bots are off by ${off.toFixed(2)} m, ${(turn * 57.3).toFixed(1)}° at most`);

for (let players = 2; players <= 8; players++) {
  const n = 16 - players, all = players + n;
  // the longest of everything at once: everybody in a duel, most of the others out
  const m: R.Match = { i: 1000000, s: 1000000, t: 299.94, u: Array(players).fill(9999), n, h: Array(players).fill(99.4), v: Array(all).fill(20), k: Array(all).fill(1),
    o: Array.from({ length: all - players }, (_, i) => all - 1 - i), p: 2 ** 26 - 1, d: Array.from({ length: players }, (_, i) => [i, all - 1 - i, -2888.4, -2888.4]), b: '',
    f: [-2999, -2999], w: 15, g: Object.fromEntries(Array.from({ length: players }, (_, i) => [i, 40])) };
  const state = { g: '', r: '', n: 20, d: 1000, f: 0, u: 9999, m: R.told(m, bots.slice(0, n)), h: 1, k: 16777215, i: 100000, c: 'granturismo',
    p: [-2999.99, -10.55, -2999.99], q: [-0.123, -0.123, -0.123, -0.123], v: [-55.55, -10.55, -55.55], s: -0.55 };
  const bytes = JSON.stringify(state).length;
  check(bytes < 1900, `room message with ${players} players: ${bytes} bytes at most of 2000`);
}
console.log('should be left of 16 at 0, 60, 120, 180, 240, 300 s:', [0, 60, 120, 180, 240, 300].map(t => R.wantedAlive(16, t).toFixed(1)).join(' '), `last race by ${R.LAST} s`);
console.log(bad ? `${bad} bad` : 'all fine');
process.exitCode = bad ? 1 : 0;
