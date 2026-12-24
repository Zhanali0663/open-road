// The colour of the land as one picture of the whole map, a point every few metres. The ground's shader reads it
// at any distance, so far fields and roadsides have edges as sharp as near ones, however few points the mesh has.
import { Terrain, STEP, ROAD_HALF, noise, smooth } from './terrain.ts';

const mix = (c: number[], to: number[], k: number) => { for (let i = 0; i < 3; i++) c[i] += (to[i] - c[i]) * k; };
const WHITE = [1, 1, 1], DAMP = [0.55, 0.5, 0.45], MUD = [0.42, 0.27, 0.16];
const FIELDS = [[1.75, 1.35, 0.45], [0.55, 1.2, 0.35], [0.62, 0.4, 0.27]];

/** Fills rows `from`..`to` of a picture with a point every `stride` cells: colour (halved, then its square root,
 *  which keeps the dark shades apart) and in the last channel how much of the bare roadside earth shows. */
export function paintGround(t: Terrain, stride: number, out: Uint8Array, from = 0, to = Infinity) {
  const side = Math.floor(t.cells / stride) + 1, c = [0, 0, 0];
  for (let j = from; j < Math.min(side, to); j++)
    for (let i = 0; i < side; i++) {
      const gi = i * stride, gj = j * stride, x = gi * STEP - t.size / 2, z = gj * STEP - t.size / 2, y = t.heights[gj * t.n + gi];
      const steep = smooth(0.92, 0.7, slope(t, gi, gj)), muddy = t.mud(x, z), road = t.distanceToRoad(x, z);
      let earth = road > ROAD_HALF + 10 ? muddy : Math.max(muddy, 1 - smooth(ROAD_HALF + 1.5, ROAD_HALF + 6 + noise(x / 9, z / 9) * 4, road));
      const shade = 0.72 + noise(x / 90, z / 90) * 0.4 + noise(x / 23, z / 23) * 0.2;
      for (let k = 0; k < 3; k++) c[k] = t.map.tint[k] * shade;
      mix(c, WHITE, Math.max(steep, earth * 0.8));
      mix(c, MUD, muddy);
      const field = t.field(x, z);
      if (field) {
        const furrow = Math.floor((x + z * 0.15) / 8) % 2 ? 0.86 : 1;
        for (let k = 0; k < 3; k++) c[k] = FIELDS[field - 1][k] * furrow;
        if (field !== 2) earth = 1;
      }
      if (t.map.water !== null) mix(c, DAMP, 1 - smooth(t.map.water, t.map.water + 1.6, y));
      const o = (j * side + i) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(Math.sqrt(Math.min(1, c[k] / 2)) * 255);
      out[o + 3] = Math.round(earth * 255);
    }
}

/** How upright the ground is at a grid point: 1 = flat. */
function slope(t: Terrain, i: number, j: number) {
  const h = t.heights, n = t.n, a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), c = Math.max(0, j - 1), d = Math.min(n - 1, j + 1);
  return STEP * 2 / Math.hypot(h[j * n + a] - h[j * n + b], STEP * 2, h[c * n + i] - h[d * n + i]);
}
