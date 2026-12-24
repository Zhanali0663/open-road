// One badge per kind of event, drawn by code, the same in the world, on both maps and in the menus.
// Races wear a big shield; the side events (drift and speed zones) a small round one.

export type Mode = 'street' | 'sprint' | 'circuit' | 'rally' | 'drag' | 'knockout' | 'countdown' | 'attack' | 'drift' | 'speed' | 'royale';

/** `ink` colours the mode's name; `glyph` is an SVG path in a 24 x 24 square, drawn as white lines. */
export const MODES: Record<Mode, { name: string; ink: string; side: boolean; glyph: string }> = {
  street: { name: 'Уличная', ink: '#ffb02e', side: false, glyph: 'M3 21V11h5v10M8 21V4h8v17M16 21v-8h5v8M2 21h20M11 8h2M11 12h2M11 16h2' },
  sprint: { name: 'Спринт', ink: '#5cd6ff', side: false, glyph: 'M6 22V3M6 4h13l-3 4.5 3 4.5H6' },
  circuit: { name: 'Кольцевая', ink: '#ff7ab0', side: false, glyph: 'M5 11a7 7 0 0 1 12-4M18 3v5h-5M19 13a7 7 0 0 1-12 4M6 21v-5h5' },
  rally: { name: 'Ралли', ink: '#e0b060', side: false, glyph: 'M2 19l7-12 4 7 3-4 6 9zM6 12l3 2 2-2' },
  drag: { name: 'Дрэг', ink: '#ff6a4d', side: false, glyph: 'M5 12l7-7 7 7M5 20l7-7 7 7' },
  knockout: { name: 'Выбывание', ink: '#ff5252', side: false, glyph: 'M6 6l12 12M18 6L6 18M12 3v2M12 19v2' },
  countdown: { name: 'Контрольные точки', ink: '#6dea7a', side: false, glyph: 'M7 3h10M7 21h10M8 3c0 6 8 6 8 9s-8 3-8 9M16 3c0 6-8 6-8 9s8 3 8 9' },
  attack: { name: 'На время', ink: '#ffe14d', side: false, glyph: 'M12 21a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM12 9v4l3 2M10 2h4' },
  royale: { name: 'Вышибала', ink: '#d9b3ff', side: false, glyph: 'M12 3l2.5 6 6 .5-4.5 4 1.5 6.5-5.5-3.5-5.5 3.5 1.5-6.5-4.5-4 6-.5z' },
  drift: { name: 'Дрифт', ink: '#c98bff', side: true, glyph: 'M5 22c0-5 8-5 8-10S8 6 10 2M13 22c0-5 8-5 8-10S16 6 18 2' },
  speed: { name: 'Скорость', ink: '#41e0ff', side: true, glyph: 'M5 19a10 10 0 1 1 14 0M12 14l5-6M11 14h2' },
};
const KINDS: Record<string, Mode> = Object.fromEntries(Object.entries(MODES).map(([mode, m]) => [m.name, mode as Mode]));
/** The mode of a race by its kind; anything new is shown as a sprint. */
export const modeOf = (kind: string): Mode => KINDS[kind] ?? 'sprint';

export const TONE = { open: '#ff2d6f', drift: '#7b2fc4', speed: '#0b8fb0' };
const PALETTE = ['#ff2d6f', '#ff7a00', '#c99400', '#5da800', '#009e5c', '#0099a8', '#1583e0', '#4a55e0', '#9038e8', '#cc2fc4', '#e0362a', '#9a5b28'];
/** Every race has a colour of its own, by its place in the career, so neighbours never look alike. */
export const raceColor = (n: number) => PALETTE[((n % PALETTE.length) + PALETTE.length) % PALETTE.length];

/** Draws a badge `size` pixels across with its middle at (x, y); `done` adds a small green tick. */
export function drawBadge(c: CanvasRenderingContext2D, mode: Mode, x: number, y: number, size: number, fill: string, done = false) {
  const m = MODES[mode], r = size / 2;
  c.save();
  c.translate(x, y);
  c.beginPath();
  if (m.side) c.arc(0, 0, r * 0.92, 0, 7);
  else {
    // a shield with cut corners, pointed below
    [[-0.62, -0.92], [0.62, -0.92], [0.92, -0.6], [0.92, 0.42], [0, 1], [-0.92, 0.42], [-0.92, -0.6]]
      .forEach(([px, py], i) => (i ? c.lineTo(px * r, py * r) : c.moveTo(px * r, py * r)));
    c.closePath();
  }
  c.fillStyle = fill; c.fill();
  c.lineWidth = Math.max(1, size * 0.07); c.strokeStyle = '#fff'; c.stroke();
  const k = size * 0.58 / 24;
  c.scale(k, k);
  c.translate(-12, -13);
  c.lineWidth = 2.6; c.lineCap = c.lineJoin = 'round';
  c.stroke(new Path2D(m.glyph));
  c.restore();
  if (!done) return;
  c.save();
  c.translate(x + r * 0.62, y + r * 0.55);
  c.beginPath(); c.arc(0, 0, r * 0.45, 0, 7); c.fillStyle = '#16a34a'; c.fill();
  c.lineWidth = Math.max(1, size * 0.06); c.strokeStyle = '#fff'; c.lineCap = c.lineJoin = 'round'; c.stroke();
  c.beginPath(); c.moveTo(-r * 0.22, 0); c.lineTo(-r * 0.05, r * 0.17); c.lineTo(r * 0.23, -r * 0.15); c.stroke();
  c.restore();
}

const pictures = new Map<string, HTMLCanvasElement>();
/** A badge as a picture of its own, made once. */
export function badgeCanvas(mode: Mode, fill: string, size = 128, done = false) {
  const key = `${mode} ${fill} ${size} ${done}`;
  let canvas = pictures.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    drawBadge(canvas.getContext('2d')!, mode, size / 2, size / 2, size * 0.94, fill, done);
    pictures.set(key, canvas);
  }
  return canvas;
}
const urls = new Map<string, string>();
/** The badge and the name of a mode, for a line of text. */
export function modeTag(mode: Mode, fill = mode === 'drift' ? TONE.drift : mode === 'speed' ? TONE.speed : TONE.open) {
  const key = `${mode} ${fill}`;
  if (!urls.has(key)) urls.set(key, badgeCanvas(mode, fill, 48).toDataURL());
  const m = MODES[mode];
  return `<span class="mode${m.side ? ' side' : ''}" style="color:${m.ink}"><img src="${urls.get(key)}" alt="">${m.name}</span>`;
}
