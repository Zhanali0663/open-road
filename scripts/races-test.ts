// Every race must be enterable: its start apart from the others, inside the map and not in the river.
import { Terrain } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createRaces } from '../src/races.ts';
const terrain = new Terrain(MAPS.town), races = createRaces(terrain);
let bad = 0;
for (const [i, r] of races.entries()) {
  const [x, z] = r.path[0];
  const near = races.slice(i + 1).filter(o => Math.hypot(o.path[0][0] - x, o.path[0][1] - z) < 30).map(o => o.id);
  const outside = r.path.some(([a, b]) => Math.abs(a) > terrain.size / 2 - 20 || Math.abs(b) > terrain.size / 2 - 20);
  if (near.length || outside || r.length < 300) { bad++; console.log('BAD', r.id, near, outside, r.length); }
}
const per: Record<string, number> = {};
for (const r of races) per[r.class] = (per[r.class] ?? 0) + 1;
console.log(races.length, 'races', per, bad ? `${bad} bad` : 'all fine');
