// The three locations. Data only, so the physics tests can use it without a browser.
export type MapId = 'town' | 'forest' | 'desert' | 'coast';

export interface MapDef {
  id: MapId;
  name: string;
  about: string;
  road: [number, number][];       // closed circuit; all start on the straight x = 0
  height(x: number, z: number, noise: (x: number, z: number) => number): number;
  water: number | null;           // water level, m
  size?: number;                  // map side, m (2048 if absent)
  sky: string;
  sunColor: number;
  sunPower: number;
  exposure: number;
  fog: number;
  ground: { base: string; steep: string; shoulder: string };
  tint: [number, number, number]; // colour of the base ground
  grassTint: number | null;       // grass clumps, null = none
  dust: number;                   // off-road particles
  trees: [preset: string, height: number, weight: number][];
  treeCount: number;
  rocks: string[];
  rockCount: number;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mountains = (x: number, z: number, noise: MapNoise, from: number, low: number, high: number) =>
  smooth(from, 1, Math.max(Math.abs(x), Math.abs(z)) / 1024) * (low + noise(x / 120, z / 120) * high);
type MapNoise = (x: number, z: number) => number;

export const MAPS: Record<MapId, MapDef> = {
  town: {
    id: 'town', name: 'Долина Открытой дороги', about: '6 × 6 км: город, деревни, озёра, перевал, плато и кряж',
    size: 6144,
    road: [
      [0, -260], [0, -60], [0, 160], [0, 420], [0, 580], [90, 760], [360, 860], [680, 800], [960, 960], [1300, 1150],
      [1620, 950], [1560, 600], [1200, 420], [900, 150], [1050, -150], [1450, -250], [1700, -550], [1580, -950],
      [1200, -1050], [1100, -1400], [760, -1600], [380, -1420], [420, -1050], [760, -800], [680, -580], [320, -640],
      [100, -700], [0, -580], [0, -420],
    ],
    // flat under the town; around it every side of the map has a land of its own
    height: (x, z, noise) => {
      const out = Math.hypot(Math.max(Math.abs(x) - 480, 0), Math.max(Math.abs(z) - 480, 0));
      if (out === 0) return 0;
      // asked for millions of times while the map is built: what is far away is not worked out
      /** a round hill: full height in the middle */
      const hill = (cx: number, cz: number, r: number) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / r ** 2);
      let h = (noise(x / 620 + 2, z / 620) - 0.45) * 60 + (noise(x / 210 + 7, z / 210 + 3) - 0.5) * 24
        + (noise(x / 45, z / 45) - 0.5) * 2.5;
      // hollows are shallow: water is only where a river or a lake was meant to be
      if (h < -6) h = -6 + (h + 6) * 0.15;
      // north-west: the mountain with the pass
      const peak = hill(-1820, 1850, 640);
      if (peak > 0.002) h += 215 * peak * (0.93 + noise(x / 90 + 4, z / 90) * 0.14);
      // west: a flat-topped hill with steep flanks
      const mesa = Math.hypot((x + 2180) / 1.05, z + 350);
      if (mesa < 660) h += 62 * (1 - smooth(300, 590, mesa + (noise(x / 130, z / 130 + 9) - 0.5) * 110));
      // east: a long ridge
      if (x > 1200) h += 92 * Math.exp(-(((x - 2170) / 300) ** 2)) * smooth(-1050, -450, z) * (1 - smooth(750, 1350, z));
      if (z < -1400) {
        // south: humps one after another
        h += (noise(x / 150 + 21, z / 150 + 5) - 0.32) * 46 * smooth(1500, 1900, -z);
        // the river runs through a gorge
        h += 26 * Math.exp(-(((x - 1020) / 230) ** 2)) * smooth(1400, 1900, -z);
      }
      // two lakes in their own basins
      for (const [cx, cz, r] of [[1880, 1990, 340], [-850, -2220, 280]]) {
        if (Math.abs(x - cx) > r + 40 || Math.abs(z - cz) > r + 40) continue;
        const d = Math.hypot(x - cx, z - cz) + (noise(x / 70, z / 70) - 0.5) * 70;
        h += (-19 - h) * (1 - smooth(r * 0.55, r, d));
      }
      const far = Math.max(Math.abs(x), Math.abs(z)) / 3072;
      if (far > 0.86) h += smooth(0.86, 1, far) * (70 + noise(x / 150, z / 150) * 190);
      return smooth(0, 240, out) * h;
    },
    water: -12,
    sky: 'sky', sunColor: 0xfff0da, sunPower: 3.2, exposure: 0.95, fog: 0xaec3da,
    ground: { base: 'grass', steep: 'rock', shoulder: 'dry' },
    tint: [0.6, 1.03, 0.55], grassTint: 0xb8d878, dust: 0x8a7458,
    trees: [['Pine Medium', 14, 3], ['Oak Medium', 11, 2], ['Aspen Medium', 12, 2], ['Pine Small', 8, 2], ['Bush 1', 2, 2],
            ['Oak Large', 17, 1], ['Ash Medium', 12, 2], ['Pine Large', 20, 1], ['Bush 2', 1.6, 2]],
    treeCount: 34000,
    rocks: ['rock_07', 'rock_09'], rockCount: 2600,
  },
  forest: {
    id: 'forest', name: 'Альпийский лес', about: 'Горы, озёра, извилистая трасса',
    road: [
      [0, -260], [0, -60], [0, 160], [0, 360], [60, 520], [220, 600], [430, 560], [560, 420], [520, 250],
      [360, 180], [300, 40], [420, -90], [620, -150], [700, -330], [600, -520], [390, -560], [250, -440],
      [120, -520], [-60, -640], [-300, -600], [-380, -430], [-280, -290], [-400, -150], [-620, -100],
      [-700, 120], [-580, 330], [-640, 520], [-470, 640], [-260, 560], [-250, 350], [-330, 190],
      [-260, 60], [-190, -110], [-170, -300], [-90, -420], [-10, -380],
    ],
    height: (x, z, noise) =>
      (noise(x / 420, z / 420) - 0.5) * 60 + (noise(x / 150 + 7, z / 150 + 3) - 0.5) * 16
      + (noise(x / 45, z / 45) - 0.5) * 2.5 + mountains(x, z, noise, 0.74, 80, 170),
    water: -11,
    sky: 'sky', sunColor: 0xfff0da, sunPower: 3.1, exposure: 0.92, fog: 0xaec3da,
    ground: { base: 'grass', steep: 'rock', shoulder: 'forest' },
    tint: [0.6, 1.05, 0.55], grassTint: 0xb8d878, dust: 0x8a7458,
    trees: [['Pine Medium', 14, 4], ['Pine Small', 9, 3], ['Oak Medium', 11, 2], ['Aspen Medium', 12, 2], ['Bush 1', 2.2, 3]],
    treeCount: 6500,
    rocks: ['rock_07', 'rock_09'], rockCount: 700,
  },
  desert: {
    id: 'desert', name: 'Каньон на закате', about: 'Длинные прямые, столовые горы',
    road: [
      [0, -260], [0, -60], [0, 160], [0, 420], [80, 620], [300, 690], [520, 610], [640, 400], [660, 120],
      [640, -180], [720, -420], [620, -640], [360, -700], [120, -620], [-100, -700], [-380, -680],
      [-620, -520], [-660, -250], [-480, -60], [-640, 180], [-700, 440], [-520, 640], [-280, 600],
      [-200, 380], [-300, 120], [-220, -140], [-180, -360], [-90, -440], [-10, -380],
    ],
    height: (x, z, noise) => {
      // flat-topped mesas rise wherever the noise crosses a threshold, in two tiers
      const m = noise(x / 230 + 3, z / 230 + 11);
      return (noise(x / 380, z / 380) - 0.5) * 26 + (noise(x / 60, z / 60) - 0.5) * 3
        + smooth(0.6, 0.66, m) * 38 + smooth(0.72, 0.77, m) * 30
        + mountains(x, z, noise, 0.78, 50, 90);
    },
    water: null,
    sky: 'sunset', sunColor: 0xffb066, sunPower: 3.4, exposure: 1.0, fog: 0xd6a184,
    ground: { base: 'sand', steep: 'rock', shoulder: 'dry' },
    tint: [1.25, 0.82, 0.55], grassTint: 0xc9a865, dust: 0xc99662,
    trees: [['Bush 1', 1.6, 6], ['Bush 2', 2.2, 4], ['Bush 3', 1.3, 4], ['Ash Small', 6, 1]],
    treeCount: 2600,
    rocks: ['namaqualand_boulder_02', 'boulder_01', 'rock_09'], rockCount: 1300,
  },
  coast: {
    id: 'coast', name: 'Морское побережье', about: 'Море, пляжи и холмы',
    road: [
      [0, -260], [0, -60], [0, 160], [0, 360], [90, 500], [200, 640], [130, 760], [-80, 740], [-260, 640],
      [-420, 700], [-640, 620], [-700, 400], [-540, 260], [-600, 40], [-720, -160], [-640, -420],
      [-420, -480], [-340, -660], [-120, -720], [120, -660], [230, -500], [180, -360], [60, -440],
      [-60, -500], [-190, -380], [-180, -160], [-300, 60], [-240, 280], [-130, 150], [-140, -260],
      [-70, -370], [-10, -350],
    ],
    height: (x, z, noise) => {
      const land = 6 + (noise(x / 300, z / 300) - 0.3) * 30 + (noise(x / 90, z / 90) - 0.5) * 7
        + smooth(-250, -800, x) * 40;
      // the shore runs north-south, with bays
      const shore = 230 + (noise(z / 190, 5) - 0.5) * 240;
      const sea = smooth(shore - 90, shore + 130, x);
      return land + (-14 - land) * sea + mountains(x, z, noise, 0.8, 60, 120) * (1 - sea);
    },
    water: -2,
    sky: 'coast', sunColor: 0xfff6e8, sunPower: 4.2, exposure: 1.22, fog: 0xbfd6e6,
    ground: { base: 'leafy', steep: 'rock', shoulder: 'sand' },
    tint: [0.85, 1.1, 0.7], grassTint: 0xc6d680, dust: 0xbfa77e,
    trees: [['Pine Medium', 12, 2], ['Oak Small', 7, 2], ['Ash Medium', 10, 2], ['Bush 1', 2, 4], ['Bush 2', 2.4, 3]],
    treeCount: 3800,
    rocks: ['boulder_01', 'rock_07'], rockCount: 900,
  },
};
