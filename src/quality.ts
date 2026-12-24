// Graphics levels, chosen by the player. They change only the picture:
// the map, obstacles, physics and controls are identical on all of them.
export type Level = 'low' | 'medium' | 'high';
export const LEVELS: Level[] = ['low', 'medium', 'high'];
export const LEVEL_NAMES: Record<Level, string> = { low: 'Низкая', medium: 'Средняя', high: 'Максимальная' };
export const LEVEL_HINTS: Record<Level, string> = {
  low: 'телефоны и слабые ПК', medium: 'обычный ПК', high: 'нужна отдельная видеокарта',
};

const PRESETS = {
  low: { pixelRatio: 1, textures: '', shadowMap: 1024, shadowRange: 28, treeShare: 0.55, treeDetail: 60, treeClose: 25,
         maxNearTrees: 45, leaves: 0.35, groundNear: 140, viewDistance: 650, anisotropy: 4, antialias: false, rivals: 3, traffic: 8, carTexture: 512,
         simpleMaterials: true, grade: false, grass: 0, grassRadius: 0, rockDetail: 0.04 },
  medium: { pixelRatio: 1.25, textures: '', shadowMap: 2048, shadowRange: 45, treeShare: 0.75, treeDetail: 110, treeClose: 40,
            maxNearTrees: 200, leaves: 0.55, groundNear: 320, viewDistance: 1200, anisotropy: 8, antialias: true, rivals: 4, traffic: 14, carTexture: 1024,
            simpleMaterials: false, grade: true, grass: 1400, grassRadius: 38, rockDetail: 0.12 },
  high: { pixelRatio: 2, textures: '2k/', shadowMap: 2048, shadowRange: 60, treeShare: 1, treeDetail: 160, treeClose: 55,
          maxNearTrees: 340, leaves: 0.7, groundNear: 280, viewDistance: 1700, anisotropy: 16, antialias: true, rivals: 5, traffic: 22, carTexture: 2048,
          simpleMaterials: false, grade: true, grass: 4500, grassRadius: 60, rockDetail: 0.15 },
};

const mobile = matchMedia('(pointer: coarse)').matches;

function detect(): Level {
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  if (mobile || /SwiftShader|Intel.*(HD|UHD) Graphics|Mali|PowerVR/i.test(gpu)) return 'low';
  return /Intel|Radeon\(TM\) Graphics/i.test(gpu) ? 'medium' : 'high';
}

export const recommended = detect();
const asked = (new URLSearchParams(location.search).get('quality') ?? localStorage.getItem('quality')) as Level | null;
export const level: Level = asked && asked in PRESETS ? asked : recommended;
// A phone screen has two to three times more points than the page: drawn at one to one it looks blocky.
const SHARP: Record<Level, number> = { low: 1.75, medium: 2.1, high: 2.6 };
const chosen = { mobile, ...PRESETS[level], ...(mobile ? { pixelRatio: SHARP[level], antialias: true } : {}) };
/** The player's own shares of the level: 1 = as the level has it. */
export const GFX = { trees: 1, grass: 1, traffic: 1, far: 1, shadow: 1 };
export type Gfx = typeof GFX;
try { Object.assign(GFX, JSON.parse(localStorage.getItem('openroad.gfx') ?? '{}')); } catch { /* as made */ }
export const saveGfx = () => { try { localStorage.setItem('openroad.gfx', JSON.stringify(GFX)); } catch { /* this visit only */ } };
export const quality = { ...chosen, maxNearTrees: Math.max(4, Math.round(chosen.maxNearTrees * GFX.trees)), treeDetail: chosen.treeDetail * Math.max(0.3, GFX.trees),
  grass: Math.round(chosen.grass * GFX.grass), traffic: Math.round(chosen.traffic * GFX.traffic), viewDistance: chosen.viewDistance * GFX.far,
  shadowRange: chosen.shadowRange * GFX.shadow };
export type Quality = typeof quality;
