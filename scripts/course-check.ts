// Every course stays on a road, has no gaps, no turning back on itself and no water.
//   node scripts/course-check.ts [-v]
import { Terrain, ROAD_HALF } from '../src/terrain.ts';
import { MAPS } from '../src/maps.ts';
import { createRaces } from '../src/races.ts';
import { streetDistance, inTown, STREET_HALF } from '../src/town.ts';
const terrain = new Terrain(MAPS.town), races = createRaces(terrain), water = terrain.map.water!;
let bad = 0;
for (const r of races) {
  const p = r.path, issues: string[] = [];
  let off = 0, offAt = '', gap = 0, turns: string[] = [], wet = 0;
  for (let i = 0; i < p.length; i++) {
    const [x, z] = p[i];
    let d = Math.min(terrain.distanceToRoad(x, z) - ROAD_HALF, terrain.trackDistance(x, z) - 3.5);
    if (inTown(x, z)) d = Math.min(d, streetDistance(x, z) - STREET_HALF);
    // the square with the drift pad is all paving
    if (x > -165 && x < 2 && Math.abs(z) < 80) d = 0;
    if (d > off) { off = d; offAt = `${x.toFixed(0)},${z.toFixed(0)}`; }
    if (i) gap = Math.max(gap, Math.hypot(x - p[i - 1][0], z - p[i - 1][1]));
    if (terrain.roadHeight(x, z) < water + 0.5) wet++;
    if (i >= 4 && i + 4 < p.length) {
      const a = Math.atan2(x - p[i - 4][0], z - p[i - 4][1]), b = Math.atan2(p[i + 4][0] - x, p[i + 4][1] - z);
      const bend = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) * 180 / Math.PI;
      if (bend > 115) { turns.push(`${x.toFixed(0)},${z.toFixed(0)} ${bend.toFixed(0)}°`); i += 8; }
    }
  }
  if (off > 1.5) issues.push(`off road ${off.toFixed(1)} m at ${offAt}`);
  if (gap > 4.6) issues.push(`gap ${gap.toFixed(1)}`);
  if (turns.length) issues.push(`turns back ${turns.join(' | ')}`);
  if (wet) issues.push(`water ${wet}`);
  if (issues.length) bad++;
  if (issues.length || process.argv.includes('-v')) console.log(r.id, r.length, `gold ${r.gold}`, issues.join('; '));
}
console.log(`${races.length} courses, ${bad} with problems`);
