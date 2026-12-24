// The line to drive, painted on the road like a racing line: wide into a corner, across its inside and
// wide out again. It turns yellow and then red where the car is going too fast for what comes.
import * as THREE from 'three';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

const STEP = 4;          // m between the points of a route
const FINE = 2;          // m between the cross cuts of the painted strip
const AHEAD = 100;       // cuts drawn ahead of the car
const HALF = 0.75;       // half the width of the strip, m

/**
 * A driver's line through the route: wide on the way in, across the inside of the bend, wide on the way
 * out. Each point moves towards where it would make the line bend most evenly (not shortest, which would
 * only hug the inside), and never further than `room` from the middle of the road.
 */
export function racingLine(path: Point[], room: (x: number, z: number) => number): Point[] {
  const n = path.length, offset = new Float32Array(n), limit = new Float32Array(n);
  const nx = new Float32Array(n), nz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 2)], b = path[Math.min(n - 1, i + 2)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    nx[i] = (b[1] - a[1]) / len; nz[i] = -(b[0] - a[0]) / len;
    limit[i] = room(path[i][0], path[i][1]);
  }
  const X = (i: number) => path[i][0] + nx[i] * offset[i], Z = (i: number) => path[i][1] + nz[i] * offset[i];
  // long reaches first, so whole bends are opened out; then short ones to smooth what is left
  for (const reach of [8, 5, 3, 2, 1])
    for (let pass = 0; pass < 60; pass++)
      for (let i = 1; i < n - 1; i++) {
        const k = Math.min(reach, i >> 1, (n - 1 - i) >> 1);
        if (!k) continue;
        const x = (4 * (X(i - k) + X(i + k)) - X(i - 2 * k) - X(i + 2 * k)) / 6;
        const z = (4 * (Z(i - k) + Z(i + k)) - Z(i - 2 * k) - Z(i + 2 * k)) / 6;
        const want = (x - path[i][0]) * nx[i] + (z - path[i][1]) * nz[i];
        offset[i] = Math.max(-limit[i], Math.min(limit[i], offset[i] + (want - offset[i]) * 0.5));
      }
  return path.map((_, i) => [X(i), Z(i)]);
}

/**
 * The most a sensible driver would be doing at each point, m/s: what the bend there allows, and
 * before it what can still be braked off in time. `grip` is the car's tyre grip (about 1).
 */
export function safeSpeeds(path: Point[], grip: number, ground: (x: number, z: number) => number = () => 1) {
  const n = path.length, out = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const a = path[Math.max(0, i - 3)], b = path[i], c = path[Math.min(n - 1, i + 3)];
    let turn = Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1]);
    turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    const g = 9.81 * grip * ground(b[0], b[1]);
    let v = 100;
    if (turn > 0.03 && i > 0 && i < n - 1) v = Math.sqrt(0.95 * g * 3 * STEP / turn);
    if (i < n - 1) v = Math.min(v, Math.sqrt(out[i + 1] ** 2 + 2 * 0.6 * g * STEP));
    out[i] = v;
  }
  return out;
}

/** 0 = fine, 1 = ease off, 2 = brake, for the arrow `i` at `speed` m/s. */
export function warning(speeds: ArrayLike<number>, i: number, speed: number) {
  // half a second of looking further: a warning that comes at the last metre is no warning
  let least = speeds[i];
  for (let k = i + 1, end = Math.min(speeds.length, i + 1 + Math.round(speed * 0.5 / STEP)); k < end; k++)
    if (speeds[k] < least) least = speeds[k];
  const over = speed - least;
  return over > 4 ? 2 : over > 0.5 ? 1 : 0;
}

function chevrons() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.beginPath();
  [[32, 8], [60, 34], [60, 50], [32, 26], [4, 50], [4, 34]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  // a thin dark rim, so it still reads on pale gravel
  g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.45)'; g.stroke();
  g.fillStyle = '#fff'; g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export function createGuideLine(scene: THREE.Scene, terrain: Terrain) {
  const CUTS = AHEAD + 5;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(CUTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const uv = new THREE.BufferAttribute(new Float32Array(CUTS * 4), 2).setUsage(THREE.DynamicDrawUsage);
  const colour = new THREE.BufferAttribute(new Float32Array(CUTS * 8), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('color', colour);
  geometry.setIndex(Array.from({ length: CUTS - 1 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]).flat());
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: chevrons(), vertexColors: true, transparent: true,
    depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 1;
  scene.add(mesh);
  const TINT = [new THREE.Color(0x35bdff), new THREE.Color(0xffb400), new THREE.Color(0xff2a1e)];

  let path: Point[] = [], line: Point[] = [], fine: Point[] = [], speeds = new Float32Array(0), gripUsed = 0, index = 0;
  let edges: (number[] | undefined)[] = [];

  /** The two ends of the cut i across the strip, resting on the road; worked out once. */
  const edge = (i: number) => {
    let e = edges[i];
    if (e) return e;
    const [x, z] = fine[i], [ax, az] = fine[Math.max(0, i - 1)], [bx, bz] = fine[Math.min(fine.length - 1, i + 1)];
    const len = Math.hypot(bx - ax, bz - az) || 1, sx = (bz - az) / len * HALF, sz = -(bx - ax) / len * HALF;
    e = edges[i] = [x + sx, terrain.roadHeight(x + sx, z + sz) + 0.12, z + sz, x - sx, terrain.roadHeight(x - sx, z - sz) + 0.12, z - sz];
    return e;
  };

  /** A new route: its racing line, cut finely with a smooth curve through its points. */
  const take = (route: Point[]) => {
    line = racingLine(route, (x, z) => (terrain.isAsphalt(x, z) ? 3 : 1.6));
    fine = [];
    edges = [];
    for (let i = 0; i < line.length - 1; i++) {
      const p = line[Math.max(0, i - 1)], a = line[i], b = line[i + 1], q = line[Math.min(line.length - 1, i + 2)];
      fine.push(a, [(9 * (a[0] + b[0]) - p[0] - q[0]) / 16, (9 * (a[1] + b[1]) - p[1] - q[1]) / 16]);
    }
    fine.push(line[line.length - 1]);
  };

  return {
    mesh,
    hide() { mesh.visible = false; path = []; },
    /** Draws `route` (points STEP apart) for a car at (x, z) doing `speed` m/s. True when it should brake. */
    update(route: Point[], x: number, z: number, speed: number, grip: number) {
      if (route.length < 2) { mesh.visible = false; return false; }
      if (route !== path || grip !== gripUsed) {
        if (route !== path) { index = 0; take(route); }
        path = route; gripUsed = grip;
        speeds = safeSpeeds(line, grip, (px, pz) => terrain.surface(px, pz).grip);
      }
      // follow the car along the route: a window, so a lap does not jump to another one
      let best = Infinity, from = index;
      for (let i = Math.max(0, from - 60), end = Math.min(path.length, from + 40); i < end; i++) {
        const d = (path[i][0] - x) ** 2 + (path[i][1] - z) ** 2;
        if (d < best) { best = d; index = i; }
      }
      const here = index * STEP / FINE, first = Math.max(0, here - 4), last = Math.min(fine.length - 1, here + AHEAD);
      let n = 0, brake = false;
      for (let i = first; i <= last; i++, n++) {
        const at = Math.min(path.length - 1, Math.floor(i * FINE / STEP));
        const w = warning(speeds, at, speed);
        if (w === 2 && at >= index && at < index + 25) brake = true;
        const e = edge(i), v = i * FINE / 3.2, t = TINT[w];
        // see-through, stronger where it warns, fading out at both ends
        const a = (w ? 0.75 : 0.55) * Math.min(1, (i - first + 1) / 4, (last - i) / 30);
        position.setXYZ(n * 2, e[0], e[1], e[2]); position.setXYZ(n * 2 + 1, e[3], e[4], e[5]);
        uv.setXY(n * 2, 0, v); uv.setXY(n * 2 + 1, 1, v);
        colour.setXYZW(n * 2, t.r, t.g, t.b, a); colour.setXYZW(n * 2 + 1, t.r, t.g, t.b, a);
      }
      geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
      position.needsUpdate = uv.needsUpdate = colour.needsUpdate = true;
      mesh.visible = n > 1;
      return brake;
    },
  };
}
