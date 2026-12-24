// The little round map beside the speed: it turns with the car, so left on the road is left on the map.
// Under it, only when a turn is close, an arrow names it and how far off it is.
import { lanePath, STREETS, LANES, RIVER, type Layout } from './town.ts';
import { drawBadge, TONE, type Mode } from './icons.ts';
import { nextTurn, type Turn } from './route.ts';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

const K = 0.36;          // picture pixels per metre

/** A race start or a side event to mark on the map. */
export interface Pin { x: number; z: number; mode: Mode; passed: boolean; colour: string; }

/** The battle royale on the little map. */
export interface Arena {
  zone: { x: number; z: number; r: number }; next: { x: number; z: number; r: number } | null;
  off: boolean;                 // the last race: no circle any more
  foes: [number, number][]; goods: { x: number; z: number; colour: string }[];
}

export function createMiniMap(canvas: HTMLCanvasElement, terrain: Terrain, plan: Layout | null) {
  const S = canvas.width, R = S / 2, ctx = canvas.getContext('2d')!;
  // the car sits below the middle: what is ahead matters more
  const carY = S * 0.66;
  // the roads are drawn once; +x is to the left and +z is up, like the big map
  const full = terrain.size;
  const base = document.createElement('canvas');
  base.width = base.height = Math.ceil(full * K);
  const b = base.getContext('2d')!;
  const at = (x: number, z: number): [number, number] => [(full / 2 - x) * K, (full / 2 - z) * K];
  b.lineJoin = b.lineCap = 'round';
  const line = (points: Point[], color: string, width: number) => {
    b.strokeStyle = color; b.lineWidth = width; b.beginPath();
    points.forEach(([x, z], i) => (i ? b.lineTo(...at(x, z)) : b.moveTo(...at(x, z))));
    b.stroke();
  };
  if (plan) {
    line(RIVER, 'rgba(90,170,255,.55)', 60 * K);
    for (const [x0, z0, x1, z1] of STREETS) line([[x0, z0], [x1, z1]], 'rgba(255,255,255,.45)', 4);
    for (const l of LANES) line(lanePath(l.points), l.paved ? 'rgba(255,255,255,.55)' : 'rgba(224,176,96,.6)', 4);
  }
  line([...terrain.road, terrain.road[0]].map(p => [p.x, p.z] as Point), 'rgba(255,255,255,.65)', 5);

  // the arrow of the next turn, a little sign over the map
  const sign = document.createElement('div');
  sign.id = 'turn';
  sign.hidden = true;
  sign.innerHTML = '<svg viewBox="0 0 24 24"><path/></svg><b></b>';
  canvas.parentElement!.append(sign);
  const shape = sign.querySelector('path')!, far = sign.querySelector('b')!;
  // drawn for a turn to the right; turning left is the mirror picture
  const ARROWS = {
    slight: 'M8 22v-8l9-9M9 5h8v8',
    turn: 'M7 22V9h11M13 4l5 5-5 5',
    sharp: 'M6 22V6h9v10M10 12l5 5 5-5',
  };
  let drawn = '';
  const show = (turn: Turn, brake: boolean) => {
    const size = Math.abs(turn.angle) < 0.95 ? 'slight' : Math.abs(turn.angle) < 2.2 ? 'turn' : 'sharp';
    const left = turn.angle > 0, metres = turn.distance;
    const text = `${Math.max(10, Math.round(metres / 10) * 10)} м`;
    const key = `${size} ${left} ${text} ${brake}`;
    sign.hidden = false;
    if (key === drawn) return;
    drawn = key;
    shape.setAttribute('d', ARROWS[size]);
    shape.setAttribute('transform', left ? 'matrix(-1 0 0 1 24 0)' : '');
    sign.classList.toggle('brake', brake);
    // close by it is drawn larger: now is the moment
    sign.classList.toggle('now', metres < 50);
    far.textContent = text;
  };

  return (x: number, z: number, yaw: number, route: Point[] | null, pins: Pin[], brake: boolean, speed: number, arena: Arena | null = null) => {
    const way = route && route.length > 1 ? route : null;
    const turn = way && nextTurn(way, x, z);
    // said only when it is close: further ahead the faster the car goes
    if (turn && turn.distance < Math.max(100, speed * 4)) show(turn, brake);
    else sign.hidden = true;

    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath(); ctx.arc(R, R, R - 2, 0, 7); ctx.clip();
    ctx.fillStyle = 'rgba(8,12,18,.55)'; ctx.fillRect(0, 0, S, S);

    ctx.translate(R, carY);
    ctx.rotate(yaw);
    const [cx, cz] = at(x, z);
    ctx.drawImage(base, -cx, -cz);
    const rel = (px: number, pz: number): [number, number] => [(x - px) * K, (z - pz) * K];
    if (way) {
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.beginPath();
      way.forEach(([px, pz], i) => (i ? ctx.lineTo(...rel(px, pz)) : ctx.moveTo(...rel(px, pz))));
      ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 12; ctx.stroke();
      ctx.strokeStyle = '#19e3ff'; ctx.lineWidth = 8; ctx.stroke();
      // the place to turn, with the way to go from there
      if (turn) {
        const [tx, ty] = rel(turn.x, turn.z);
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(tx, ty, 7, 0, 7); ctx.fill(); ctx.stroke();
      }
    }
    if (arena && !arena.off) {
      const circle = (c: Arena['zone'], colour: string, width: number, dash: number[]) => {
        ctx.beginPath(); ctx.arc(...rel(c.x, c.z), c.r * K, 0, 7);
        ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]);
      };
      // everything outside the safe circle is tinted
      ctx.beginPath(); ctx.arc(...rel(arena.zone.x, arena.zone.z), arena.zone.r * K, 0, 7); ctx.rect(-2000, -2000, 4000, 4000);
      ctx.fillStyle = 'rgba(138,43,226,.35)'; ctx.fill('evenodd');
      circle(arena.zone, '#c77dff', 5, []);
      if (arena.next) circle(arena.next, '#fff', 2, [8, 7]);
    }
    ctx.restore();

    // where a point of the world is on the turned picture
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const onMap = (px: number, pz: number): [number, number] => {
      const [u, v] = rel(px, pz);
      return [R + u * cos - v * sin, carY + u * sin + v * cos];
    };
    /** Keeps a mark inside the circle, on its rim when it is further away. */
    const rim = ([u, v]: [number, number], inset: number): [number, number] => {
      const d = Math.hypot(u - R, v - R), most = R - inset;
      return d <= most ? [u, v] : [R + (u - R) / d * most, R + (v - R) / d * most];
    };
    // badges stay upright: they are drawn after the turning
    for (const pin of pins) {
      const [u, v] = onMap(pin.x, pin.z);
      if (Math.hypot(u - R, v - R) > R) continue;
      const side = pin.mode === 'drift' || pin.mode === 'speed';
      drawBadge(ctx, pin.mode, u, v, side ? 17 : pin.passed ? 20 : 27, pin.colour || TONE[pin.mode as 'drift' | 'speed'], pin.passed);
    }
    // cars in the smoke; the nearest three stay on the rim while further away
    (arena?.goods ?? []).forEach((g, i) => {
      const spot = onMap(g.x, g.z), [u, v] = i < 3 ? rim(spot, 9) : spot;
      if (Math.hypot(u - R, v - R) > R - 6) return;
      ctx.fillStyle = g.colour; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(u, v - 9); ctx.lineTo(u + 8, v); ctx.lineTo(u, v + 9); ctx.lineTo(u - 8, v); ctx.closePath(); ctx.fill(); ctx.stroke();
    });
    for (const [fx, fz] of arena?.foes ?? []) {
      const [u, v] = rim(onMap(fx, fz), 7);
      ctx.fillStyle = '#ff4040'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(u, v, 6, 0, 7); ctx.fill(); ctx.stroke();
    }
    if (way) {
      const [gx, gy] = rim(onMap(...way[way.length - 1]), 11);
      ctx.fillStyle = '#19e3ff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(gx, gy, 7, 0, 7); ctx.stroke(); ctx.fill();
    }
    // north, so the big map can be matched to this one
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = 'bold 18px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('С', R + sin * (R - 14), R - cos * (R - 14));
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(R, R, R - 2, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ff2d6f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(R, carY - 14); ctx.lineTo(R + 10, carY + 10); ctx.lineTo(R, carY + 4); ctx.lineTo(R - 10, carY + 10);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  };
}
