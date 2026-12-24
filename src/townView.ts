// Builds the town: solid boxes for physics, and pictures cut into squares so that only
// what is near the camera gets drawn.
import * as THREE from 'three';
import { Terrain, random, laneRibbon, corridor, clipMesh } from './terrain.ts';
import { STREETS, STREET_HALF, WALK, BAY, FLOOR, streetRect, cutRect, rampShape, type Rect, type Building, type Style, type Spot } from './town.ts';
import { facadeMaterial, TILE } from './facades.ts';
import { createAtlas } from './atlas.ts';
import type { Quality } from './quality.ts';

/** Collects flat faces and turns them into one mesh. */
class Faces {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = [];
  private col: number[] = []; private idx: number[] = [];
  /** corners counter-clockwise seen from the front */
  quad(c: number[][], uv: number[][], color = WHITE) {
    const [a, b, d] = [c[0], c[1], c[3]];
    const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      .cross(new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize();
    const k = this.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      this.pos.push(...c[i]); this.nor.push(n.x, n.y, n.z); this.uv.push(...uv[i]);
      this.col.push(color.r, color.g, color.b);
    }
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  /** Walls of a box; `tile` is the size in metres of one picture. */
  walls(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tile = [1, 1], color = WHITE) {
    const side = (ax: number, az: number, bx: number, bz: number) => {
      const w = Math.hypot(bx - ax, bz - az) / tile[0], h = (y1 - y0) / tile[1];
      this.quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], [[0, 0], [w, 0], [w, h], [0, h]], color);
    };
    side(x0, z1, x1, z1); side(x1, z1, x1, z0); side(x1, z0, x0, z0); side(x0, z0, x0, z1);
  }
  top(x0: number, x1: number, y: number, z0: number, z1: number, color = WHITE, tile = 4) {
    this.quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]],
      [[x0 / tile, z1 / tile], [x1 / tile, z1 / tile], [x1 / tile, z0 / tile], [x0 / tile, z0 / tile]], color);
  }
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: THREE.Color) {
    this.walls(x0, x1, y0, y1, z0, z1, [1, 1], color);
    this.top(x0, x1, y1, z0, z1, color);
  }
  get empty() { return !this.idx.length; }
  private layers: number[] = [];
  /** Takes over another set of faces, all showing picture number `layer`. */
  append(o: Faces, layer: number) {
    const base = this.pos.length / 3;
    for (const v of o.pos) this.pos.push(v);
    for (const v of o.nor) this.nor.push(v);
    for (const v of o.uv) this.uv.push(v);
    for (const v of o.col) this.col.push(v);
    for (const i of o.idx) this.idx.push(i + base);
    for (let i = 0; i < o.pos.length / 3; i++) this.layers.push(layer);
  }
  mesh(material: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.layers.length) g.setAttribute('layer', new THREE.Float32BufferAttribute(this.layers, 1));
    g.setIndex(this.idx);
    return new THREE.Mesh(g, material);
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const rgb = (hex: number) => new THREE.Color(hex);

function canvasTexture(size: number, anisotropy: number, draw: (c: CanvasRenderingContext2D, rnd: () => number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, random(size + 3));
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function addTown(scene: THREE.Scene, terrain: Terrain, buildings: Building[], q: Quality) {
  const simple = q.simpleMaterials;
  const size = simple ? 256 : q.textures ? 1024 : 512;
  const walls = new Map<Style, THREE.Material>();
  const wall = (style: Style) => {
    if (!walls.has(style)) walls.set(style, facadeMaterial(style, simple, size, q.anisotropy));
    return walls.get(style)!;
  };
  const flat = (map?: THREE.Texture, roughness = 0.9) => simple
    ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
    : new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness });
  const tiles = flat(canvasTexture(256, q.anisotropy, (c, rnd) => {
    c.fillStyle = '#c9c9c9'; c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16)
      for (let x = (y / 16) % 2 * -12; x < 256; x += 24) {
        c.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.3})`; c.fillRect(x + 1, y + 1, 22, 14);
        c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(x + 1, y + 13, 22, 3);
      }
  }), 0.7);
  const paving = flat(canvasTexture(256, q.anisotropy, (c, rnd) => {
    c.fillStyle = '#8f8d88'; c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32)
      for (let x = 0; x < 256; x += 32) {
        const v = 135 + rnd() * 40 | 0;
        c.fillStyle = `rgb(${v},${v - 2},${v - 7})`; c.fillRect(x + 1, y + 1, 30, 30);
      }
  }));
  const plain = flat();
  const marking = Object.assign(flat(), { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 });
  for (const m of [tiles, paving, plain]) m.side = THREE.DoubleSide;

  // --- everything is collected per 160 m square ---
  const CELL = 160;
  interface Square { x: number; z: number; far: Map<THREE.Material, Faces>; near: Faces; meshes: THREE.Mesh[]; detail?: THREE.Mesh; }
  const squares = new Map<string, Square>();
  const square = (x: number, z: number) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), key = `${i}:${j}`;
    if (!squares.has(key)) squares.set(key, { x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, far: new Map(), near: new Faces(), meshes: [] });
    return squares.get(key)!;
  };
  const into = (s: Square, m: THREE.Material) => {
    if (!s.far.has(m)) s.far.set(m, new Faces());
    return s.far.get(m)!;
  };

  const rnd = random(99);
  const roofColors = [0x9c4a36, 0x5d6570, 0x7a5a45, 0x46586b, 0x3f6b4a, 0xc06a35, 0x33363c, 0x8c2f2f].map(rgb);
  const awnings = [0xb8322a, 0x1f6f54, 0x224f8f, 0xc98a14].map(rgb);
  const trim = rgb(0xd8d3c8), dark = rgb(0x2b2e33), concrete = rgb(0x77757a), door = rgb(0x4a2f1f);

  for (const b of buildings) {
    const s = square((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2);
    const y0 = b.y, h = y0 + b.floors * FLOOR;
    const tile: [number, number] = [BAY * TILE, FLOOR * TILE];
    const base = y0 + (b.shop ? FLOOR : 0);
    if (b.shop) into(s, wall('shop')).walls(b.x0, b.x1, y0, y0 + FLOOR, b.z0, b.z1, tile);
    // tall blocks step back near the top, so they are not one straight box
    const step = b.setback ? Math.max(2, Math.floor(b.floors / 3)) : 0;
    const mid = h - step * FLOOR, inset = step ? 1.8 : 0;
    const top = { x0: b.x0 + inset, x1: b.x1 - inset, z0: b.z0 + inset, z1: b.z1 - inset };
    if (mid > base) into(s, wall(b.style)).walls(b.x0, b.x1, base, mid, b.z0, b.z1, tile);
    if (step) {
      into(s, wall(b.style === 'glass' ? 'panel' : 'glass')).walls(top.x0, top.x1, mid, h, top.z0, top.z1, tile);
      into(s, plain).top(b.x0, b.x1, mid, b.z0, b.z1, concrete);
      into(s, plain).box(b.x0, b.x1, mid - 0.1, mid + 0.35, b.z0, b.z0 + 0.2, trim);
      into(s, plain).box(b.x0, b.x1, mid - 0.1, mid + 0.35, b.z1 - 0.2, b.z1, trim);
      into(s, plain).box(b.x0, b.x0 + 0.2, mid - 0.1, mid + 0.35, b.z0, b.z1, trim);
      into(s, plain).box(b.x1 - 0.2, b.x1, mid - 0.1, mid + 0.35, b.z0, b.z1, trim);
    }
    // bays: window columns that stick out of the two long sides
    if (b.bays && mid - base > FLOOR) {
      const wide = b.x1 - b.x0 >= b.z1 - b.z0;
      const length = wide ? b.x1 - b.x0 : b.z1 - b.z0;
      for (let at = BAY; at + BAY <= length - BAY + 0.1; at += BAY * 2)
        for (const side of [0, 1]) {
          const x0 = wide ? b.x0 + at : side ? b.x1 : b.x0 - 0.7, x1 = wide ? x0 + BAY : x0 + 0.7;
          const z0 = wide ? (side ? b.z1 : b.z0 - 0.7) : b.z0 + at, z1 = wide ? z0 + 0.7 : z0 + BAY;
          into(s, wall(b.style)).walls(x0, x1, base, mid - 0.4, z0, z1, tile);
          into(s, plain).box(x0 - 0.1, x1 + 0.1, mid - 0.4, mid - 0.1, z0 - 0.1, z1 + 0.1, trim);
          into(s, plain).box(x0, x1, base - 0.3, base, z0, z1, trim);
        }
    }
    if (y0 !== 0) into(s, plain).walls(b.x0 - 0.1, b.x1 + 0.1, y0 - 3, y0 + 0.25, b.z0 - 0.1, b.z1 + 0.1, [1, 1], concrete);
    const along = b.x1 - b.x0 >= b.z1 - b.z0;

    if (b.house) {
      // pitched roof with gable ends
      const o = 0.45, ridge = h + 2.4, color = roofColors[Math.floor(rnd() * roofColors.length)];
      const roof = into(s, tiles);
      const x0 = b.x0 - o, x1 = b.x1 + o, z0 = b.z0 - o, z1 = b.z1 + o;
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      const uv = [[0, 0], [4, 0], [4, 2], [0, 2]];
      const gable = into(s, plain), paint = rgb(0xcfc6b4);
      const hip = !b.spire && rnd() < 0.4;
      if (hip) {
        // four slopes meeting on a short ridge
        const run = Math.min(x1 - x0, z1 - z0) / 2;
        const rx0 = along ? x0 + run : mx, rx1 = along ? x1 - run : mx;
        const rz0 = along ? mz : z0 + run, rz1 = along ? mz : z1 - run;
        roof.quad([[x0, h, z1], [x1, h, z1], [rx1, ridge, rz1], [rx0, ridge, rz1]], uv, color);
        roof.quad([[x1, h, z0], [x0, h, z0], [rx0, ridge, rz0], [rx1, ridge, rz0]], uv, color);
        roof.quad([[x0, h, z0], [x0, h, z1], [rx0, ridge, rz1], [rx0, ridge, rz0]], uv, color);
        roof.quad([[x1, h, z1], [x1, h, z0], [rx1, ridge, rz0], [rx1, ridge, rz1]], uv, color);
      } else if (along) {
        roof.quad([[x0, h, z1], [x1, h, z1], [x1, ridge, mz], [x0, ridge, mz]], uv, color);
        roof.quad([[x1, h, z0], [x0, h, z0], [x0, ridge, mz], [x1, ridge, mz]], uv, color);
        for (const x of [b.x0, b.x1]) gable.quad([[x, h, b.z0], [x, h, b.z1], [x, ridge - 0.3, mz], [x, ridge - 0.3, mz]], uv, paint);
      } else {
        roof.quad([[x0, h, z0], [x0, h, z1], [mx, ridge, z1], [mx, ridge, z0]], uv, color);
        roof.quad([[x1, h, z1], [x1, h, z0], [mx, ridge, z0], [mx, ridge, z1]], uv, color);
        for (const z of [b.z0, b.z1]) gable.quad([[b.x0, h, z], [b.x1, h, z], [mx, ridge - 0.3, z], [mx, ridge - 0.3, z]], uv, paint);
      }
      into(s, plain).box(b.x0 + 1.2, b.x0 + 1.9, h, ridge + 0.5, mz - 0.35, mz + 0.35, rgb(0x8a4a3a));
      // porch with its own little roof on the front
      const front = rnd() < 0.5 ? 1 : -1, face = front > 0 ? b.z1 : b.z0;
      const px = b.x0 + 1.2 + rnd() * Math.max(0.1, b.x1 - b.x0 - 5);
      const f = into(s, plain), out = face + front * 1.9;
      roof.quad([[px, y0 + 2.9, face], [px + 3, y0 + 2.9, face], [px + 3, y0 + 2.45, out], [px, y0 + 2.45, out]], uv, color);
      for (const x of [px + 0.08, px + 2.8]) f.box(x, x + 0.12, y0, y0 + 2.5, out - 0.06, out + 0.06, trim);
      f.box(px, px + 3, y0, y0 + 0.18, Math.min(face, out), Math.max(face, out), concrete);
      // a lower wing at one end
      if (!b.spire && rnd() < 0.55) {
        const left = rnd() < 0.5, wx0 = left ? b.x0 - 3.4 : b.x1, wx1 = wx0 + 3.4;
        const wz0 = b.z0 + 0.8, wz1 = b.z1 - 1.6, wy = y0 + 2.6, wz = (wz0 + wz1) / 2;
        into(s, wall(b.style)).walls(wx0, wx1, y0, wy, wz0, wz1, tile);
        roof.quad([[wx0, wy, wz1 + 0.3], [wx1, wy, wz1 + 0.3], [wx1, wy + 1.3, wz], [wx0, wy + 1.3, wz]], uv, color);
        roof.quad([[wx1, wy, wz0 - 0.3], [wx0, wy, wz0 - 0.3], [wx0, wy + 1.3, wz], [wx1, wy + 1.3, wz]], uv, color);
        for (const x of [wx0, wx1]) f.quad([[x, wy, wz0], [x, wy, wz1], [x, wy + 1.2, wz], [x, wy + 1.2, wz]], uv, paint);
      }
      if (b.spire) {
        // church tower with a pointed spire and a cross
        const tx = b.x0 - 1.6, th = h + 6, c = rgb(0x46586b);
        into(s, wall('cream')).walls(tx - 2, tx + 2, y0, th, mz - 2, mz + 2, tile);
        const tip = [tx, th + 9, mz];
        const corner = [[tx - 2.3, th, mz + 2.3], [tx + 2.3, th, mz + 2.3], [tx + 2.3, th, mz - 2.3], [tx - 2.3, th, mz - 2.3]];
        corner.forEach((a, i) => roof.quad([a, corner[(i + 1) % 4], tip, tip], uv, c));
        f.box(tx - 0.08, tx + 0.08, th + 8.8, th + 10.8, mz - 0.08, mz + 0.08, dark);
        f.box(tx - 0.6, tx + 0.6, th + 10, th + 10.16, mz - 0.08, mz + 0.08, dark);
      }
    } else {
      // flat roof with a low wall around and machinery on top
      const f = into(s, plain);
      const { x0, x1, z0, z1 } = top;
      if (b.sloped) {
        // attic roof: steep tiled sides and a flat cap
        const color = roofColors[Math.floor(rnd() * roofColors.length)], roof = into(s, tiles);
        const i = 2, t = h + 2.6, uv = [[0, 0], [5, 0], [5, 1.5], [0, 1.5]];
        roof.quad([[x0, h, z1], [x1, h, z1], [x1 - i, t, z1 - i], [x0 + i, t, z1 - i]], uv, color);
        roof.quad([[x1, h, z0], [x0, h, z0], [x0 + i, t, z0 + i], [x1 - i, t, z0 + i]], uv, color);
        roof.quad([[x0, h, z0], [x0, h, z1], [x0 + i, t, z1 - i], [x0 + i, t, z0 + i]], uv, color);
        roof.quad([[x1, h, z1], [x1, h, z0], [x1 - i, t, z0 + i], [x1 - i, t, z1 - i]], uv, color);
        f.top(x0 + i, x1 - i, t, z0 + i, z1 - i, concrete);
        for (let x = x0 + 2.4; x < x1 - 3.4; x += 4.5)           // dormer windows
          for (const [za, zb] of [[z1 - 1.4, z1 - 0.3], [z0 + 0.3, z0 + 1.4]]) {
            f.box(x, x + 1.4, h + 0.4, h + 1.9, za, zb, trim);
            f.box(x + 0.2, x + 1.2, h + 0.6, h + 1.7, za - 0.02, zb + 0.02, dark);
          }
      } else {
        f.top(x0, x1, h, z0, z1, concrete);
        for (const [a, c, d, e] of [[x0, z0, x1, z0 + 0.3], [x0, z1 - 0.3, x1, z1], [x0, z0, x0 + 0.3, z1], [x1 - 0.3, z0, x1, z1]])
          f.box(a, d, h, h + 0.7, c, e, trim);
        for (let i = 0; i < 2; i++) {
          const x = x0 + 1 + rnd() * Math.max(0, x1 - x0 - 3.5), z = z0 + 1 + rnd() * Math.max(0, z1 - z0 - 3.5);
          f.box(x, x + 1.6, h, h + 0.5 + rnd(), z, z + 1.6, rgb(0x9aa0a6));
        }
        if (b.floors >= 10) {                                      // water tank and mast on the towers
          const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
          f.box(x - 1.5, x + 1.5, h, h + 3, z - 1.5, z + 1.5, rgb(0x6d747c));
          f.box(x - 0.08, x + 0.08, h + 3, h + 9, z - 0.08, z + 0.08, dark);
        }
      }
      if (b.style !== 'glass' && b.style !== 'metal')              // corner columns
        for (const x of [b.x0, b.x1]) for (const z of [b.z0, b.z1]) f.box(x - 0.22, x + 0.22, y0, mid, z - 0.22, z + 0.22, trim);
    }

    // --- close-up details: sills, balconies, awnings, doors ---
    const d = s.near;
    const sides: [number, number, number, number, number, number][] = [ // start x,z; step x,z; outward x,z
      [b.x0, b.z1, 1, 0, 0, 1], [b.x1, b.z0, -1, 0, 0, -1], [b.x1, b.z1, 0, -1, 1, 0], [b.x0, b.z0, 0, 1, -1, 0],
    ];
    for (const [sx, sz, tx, tz, ox, oz] of sides) {
      const length = tx ? b.x1 - b.x0 : b.z1 - b.z0;
      const slab = (from: number, to: number, y0: number, y1: number, out0: number, out1: number, color: THREE.Color) => {
        const ax = sx + tx * from + ox * out0, az = sz + tz * from + oz * out0;
        const bx = sx + tx * to + ox * out1, bz = sz + tz * to + oz * out1;
        d.box(Math.min(ax, bx), Math.max(ax, bx), y0, y1, Math.min(az, bz), Math.max(az, bz), color);
      };
      if (!b.house) slab(0, length, mid - 0.25, mid, 0, 0.25, trim);
      if (b.style === 'metal') { slab(length / 2 - 2.2, length / 2 + 2.2, y0, y0 + Math.min(4.2, h - y0 - 0.2), 0, 0.12, dark); continue; }
      if (b.shop) {
        slab(0, length, y0 + FLOOR - 0.12, y0 + FLOOR + 0.12, 0, 0.18, trim);
        const color = awnings[Math.floor(rnd() * 4)];
        for (let x = 0.3; x + 2.6 < length; x += BAY * 2) slab(x, x + 2.6, y0 + 2.3, y0 + 2.42, 0, 1.1, color);
      } else {
        const x = BAY * Math.floor(length / BAY / 2) + BAY / 2;
        slab(x - 0.6, x + 0.6, y0, y0 + 2.2, 0, 0.1, door);
        slab(x - 1, x + 1, y0 + 2.35, y0 + 2.5, 0, 0.9, dark);
      }
      if (b.style === 'glass') continue;
      for (let floor = 1; floor < b.floors - step; floor++)
        for (let bay = 0; bay * BAY < length - 0.1; bay++) {
          const x = bay * BAY, y = y0 + floor * FLOOR;
          slab(x + 0.55, x + BAY - 0.55, y + 0.55, y + 0.66, 0, 0.16, trim);
          if (!b.house && !b.bays && (bay + floor) % 3 === 0 && floor > 1) {
            slab(x + 0.3, x + BAY - 0.3, y - 0.05, y + 0.1, 0, 1, trim);
            slab(x + 0.3, x + BAY - 0.3, y + 1.05, y + 1.12, 0.94, 1, dark);
            for (let p = 0.35; p < BAY - 0.3; p += 0.42) slab(x + p, x + p + 0.04, y + 0.1, y + 1.05, 0.95, 0.99, dark);
          }
        }
    }
  }

  // --- pavements and road paint ---
  // No two of these lie on each other: every piece is cut out wherever something else already covers it.
  const line = rgb(0xe8e6dc), kerb = rgb(0xb4b2ac);
  const roadways = STREETS.map(st => streetRect(st));
  const lanes = terrain.lanes.filter(l => !l.main && !l.bridge).map(l => corridor(l.points, l.paved ? 6 : 4));
  const mainRoad = corridor(terrain.road, 7, true);
  const mouth = (x: number, z: number) => Math.min(10, mainRoad(x, z), ...lanes.map(d => d(x, z)));
  /** where the main road crosses an east-west street */
  const mainAt = (z: number) => terrain.road.reduce((best, p) => Math.abs(p.x) < 100 && Math.abs(p.z - z) < Math.abs(best.z - z) ? p : best,
    new THREE.Vector3(0, 0, 1e9)).x;
  const flatTop = (f: Faces, r: Rect, y: number, color: THREE.Color) => f.top(r.x0, r.x1, y, r.z0, r.z1, color);
  /** lays a piece, leaving out the parts where the main road or a country road comes through */
  const lay = (material: THREE.Material, r: Rect, y: number, color: THREE.Color) => {
    const put = (p: Rect) => flatTop(into(square((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2), material), p, y, color);
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    if (mouth((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2) > Math.hypot(w, d) / 2) return put(r);
    const nx = Math.max(1, Math.ceil(w / 0.7)), nz = Math.max(1, Math.ceil(d / 0.7));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const p = { x0: r.x0 + w * i / nx, x1: r.x0 + w * (i + 1) / nx, z0: r.z0 + d * j / nz, z1: r.z0 + d * (j + 1) / nz };
        if (mouth((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2) > 0.45) put(p);
      }
  };
  const laidStrips: Rect[] = [];
  STREETS.forEach((street, index) => {
    const [x0, z0, x1, z1] = street;
    const along = z0 === z1, at = along ? z0 : x0;
    const full = streetRect(street);
    const from = along ? full.x0 : full.z0, to = along ? full.x1 : full.z1;
    const rect = (a: number, b: number, s0: number, s1: number): Rect => along
      ? { x0: a, x1: b, z0: at + Math.min(s0, s1), z1: at + Math.max(s0, s1) }
      : { x0: at + Math.min(s0, s1), x1: at + Math.max(s0, s1), z0: a, z1: b };
    const mx = mainAt(at);

    // pavements and kerbs
    const strips = [1, -1].map(side => streetRect(street, ...(side > 0 ? [STREET_HALF, WALK] : [-WALK, -STREET_HALF]) as [number, number], WALK));
    strips.forEach((strip, i) => {
      const side = i ? -1 : 1;
      const lo = along ? strip.x0 : strip.z0, hi = along ? strip.x1 : strip.z1;
      for (let a = lo; a < hi; a += 4) {
        const b = Math.min(hi, a + 4);
        for (const r of cutRect(rect(a, b, side * STREET_HALF, side * WALK), [...roadways, ...laidStrips]))
          lay(paving, r, 0.02, WHITE);
        for (const r of cutRect(rect(a, b, side * (STREET_HALF - 0.25), side * (STREET_HALF + 0.05)), roadways.filter((_, k) => k !== index)))
          lay(plain, r, 0.035, kerb);
      }
    });
    laidStrips.push(...strips);

    // where this street meets others: nothing is painted across a junction
    const crossings = STREETS.filter(o => (o[1] === o[3]) !== along).map(o => streetRect(o))
      .filter(r => along ? r.z0 <= at && r.z1 >= at : r.x0 <= at && r.x1 >= at)
      .map(r => along ? [r.x0, r.x1] : [r.z0, r.z1]);
    if (along && x0 < mx + 7 && x1 > mx - 7) crossings.push([mx - 7, mx + 7]);
    const busy = (a: number, b: number) => crossings.some(([c0, c1]) => b > c0 && a < c1);

    // zebra crossings before every junction
    const zebras: number[][] = [];
    for (const [c0, c1] of crossings)
      for (const [a, b] of [[c0 - 4.2, c0 - 1], [c1 + 1, c1 + 4.2]]) {
        if (a < from || b > to || busy(a, b)) continue;
        zebras.push([a, b]);
        for (let k = -4; k <= 4; k += 1.6) lay(marking, rect(a, b, k - 0.4, k + 0.4), 0.027, line);
      }

    // the dashed middle line
    const gaps = [...crossings.map(([a, b]) => [a - 1, b + 1]), ...zebras.map(([a, b]) => [a - 0.6, b + 0.6])];
    for (let a = from; a < to; a += 8) {
      let parts = [[a, Math.min(to, a + 3)]];
      for (const [g0, g1] of gaps) parts = parts.flatMap(([p, q]) => g1 <= p || g0 >= q ? [[p, q]]
        : [[p, g0], [g1, q]].filter(([u, v]) => v - u > 0.4));
      for (const [p, q] of parts) lay(marking, rect(p, q, -0.09, 0.09), 0.03, line);
    }
  });

  // --- turn the collected faces into meshes ---
  // weak devices: walls, roofs and pavements of a square become a single mesh
  if (simple) {
    const used: THREE.Material[] = [];
    for (const s of squares.values()) for (const m of s.far.keys()) if (m !== marking && !used.includes(m)) used.push(m);
    const atlas = createAtlas(used.map(m => (m as THREE.MeshLambertMaterial).map?.image as CanvasImageSource ?? null), 256, q.anisotropy);
    for (const s of squares.values()) {
      const all = new Faces();
      used.forEach((m, layer) => {
        const faces = s.far.get(m);
        if (faces) { all.append(faces, layer); s.far.delete(m); }
      });
      if (!all.empty) s.far.set(atlas, all);
    }
  }
  const detail = flat(undefined, 0.6);
  for (const s of squares.values()) {
    for (const [material, faces] of s.far) {
      const mesh = faces.mesh(material);
      mesh.receiveShadow = true;
      mesh.castShadow = material !== paving;
      scene.add(mesh);
      s.meshes.push(mesh);
    }
    if (!s.near.empty) {
      s.detail = s.near.mesh(detail);
      s.detail.castShadow = !simple;
      s.detail.receiveShadow = true;
      scene.add(s.detail);
    }
    // the lists the meshes were made from are millions of numbers: keeping them cost hundreds of MB
    s.far.clear();
    s.near = new Faces();
  }

  // the streets themselves, in the road's own asphalt: cut so that no piece lies on another or on the main road
  const asphalt = (material: THREE.Material) => {
    const layer = Object.assign(material.clone(), { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, name: material.name });
    const main = corridor(terrain.road, 7, true);
    const done: Rect[] = [];
    for (const street of STREETS) {
      const full = streetRect(street);
      const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
      for (const r of cutRect(full, done)) {
        // fine squares only where the main road may cross, one big one elsewhere
        const near = r.x0 < 20 && r.x1 > -20;
        const xs = [r.x0, ...(near ? Array.from({ length: 41 }, (_, i) => i - 20).filter(x => x > r.x0 && x < r.x1) : []), r.x1];
        const zs = [r.z0, ...(near ? Array.from({ length: Math.ceil((r.z1 - r.z0) / 2) - 1 }, (_, i) => r.z0 + (i + 1) * 2).filter(z => z < r.z1) : []), r.z1];
        const base = positions.length / 3, w = xs.length;
        for (const z of zs) for (const x of xs) { positions.push(x, 0.008, z); uvs.push(x / 6, z / 6); }
        for (let j = 0; j < zs.length - 1; j++)
          for (let i = 0; i < w - 1; i++) {
            const k = base + j * w + i;
            indices.push(k, k + w, k + 1, k + 1, k + w, k + w + 1);
          }
      }
      done.push(full);
      const data = clipMesh({ positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) }, main);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(data.positions, (_, i) => i % 3 === 1 ? 1 : 0), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
      g.setIndex(new THREE.BufferAttribute(data.indices, 1));
      const mesh = new THREE.Mesh(g, layer);
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
  };

  const detailRange = Math.min(q.viewDistance, q.groundNear * 0.55);
  const update = (camera: THREE.Vector3) => {
    for (const s of squares.values()) {
      const d = Math.hypot(Math.max(0, Math.abs(camera.x - s.x) - CELL / 2), Math.max(0, Math.abs(camera.z - s.z) - CELL / 2));
      const visible = d < q.viewDistance * 0.7;
      for (const mesh of s.meshes) mesh.visible = visible;
      if (s.detail) s.detail.visible = d < detailRange;
    }
  };
  return { update, asphalt };
}

/** Gravel tracks draped over the land, ramps, speed cameras and windmills. */
export function addCountry(scene: THREE.Scene, terrain: Terrain, ramps: Spot[], traps: Spot[], mills: Spot[],
  asphalt: THREE.Material, q: Quality) {
  const gravel = new THREE.MeshLambertMaterial({ map: canvasTexture(256, q.anisotropy, (c, rnd) => {
    c.fillStyle = '#8b7355'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = 70 + rnd() * 120 | 0;
      c.fillStyle = `rgb(${v + 20},${v},${v - 25})`; c.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 3);
    }
  }), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
  // on slopes the ground must not show through the road in stripes
  const laid = Object.assign(asphalt.clone(), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, name: asphalt.name });
  const ribbon = (data: ReturnType<typeof laneRibbon>, material: THREE.Material) => {
    if (!data.indices.length) return;                       // wholly under another road
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    g.setIndex(new THREE.BufferAttribute(data.indices, 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  const paint = new THREE.MeshLambertMaterial({ color: 0xe4e4de, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -12 });
  const concrete = new THREE.MeshLambertMaterial({ color: 0x9d9a94, side: THREE.DoubleSide });
  const rail = new THREE.MeshLambertMaterial({ color: 0xb8322a, side: THREE.DoubleSide });
  const water = terrain.map.water ?? 0;
  // lanes lie on the ground, or on the deck where they cross the river
  const lie = (x: number, z: number, y: number) =>
    terrain.riverDistance(x, z) < 80 ? Math.max(y - 0.025, terrain.ground(x, z)) : terrain.ground(x, z);
  // ...and are cut where another road already covers the spot, so two surfaces never lie on each other:
  // the main road wins, then the streets, then the lanes in the order of the list (paved ones first)
  const main = corridor(terrain.road, 6.98, true);
  const streets = STREETS.map(st => streetRect(st));
  const street = (x: number, z: number) => Math.abs(x) > 480 || Math.abs(z) > 480 ? 10
    : streets.reduce((d, r) => Math.min(d, Math.max(r.x0 - x, x - r.x1, r.z0 - z, z - r.z1)), 10);
  const own = terrain.lanes.filter(l => !l.main && !l.bridge);
  const covers = own.map(l => corridor(l.points, l.paved ? 5.98 : 3.98));
  for (const lane of terrain.lanes) {
    if (lane.bridge) continue;
    if (!lane.main) {
      const index = own.indexOf(lane);
      const under = (x: number, z: number) => covers.slice(0, index).reduce((d, c) => Math.min(d, c(x, z)), Math.min(main(x, z), street(x, z)));
      // paint also breaks off where a later road joins
      const joined = (x: number, z: number) => covers.reduce((d, c, i) => i === index ? d : Math.min(d, c(x, z)), Math.min(main(x, z), street(x, z)));
      /** one ribbon for the whole lane, handed out in pieces so off-screen ones are skipped (no overlap at the cuts) */
      const lay = (offsets: number[], lift: number, outside: (x: number, z: number) => number, material: THREE.Material) => {
        const full = laneRibbon(lane.points, offsets, lift, lie), w = offsets.length, row = (w - 1) * 6;
        for (let s = 0; s < lane.points.length - 1; s += 60) {
          const e = Math.min(lane.points.length - 1, s + 60);
          ribbon(clipMesh({ positions: full.positions.slice(s * w * 3, (e + 1) * w * 3), uvs: full.uvs.slice(s * w * 2, (e + 1) * w * 2),
            indices: full.indices.slice(s * row, e * row).map(i => i - s * w) }, outside), material);
        }
      };
      lay(lane.paved ? [6, 4.5, 3, 1.5, 0, -1.5, -3, -4.5, -6] : [4, 2, 0, -2, -4], 0.025, under, lane.paved ? laid : gravel);
      if (lane.paved) for (const side of [1, -1]) lay([side * 5.3 + 0.09, side * 5.3 - 0.09], 0.04, joined, paint);
    }
    // wherever the ground falls away underneath, this is a bridge
    const half = lane.main ? 7.2 : 6.1;
    let span: typeof lane.points = [];
    const build = () => {
      if (span.length > 2) {
        for (const side of [1, -1]) {
          const edge = (lift0: number, lift1: number, material: THREE.Material) => {
            const a = laneRibbon(span, [side * half], lift0).positions, b = laneRibbon(span, [side * half], lift1).positions;
            const faces = new Faces();
            for (let i = 0; i + 5 < a.length; i += 3)
              faces.quad([[a[i], a[i + 1], a[i + 2]], [a[i + 3], a[i + 4], a[i + 5]], [b[i + 3], b[i + 4], b[i + 5]], [b[i], b[i + 1], b[i + 2]]],
                [[0, 0], [1, 0], [1, 1], [0, 1]]);
            const mesh = faces.mesh(material);
            (mesh.material as THREE.Material).vertexColors = false;
            scene.add(mesh);
          };
          edge(-1, 0, concrete);
          edge(0.75, 1.05, rail);
        }
        for (let i = 2; i < span.length - 2; i += 7) {
          const p = span[i], bed = water - 5;
          const pier = new THREE.Mesh(new THREE.BoxGeometry(2.4, p.y - 0.6 - bed, 2.4), concrete);
          pier.position.set(p.x, (p.y - 0.6 + bed) / 2, p.z);
          scene.add(pier);
        }
      }
      span = [];
    };
    for (const p of lane.points) {
      if (p.y - terrain.height(p.x, p.z) > 1.6) span.push(p);
      else build();
    }
    build();
  }

  const wood = new THREE.MeshLambertMaterial({ color: 0xb07b42, side: THREE.DoubleSide });
  for (const r of ramps) {
    const faces = new Faces(), uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const c = rampShape((x, z) => terrain.height(x, z), r.x, r.z, r.yaw, 1.5, 9, 4);
    const p = [0, 1, 2, 3, 4, 5].map(i => [c[i * 3], c[i * 3 + 1] + 0.02, c[i * 3 + 2]]);
    faces.quad([p[0], p[1], p[3], p[2]], uv);
    faces.quad([p[2], p[3], p[5], p[4]], uv, rgb(0xcccccc));
    for (const [i, j, k] of [[0, 4, 2], [1, 3, 5]]) faces.quad([p[i], p[j], p[k], p[k]], uv, rgb(0x888888));
    const mesh = faces.mesh(wood);
    mesh.position.set(r.x, terrain.height(r.x, r.z), r.z);
    mesh.rotation.y = r.yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // speed cameras: two posts and a board over the road
  const steel = new THREE.MeshLambertMaterial({ color: 0x2b2e33 });
  const sign = new THREE.MeshBasicMaterial({ map: canvasTexture(256, 4, c => {
    c.fillStyle = '#ff2d6f'; c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#fff'; c.font = '900 84px system-ui, sans-serif'; c.textAlign = 'center';
    c.fillText('РАДАР', 128, 155);
  }) });
  for (const t of traps) {
    const g = new THREE.Group();
    for (const x of [-7.6, 7.6]) g.add(new THREE.Mesh(new THREE.BoxGeometry(0.25, 6, 0.25).translate(x, 3, 0), steel));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(15.4, 0.2, 0.2).translate(0, 6, 0), steel));
    g.add(new THREE.Mesh(new THREE.BoxGeometry(2.6, 1, 0.1).translate(0, 5.4, 0), sign));
    g.position.set(t.x, terrain.height(t.x, t.z), t.z);
    g.rotation.y = t.yaw;
    scene.add(g);
  }

  const white = new THREE.MeshLambertMaterial({ color: 0xe9ecef });
  const rotors = mills.map(m => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.7, 36, 10).translate(0, 18, 0), white));
    const rotor = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.1, 17, 0.2).translate(0, 8.5, 0), white);
      blade.rotation.z = i * Math.PI * 2 / 3;
      rotor.add(blade);
    }
    rotor.position.set(0, 36, 1.4);
    g.add(rotor);
    g.position.set(m.x, terrain.height(m.x, m.z), m.z);
    g.rotation.y = m.yaw;
    scene.add(g);
    return rotor;
  });
  return (dt: number) => { for (const r of rotors) r.rotation.z += dt * 0.9; };
}
