// Everything you see except the car: sky, ground, road, water, plants, rocks.
import * as THREE from 'three';
import { budget } from './render.ts';
import { fixed } from './stream.ts';
import RAPIER from '@dimforge/rapier3d-compat';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Tree } from '@dgreenheck/ez-tree';
import { Terrain, STEP, PAD, MUD, ROAD_HALF, random, noise, smooth, clipMesh, corridor } from './terrain.ts';
import { inTown } from './town.ts';
import { addCrops, DOTS } from './crops.ts';
import { paintGround } from './groundMap.ts';
import type { Quality } from './quality.ts';

const loader = new THREE.TextureLoader();
async function texture(name: string, color: boolean, q: Quality) {
  const t = await loader.loadAsync(`./assets/tex/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = q.anisotropy;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function geometry(data: { positions: Float32Array; indices: Uint32Array; uvs?: Float32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  if (data.uvs) g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1));
  g.computeVertexNormals();
  return g;
}

/** Sky + image lighting. Returns the direction of the sun found in the sky photo. */
export async function addSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer, name: string, q: Quality) {
  const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(`./assets/sky/${q.textures}${name}.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2];
    if (l > best) { best = l; bi = i; }
  }
  // inverse of three's equirectangular lookup
  const u = (bi % width + 0.5) / width, v = 1 - (Math.floor(bi / width) + 0.5) / height;
  const el = Math.max(0.2, (v - 0.5) * Math.PI), az = (u - 0.5) * Math.PI * 2;
  const sun = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  // the sun disc is lit by a real light (with shadows), so take it out of the ambient map
  for (let i = 0; i < data.length; i++) data[i] = Math.min(data[i], 6);
  hdr.needsUpdate = true;
  scene.background = hdr;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  pmrem.dispose();
  return sun;
}

/** The land's own colours (see groundMap.ts): a rough picture at once, the full one when a helper thread has painted it. */
function landPicture(terrain: Terrain) {
  const rough = terrain.cells / 4 + 1, first = new Uint8Array(rough * rough * 4);
  paintGround(terrain, 4, first);
  const uniform = { value: null as unknown as THREE.DataTexture };
  const show = (data: Uint8Array, side: number) => {
    const old = uniform.value;
    const t = uniform.value = new THREE.DataTexture(data, side, side);
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    // once it is on the graphics card there is no use for it here
    t.onUpdate = () => { t.image.data = null as unknown as Uint8Array; t.onUpdate = null; };
    old?.dispose();
  };
  show(first, rough);
  /** no helper threads here: a few rows at a time */
  const byHand = () => {
    const out = new Uint8Array(terrain.n * terrain.n * 4);
    let row = 0;
    const some = () => {
      paintGround(terrain, 1, out, row, row += 6);
      if (row < terrain.n) setTimeout(some, 30); else show(out, terrain.n);
    };
    some();
  };
  try {
    const worker = new Worker(new URL('./groundWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Uint8Array>) => { show(e.data, terrain.n); worker.terminate(); };
    worker.onerror = () => { worker.terminate(); byHand(); };
    worker.postMessage(terrain.pack());
  } catch { byHand(); }
  return uniform;
}

/** Ground material that blends three textures: flat land, steep rock and the road shoulder. */
async function groundMaterials(terrain: Terrain, q: Quality) {
  const names = terrain.map.ground;
  const [base, steep, shoulder, normal] = await Promise.all([
    texture(`${q.textures}${names.base}_diff`, true, q),
    texture(`${q.textures}${names.steep}_diff`, true, q),
    texture(`${q.textures}${names.shoulder}_diff`, true, q),
    q.simpleMaterials || names.base !== 'grass' ? null : texture(`${q.textures}grass_nor_gl`, false, q),
  ]);
  const land = landPicture(terrain);
  // far off the bumps of the grass are too small to be seen: that material does without them
  return [normal, null].map(normalMap => {
    const material = new THREE.MeshLambertMaterial({ map: base, normalMap });
    material.onBeforeCompile = s => {
      s.uniforms.steepMap = { value: steep };
      s.uniforms.shoulderMap = { value: shoulder };
      s.uniforms.landMap = land;
      s.uniforms.uSpan = { value: new THREE.Vector2(1 / terrain.size * terrain.cells / terrain.n, 0.5) };
      s.vertexShader = 'uniform vec2 uSpan;\nvarying vec2 vLand;\nvarying float vSteep;\n' +
        s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          vLand = position.xz * uSpan.x + uSpan.y;
          vSteep = 1.0 - smoothstep(0.7, 0.92, normal.y);`);
      s.fragmentShader = 'uniform sampler2D steepMap;\nuniform sampler2D shoulderMap;\nuniform sampler2D landMap;\nvarying vec2 vLand;\nvarying float vSteep;\n' +
        s.fragmentShader.replace('#include <map_fragment>', `
          vec4 land = texture2D(landMap, vLand);
          // read a little sharper than the card would by itself
          vec3 ground = texture2D(map, vMapUv, -0.4).rgb;
          // two scales of the same photo hide the repetition
          float macro = dot(texture2D(map, vMapUv * 0.071).rgb, vec3(0.333));
          ground *= 0.55 + macro * 2.2;
          ground = mix(ground, texture2D(shoulderMap, vMapUv * 1.3, -0.4).rgb * 1.2, land.a);
          vec3 steepColor = texture2D(steepMap, vMapUv * 0.45).rgb;
          float edge = clamp(vSteep * 2.0 - 0.5 + (macro - 0.2), 0.0, 1.0);
          diffuseColor.rgb *= mix(ground, steepColor * 1.1, edge) * land.rgb * land.rgb * 2.0;
        `);
    };
    material.customProgramCacheKey = () => 'ground';
    // pushed back a little in depth, so roads and yards lying on it never flicker through
    material.polygonOffset = true; material.polygonOffsetFactor = 1; material.polygonOffsetUnits = 6;
    return material;
  });
}

/** Returns a function that picks the ground detail by distance to the edge of each square.
 *  All squares of one detail level are one mesh with room for as many as can be near at once: four drawing calls. */
export async function addGround(scene: THREE.Scene, terrain: Terrain, q: Quality) {
  const materials = await groundMaterials(terrain, q);
  const CHUNK = 64, size = CHUNK * STEP, across = terrain.cells / CHUNK, heights = terrain.heights, n = terrain.n;
  const reach = [Math.min(110, q.groundNear * 0.6), q.groundNear, q.groundNear * 2, q.viewDistance * 1.7];
  // the next level is made ready this much earlier than it is needed
  const AHEAD = 50;
  interface Square { x: number; z: number; ci: number; cj: number; d: number; slots: number[]; shown: number }
  const squares: Square[] = [];
  for (let cj = 0; cj < terrain.cells; cj += CHUNK)
    for (let ci = 0; ci < terrain.cells; ci += CHUNK)
      squares.push({ x: ci * STEP - terrain.size / 2, z: cj * STEP - terrain.size / 2, ci, cj, d: 0, slots: [-1, -1, -1, -1], shown: -1 });

  const levels = [1, 2, 4, 8].map((stride, level) => {
    // one extra ring of points hangs down to hide gaps between detail levels
    const cells = CHUNK / stride, side = cells + 3, points = side * side;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(points * 3), nor = new Float32Array(points * 3), uv = new Float32Array(points * 2);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const index = new Uint32Array((side - 1) ** 2 * 6);
    for (let b = 0, o = 0; b < side - 1; b++)
      for (let a = 0; a < side - 1; a++, o += 6) {
        const k = b * side + a;
        index.set([k, k + side, k + 1, k + 1, k + side, k + side + 1], o);
      }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.boundingBox = new THREE.Box3(); g.boundingSphere = new THREE.Sphere();
    const room = Math.min(squares.length, (Math.floor(2 * (reach[level] + AHEAD) / size) + 2) ** 2);
    const mesh = new THREE.BatchedMesh(room, room * points, room * index.length, materials[level > 1 ? 1 : 0]);
    for (let i = 0; i < room; i++) {
      const id = mesh.addInstance(mesh.addGeometry(g));
      mesh.setVisibleAt(id, false);
    }
    mesh.frustumCulled = false;                // each square is checked on its own
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData.ground = true;
    // drawn after the roads, houses and trees: pixels they cover are then never shaded at all
    mesh.renderOrder = 1;
    scene.add(mesh);
    const owner: (Square | null)[] = Array(room).fill(null);

    const build = (s: Square) => {
      let low = Infinity, high = -Infinity;
      for (let b = 0; b < side; b++)
        for (let a = 0; a < side; a++) {
          const gi = s.ci + Math.min(cells, Math.max(0, a - 1)) * stride, gj = s.cj + Math.min(cells, Math.max(0, b - 1)) * stride;
          const skirt = a === 0 || b === 0 || a === side - 1 || b === side - 1;
          const x = gi * STEP - terrain.size / 2, z = gj * STEP - terrain.size / 2, at = gj * n + gi;
          let y = heights[at];
          // coarse squares must never rise through the road: take the lowest point around
          if (stride > 1 && terrain.distanceToRoad(x, z) < ROAD_HALF + stride * STEP)
            for (let v = Math.max(0, gj - stride); v <= Math.min(terrain.cells, gj + stride); v++)
              for (let u = Math.max(0, gi - stride); u <= Math.min(terrain.cells, gi + stride); u++)
                y = Math.min(y, heights[v * n + u]);
          if (skirt) y -= stride * 0.8;
          low = Math.min(low, y); high = Math.max(high, y);
          const k = b * side + a;
          pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
          uv[k * 2] = x / 7; uv[k * 2 + 1] = z / 7;
          // normals come from the height field so there are no seams between squares
          const nx = heights[gi ? at - 1 : at] - heights[gi < n - 1 ? at + 1 : at], nz = heights[gj ? at - n : at] - heights[gj < n - 1 ? at + n : at];
          const length = Math.hypot(nx, STEP * 2, nz);
          nor[k * 3] = nx / length; nor[k * 3 + 1] = STEP * 2 / length; nor[k * 3 + 2] = nz / length;
        }
      g.boundingBox!.min.set(s.x, low, s.z); g.boundingBox!.max.set(s.x + size, high, s.z + size);
      g.boundingBox!.getBoundingSphere(g.boundingSphere!);
      // an empty place, or the one of the square left furthest behind
      let slot = owner.indexOf(null);
      if (slot < 0) {
        slot = 0;
        for (let i = 1; i < room; i++) if (owner[i]!.d > owner[slot]!.d) slot = i;
        show(owner[slot]!, -1, level);
        owner[slot]!.slots[level] = -1;
      }
      owner[slot] = s;
      s.slots[level] = slot;
      mesh.setGeometryAt(slot, g);
    };
    return { mesh, build };
  });
  /** Shows a square at `level`, or hides it if it is shown at the level `only`. */
  function show(s: Square, level: number, only = s.shown) {
    if (s.shown === level || s.shown !== only) return;
    if (s.shown >= 0) levels[s.shown].mesh.setVisibleAt(s.slots[s.shown], false);
    if (level >= 0) levels[level].mesh.setVisibleAt(s.slots[level], true);
    s.shown = level;
  }

  const last = new THREE.Vector3(Infinity, 0, 0);
  let first = true, waiting = false;
  return (camera: THREE.Vector3) => {
    if (!waiting && camera.distanceToSquared(last) < 9) return;
    last.copy(camera);
    waiting = false;
    for (const s of squares) s.d = Math.hypot(Math.max(0, s.x - camera.x, camera.x - s.x - size), Math.max(0, s.z - camera.z, camera.z - s.z - size));
    // one new piece a frame, the most needed first, to avoid stutter; everything at once only at the start
    let next: Square | null = null, make = 0, urge = Infinity;
    for (const s of squares) {
      const level = reach.findIndex(r => s.d < r), soon = reach.findIndex(r => s.d < r + AHEAD);
      for (const l of [level, soon]) if (l >= 0 && s.slots[l] < 0) {
        if (first) { levels[l].build(s); continue; }
        waiting = true;
        const bare = s.slots.every(i => i < 0), hurry = (bare ? 0 : l === level ? 1e4 : 2e4) + s.d;
        if (hurry < urge) { urge = hurry; next = s; make = l; }
      }
    }
    if (next) levels[make].build(next);
    for (const s of squares) {
      const level = reach.findIndex(r => s.d < r);
      show(s, level < 0 ? -1 : s.slots[level] >= 0 ? level : s.slots.findIndex(i => i >= 0));
    }
    first = false;
  };
}

export async function addRoad(scene: THREE.Scene, terrain: Terrain, q: Quality) {
  const [map, normal] = await Promise.all([
    texture(`${q.textures}asphalt_diff`, true, q),
    texture(`${q.textures}asphalt_nor_gl`, false, q),
  ]);
  const asphalt = new THREE.MeshLambertMaterial({ map, normalMap: normal, color: 0x9a9aa2, side: THREE.DoubleSide });
  const scaled = (data: ReturnType<Terrain['ribbon']>) => {
    for (let i = 0; i < data.uvs.length; i++) data.uvs[i] /= 6;
    return geometry(data);
  };
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  asphalt.name = 'asphalt';
  const n = terrain.road.length, PIECE = 120;
  const paint = (color: number) => new THREE.MeshLambertMaterial({
    color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2,
  });
  const white = paint(0xe4e4de), yellow = paint(0xf0b020), red = paint(0xc8261c);
  // edge lines and kerbs break off where a street or country road joins
  const joined = (x: number, z: number) => terrain.sideRoad(x, z);
  const paintBeside = (data: ReturnType<Terrain['ribbon']>, material: THREE.Material) => {
    const cut = clipMesh(data, joined);
    if (cut.indices.length) add(geometry(cut), material);
  };
  for (let s = 0; s < n; s += PIECE) {
    const to = Math.min(n, s + PIECE);
    add(scaled(terrain.ribbon([7, 3.5, 0, -3.5, -7], 0.015, s, to)), asphalt);
    for (const side of [1, -1])
      paintBeside(terrain.ribbon([side * 6.1 + 0.1, side * 6.1 - 0.1], 0.03, s, to), white);
  }
  for (let s = 0; s < n - 3; s += 6)
    add(geometry(terrain.ribbon([0.11, -0.11], 0.03, s, s + 3)), yellow);

  // red and white kerbs through the corners
  const kerbs: THREE.BufferGeometry[][] = [[], []];
  for (let s = 0; s < n; s += 2) {
    const d0 = terrain.road[(s + 8) % n].clone().sub(terrain.road[s]);
    const d1 = terrain.road[s].clone().sub(terrain.road[(s - 8 + n) % n]);
    if (Math.abs(Math.atan2(d1.z * d0.x - d1.x * d0.z, d1.x * d0.x + d1.z * d0.z)) < 0.28) continue;
    for (const side of [1, -1])
    {
      const cut = clipMesh(terrain.ribbon([side * 7 + 0.55, side * 7 - 0.55], 0.045, s, s + 2), joined);
      if (cut.indices.length) kerbs[(s / 2) % 2].push(geometry(cut));
    }
  }
  kerbs.forEach((list, i) => {
    for (let k = 0; k < list.length; k += 60) add(mergeGeometries(list.slice(k, k + 60)), i ? white : red);
  });

  // (the reflector posts along the lap can be knocked over, so they live in props.ts)

  // drift pad
  const disc = new THREE.CircleGeometry(PAD.r, 64).rotateX(-Math.PI / 2);
  const uv = disc.attributes.uv, pos = disc.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
  const padMat = asphalt.clone();
  padMat.polygonOffset = true; padMat.polygonOffsetFactor = 1;
  add(disc.translate(PAD.x, terrain.padHeight, PAD.z), padMat);

  // start line
  const checker = document.createElement('canvas');
  checker.width = 256; checker.height = 32;
  const ctx = checker.getContext('2d')!;
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#111' : '#eee';
      ctx.fillRect(i * 16, j * 16, 16, 16);
    }
  const lineTex = new THREE.CanvasTexture(checker);
  lineTex.colorSpace = THREE.SRGBColorSpace;
  const line = add(new THREE.PlaneGeometry(13, 1.6).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: lineTex, polygonOffset: true, polygonOffsetFactor: -4 }));
  line.position.set(0, terrain.road[terrain.nearestRoadIndex(0, -40)].y + 0.035, -40);

  if (terrain.town) return asphalt;
  // a sign that shows where the mud is
  const signY = terrain.height(MUD.x - MUD.r, MUD.z);
  const board = document.createElement('canvas');
  board.width = 256; board.height = 96;
  const b = board.getContext('2d')!;
  b.fillStyle = '#5b3a1e'; b.fillRect(0, 0, 256, 96);
  b.fillStyle = '#fff'; b.font = '900 52px system-ui, sans-serif';
  b.textAlign = 'center'; b.textBaseline = 'middle'; b.fillText('← ГРЯЗЬ', 128, 50);
  const boardTex = new THREE.CanvasTexture(board);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  const sign = add(new THREE.PlaneGeometry(4, 1.5),
    new THREE.MeshStandardMaterial({ map: boardTex, side: THREE.DoubleSide }));
  sign.position.set(9.5, Math.max(signY, terrain.height(9.5, -15)) + 2, -15);
  sign.rotation.y = Math.PI;
  return asphalt;
}

/** Start gate and guard rails on the outside of sharp corners. */
export function addRoadside(scene: THREE.Scene, terrain: Terrain, world: RAPIER.World) {
  const metal = new THREE.MeshStandardMaterial({ color: 0xaab0b6, metalness: 0.85, roughness: 0.4 });
  const rails: THREE.BufferGeometry[] = [];
  const n = terrain.road.length, STEP_I = 3;
  const q = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  /** One length of guard rail from `a` to `b`, solid. */
  function rail(a: THREE.Vector3, b: THREE.Vector3) {
    const dir = b.clone().sub(a), len = dir.length();
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    const mid = a.clone().add(b).multiplyScalar(0.5);
    m.compose(mid.clone().setY(mid.y + 0.62), q, one);
    rails.push(new THREE.BoxGeometry(0.09, 0.32, len + 0.05).applyMatrix4(m));
    rails.push(new THREE.BoxGeometry(0.14, 0.8, 0.14).translate(a.x, a.y + 0.35, a.z));
    fixed(world, mid.x, mid.z, RAPIER.ColliderDesc.cuboid(0.12, 0.6, len / 2)
      .setTranslation(mid.x, mid.y + 0.5, mid.z).setRotation(q).setFriction(0.3).setRestitution(0.3));
  }
  for (let i = 0; i < n; i += STEP_I) {
    const d0 = terrain.road[(i + 8) % n].clone().sub(terrain.road[i]);
    const d1 = terrain.road[i].clone().sub(terrain.road[(i - 8 + n) % n]);
    const turn = Math.atan2(d1.z * d0.x - d1.x * d0.z, d1.x * d0.x + d1.z * d0.z); // + = right turn
    if (Math.abs(turn) < 0.3) continue;
    if (terrain.town && Math.abs(terrain.road[i].x) < 480 && Math.abs(terrain.road[i].z) < 500) continue;
    const off = turn > 0 ? 9 : -9;
    const a = terrain.road[i].clone().addScaledVector(terrain.side(i), off);
    const b = terrain.road[(i + STEP_I) % n].clone().addScaledVector(terrain.side(i + STEP_I), off);
    if (Math.hypot(a.x - PAD.x, a.z - PAD.z) < PAD.r + 4) continue;
    if (Math.hypot(a.x - MUD.x, a.z - MUD.z) < MUD.r + 6) continue;
    // never cross the road elsewhere, nor fence off a side road
    if ([a, b, a.clone().lerp(b, 0.5)].some(p => terrain.distanceToRoad(p.x, p.z) < ROAD_HALF + 1 || terrain.sideRoad(p.x, p.z) < 0.6)) continue;
    rail(a, b);
  }
  // mountain and hill roads: a rail wherever the land falls away beside the asphalt
  const own = terrain.town ? terrain.lanes.filter(l => !l.main && !l.bridge) : [];
  const covers = own.map(l => corridor(l.points, l.paved ? 6 : 4));
  const loop = terrain.town ? corridor(terrain.road, 7, true) : null;
  own.forEach(lane => {
    if (!lane.paved) return;
    const pts = lane.points;
    for (let i = 2; i < pts.length - 4; i += 2) {
      const p = pts[i], next = pts[i + 2], len = Math.hypot(next.x - p.x, next.z - p.z) || 1;
      const nx = (next.z - p.z) / len, nz = -(next.x - p.x) / len;
      if (terrain.riverDistance(p.x, p.z) < 90 || inTown(p.x, p.z)) continue;
      for (const side of [7.4, -7.4]) {
        if (terrain.height(p.x + nx * side * 1.9, p.z + nz * side * 1.9) > p.y - 3) continue;
        const a = new THREE.Vector3(p.x + nx * side, p.y, p.z + nz * side), b = new THREE.Vector3(next.x + nx * side, next.y, next.z + nz * side);
        // never across a junction or the next leg of a hairpin
        if ([a, b, a.clone().lerp(b, 0.5)].some(v => loop!(v.x, v.z) < 1.2 || covers.some(c => c(v.x, v.z) < 1.1))) continue;
        rail(a, b);
      }
    }
  });

  // merge in groups along the lap so off-screen parts are skipped
  for (let i = 0; i < rails.length; i += 80) {
    const mesh = new THREE.Mesh(mergeGeometries(rails.slice(i, i + 80)), metal);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // start gate
  const y = terrain.height(0, -40);
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c2026, metalness: 0.6, roughness: 0.45 });
  const posts = new THREE.Mesh(mergeGeometries([-8, 8].map(x =>
    new THREE.CylinderGeometry(0.28, 0.34, 7, 12).translate(x, y + 3.5, -40))), dark);
  posts.castShadow = true;
  scene.add(posts);
  for (const x of [-8, 8])
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.5, 0.34).setTranslation(x, y + 3.5, -40));

  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 96;
  const c = canvas.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 1024, 0);
  g.addColorStop(0, '#ff2d6f'); g.addColorStop(1, '#ff9a1f');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 96);
  c.fillStyle = '#fff'; c.font = 'italic 900 64px system-ui, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('OPEN ROAD FESTIVAL', 512, 52);
  const sign = new THREE.CanvasTexture(canvas);
  sign.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.MeshStandardMaterial({ map: sign, roughness: 0.6 });
  // box faces: +x, -x, +y, -y, +z, -z — the banner is readable from both sides
  const banner = new THREE.Mesh(new THREE.BoxGeometry(16.6, 1.5, 0.25), [dark, dark, dark, dark, face, face]);
  banner.position.set(0, y + 6.5, -40);
  banner.castShadow = true;
  scene.add(banner);
}

/** Sea or lakes. Returns a function that makes the waves move. */
export function addWater(scene: THREE.Scene, level: number, size: number) {
  // a tileable wave pattern turned into a normal map
  const S = 128, data = new Uint8Array(S * S * 4);
  const h = (x: number, y: number) => {
    let sum = 0;
    for (const [fx, fy, a] of [[3, 1, 1], [-2, 5, 0.6], [7, -4, 0.35], [11, 9, 0.2]])
      sum += Math.sin((x * fx + y * fy) / S * Math.PI * 2) * a;
    return sum;
  };
  const n = new THREE.Vector3();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      n.set(h(x - 1, y) - h(x + 1, y), h(x, y - 1) - h(x, y + 1), 1.6).normalize();
      data.set([(n.x + 1) * 127.5, (n.y + 1) * 127.5, (n.z + 1) * 127.5, 255], (y * S + x) * 4);
    }
  const waves = new THREE.DataTexture(data, S, S);
  waves.wrapS = waves.wrapT = THREE.RepeatWrapping;
  waves.magFilter = THREE.LinearFilter;
  waves.minFilter = THREE.LinearMipmapLinearFilter;
  waves.generateMipmaps = true;
  waves.repeat.set(size / 15, size / 15);
  waves.needsUpdate = true;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({
      color: 0x0e4a5c, roughness: 0.07, metalness: 0.35, normalMap: waves,
      normalScale: new THREE.Vector2(0.35, 0.35), transparent: true, opacity: 0.9, envMapIntensity: 1.4,
    }));
  water.position.y = level;
  scene.add(water);
  return (dt: number) => { waves.offset.x += dt * 0.25; waves.offset.y += dt * 0.11; };
}

type Parts = { geometry: THREE.BufferGeometry; material: THREE.Material }[];
interface Variant { parts: Parts; height: number; radius: number; }

/** Small mip levels average the holes into the leaves and the alpha test then eats them: a tree would look
 *  thinner the farther it is. Making alpha stronger with the mip level keeps it equally full at any distance. */
function keepCoverage(material: THREE.Material) {
  material.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      vec2 texel = vMapUv * vec2(textureSize(map, 0));
      float mip = 0.5 * log2(max(1.0, max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
      diffuseColor.a *= 1.0 + mip * 0.22;`);
  };
  material.customProgramCacheKey = () => 'leaves';
}

/** The same tree for the middle distance, at under half the triangles: every other leaf, drawn larger,
 *  where it was, and a rougher trunk. Outline and colour stay, so the change cannot be seen. */
function lighter(parts: Parts): Parts {
  const [wood, leaves] = parts;
  const branches = wood.geometry.clone();
  const indices = new Uint32Array(branches.index!.array);
  const target = Math.floor(indices.length * 0.3 / 3) * 3;
  const [few] = MeshoptSimplifier.simplify(indices, new Float32Array(branches.attributes.position.array), 3, target, 0.03);
  branches.setIndex(new THREE.BufferAttribute(few, 1));

  // one leaf is two crossed cards: eight points in a row
  const source = leaves.geometry, LEAF = 8, count = source.attributes.position.count / LEAF;
  const thinned = new THREE.BufferGeometry(), keep = Math.ceil(count / 2);
  for (const [name, a] of Object.entries(source.attributes)) {
    const from = a.array as Float32Array, size = a.itemSize, data = new Float32Array(keep * LEAF * size);
    for (let i = 0; i < keep; i++) data.set(from.subarray(i * 2 * LEAF * size, (i * 2 + 1) * LEAF * size), i * LEAF * size);
    thinned.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  const at = thinned.attributes.position, centre = new THREE.Vector3(), point = new THREE.Vector3();
  const index: number[] = [];
  for (let i = 0; i < keep; i++) {
    const first = i * LEAF;
    centre.set(0, 0, 0);
    for (let k = 0; k < LEAF; k++) centre.add(point.fromBufferAttribute(at, first + k));
    centre.divideScalar(LEAF);
    for (let k = 0; k < LEAF; k++) {
      point.fromBufferAttribute(at, first + k).sub(centre).multiplyScalar(1.35).add(centre);
      at.setXYZ(first + k, point.x, point.y, point.z);
    }
    // the first leaf's triangles are the pattern for all
    for (let k = 0; k < 12; k++) index.push(source.index!.getX(k) + first);
  }
  thinned.setIndex(index);
  return [{ geometry: branches, material: wood.material }, { geometry: thinned, material: leaves.material }];
}

function makeVariant(preset: string, height: number, seed: number, q: Quality): Variant {
  const tree = new Tree();
  tree.loadPreset(preset);
  const o = tree.options;
  o.seed = seed;
  // lighter geometry than the library defaults, phones have to draw thousands of these
  const sections = o.branch.sections as unknown as Record<string, number>;
  const segments = o.branch.segments as unknown as Record<string, number>;
  const detail = q.textures ? 0.55 : 0.35;
  for (const k in sections) sections[k] = Math.max(1, Math.round(sections[k] * detail));
  for (const k in segments) segments[k] = Math.max(3, Math.round(segments[k] * 0.6));
  o.leaves.count = Math.max(1, Math.round(o.leaves.count * q.leaves));
  o.leaves.size *= 1 / Math.sqrt(q.leaves);
  tree.generate();

  const box = new THREE.Box3().setFromObject(tree);
  const scale = height / (box.max.y - box.min.y);
  const parts = [tree.branchesMesh, tree.leavesMesh].map((mesh, i) => {
    const source = mesh.material as THREE.MeshPhongMaterial;
    const material = new THREE.MeshLambertMaterial({ map: source.map, color: source.color });
    if (i === 1) {
      material.alphaTest = 0.4;
      material.side = THREE.DoubleSide;
      material.color.multiplyScalar(1.5);
      // a little own light, like sun shining through the leaves
      material.emissive.set(0x1c2a08);
      material.emissiveMap = source.map;
      material.alphaToCoverage = q.antialias;          // soft leaf edges up close
      keepCoverage(material);
    }
    return { geometry: mesh.geometry.clone().scale(scale, scale, scale), material };
  });
  return { parts, height, radius: Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * scale };
}

/** Photograph a tree once; far away it is drawn as two crossed pictures instead of thousands of triangles.
 *  The pictures are taken under the very light of the scene, one from each side they are seen from, and shown
 *  unlit: so a far tree has the same colours as the real one it turns into. */
function makeImpostor(renderer: THREE.WebGLRenderer, v: Variant, world: THREE.Scene) {
  const scene = new THREE.Scene();
  for (const p of v.parts) scene.add(new THREE.Mesh(p.geometry, p.material));
  const sun = world.children.find(o => (o as THREE.DirectionalLight).isDirectionalLight) as THREE.DirectionalLight;
  const light = new THREE.DirectionalLight(sun.color, sun.intensity);
  scene.add(light);
  scene.environment = world.environment;
  const camera = new THREE.OrthographicCamera(-v.radius, v.radius, v.height, 0, 0.1, v.radius * 4);
  // linear, unclipped colours: the screen's tone curve is applied when the picture is drawn, as for all else
  const target = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, samples: 4 });
  target.texture.generateMipmaps = true;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  target.texture.anisotropy = 4;
  const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  renderer.setClearColor(0x3c5a1e, 0);
  const towards = new THREE.Vector3().copy(sun.position).sub(sun.target.position).normalize();
  target.scissorTest = true;
  [0, Math.PI / 2].forEach((yaw, i) => {
    camera.position.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(v.radius * 2);
    camera.rotation.set(0, yaw, 0);
    light.position.copy(towards);
    target.viewport.set(i * 256, 0, 256, 512);
    target.scissor.copy(target.viewport);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
  });
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear, alpha);

  const planes = [0, Math.PI / 2].map((yaw, i) => {
    const a = new THREE.PlaneGeometry(v.radius * 2, v.height).translate(0, v.height / 2, 0).rotateY(yaw);
    const uv = a.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (uv.getX(k) + i) / 2);
    return a;
  });
  const material = new THREE.MeshBasicMaterial({ map: target.texture, alphaTest: 0.4, side: THREE.DoubleSide });
  keepCoverage(material);
  return { geometry: mergeGeometries(planes), material };
}

// A picture of a tree turns into the tree itself through a fine screen of dots, over the last metres of its
// reach: nothing jumps, and only the few trees inside that band are drawn twice.
const BAND = 18;
function dissolve(material: THREE.Material, reach: { value: number }, far: boolean) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (s, r) => {
    before.call(material, s, r);
    s.uniforms.uReach = reach;
    s.vertexShader = 'varying float vAway;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vAway = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz);`);
    s.fragmentShader = 'uniform float uReach;\nvarying float vAway;\n' + s.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (${DOTS} ${far ? '<' : '>='} 1.0 - smoothstep(uReach - ${BAND}.0, uReach, vAway)) discard;`);
  };
  material.customProgramCacheKey = () => `${key} ${far ? 'comes' : 'goes'}`;
  material.needsUpdate = true;
}

export interface Forest { update(camera: THREE.Camera): void; }

export async function addForest(
  scene: THREE.Scene, terrain: Terrain, world: RAPIER.World,
  renderer: THREE.WebGLRenderer, q: Quality,
  blocked: (x: number, z: number) => boolean = () => false,
  planted: { x: number; z: number; yaw: number }[] = [],
): Promise<Forest> {
  const def = terrain.map;
  const variants = def.trees.map(([preset, height], i) => makeVariant(preset, height, 11 + i * 10, q));
  // bark and leaf pictures load in the background; wait before photographing them
  await new Promise<void>(resolve => {
    const ready = () => variants.every(v => v.parts.every(p => {
      const img = (p.material as THREE.MeshLambertMaterial).map?.image as HTMLImageElement | undefined;
      return !!img && img.complete !== false && img.width > 0;
    }));
    const started = performance.now();
    const check = () => (ready() || performance.now() - started > 8000 ? resolve() : setTimeout(check, 50));
    check();
  });
  await MeshoptSimplifier.ready;
  const middle = variants.map(v => lighter(v.parts));
  const impostors = variants.map(v => makeImpostor(renderer, v, scene));
  const sunLight = scene.children.find(o => (o as THREE.DirectionalLight).isDirectionalLight) as THREE.DirectionalLight;
  const noon = sunLight.intensity;

  const rnd = random(1234);
  const CELL = 320, cols = Math.ceil(terrain.size / CELL);
  interface Item { x: number; z: number; species: number; matrix: THREE.Matrix4; far: THREE.InstancedMesh; slot: number; }
  const cells: Item[][] = Array.from({ length: cols * cols }, () => []);
  const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const total = def.trees.reduce((s, t) => s + t[2], 0);
  const lowest = def.water === null ? -1e9 : def.water + 1.2;
  let placed = 0;
  // the leafy kinds only, smaller than in the wild
  const leafy = def.trees.map((t, i) => [t[0], i] as const).filter(([name]) => /Oak|Aspen|Ash/.test(name)).map(([, i]) => i);
  for (const t of planted) {
    const species = leafy.length ? leafy[Math.floor(t.yaw) % leafy.length] : 0, s = 0.55 + (t.yaw % 1) * 0.25;
    const y = terrain.height(t.x, t.z) - 0.15;
    m.compose(new THREE.Vector3(t.x, y, t.z), rot.setFromAxisAngle(up, t.yaw), new THREE.Vector3(s, s, s));
    cells[Math.floor((t.x + terrain.size / 2) / CELL) + cols * Math.floor((t.z + terrain.size / 2) / CELL)]
      .push({ x: t.x, z: t.z, species, matrix: m.clone(), far: null!, slot: 0 });
    fixed(world, t.x, t.z, RAPIER.ColliderDesc.cylinder(2, 0.25).setTranslation(t.x, y + 2, t.z));
  }
  for (let tries = 0; placed < def.treeCount && tries < def.treeCount * 14; tries++) {
    const x = (rnd() - 0.5) * (terrain.size - 30), z = (rnd() - 0.5) * (terrain.size - 30);
    let pick = rnd() * total;
    const species = def.trees.findIndex(t => (pick -= t[2]) <= 0);
    const s = 0.7 + rnd() * 0.6, turn = rnd() * 7, keep = rnd();
    const road = terrain.distanceToRoad(x, z), y = terrain.height(x, z) - 0.15;
    if (road < 13 || y < lowest || y > 120 || noise(x / 130 + 20, z / 130) < 0.45) continue;
    if (Math.hypot(x - MUD.x, z - MUD.z) < MUD.r + 8 && !terrain.town) continue;
    if (blocked(x, z)) continue;
    if (terrain.height(x + 3, z) - terrain.height(x - 3, z) > 5) continue;
    placed++;
    const bush = def.trees[species][1] < 3;
    const solid = !bush && road < 45;
    // trees you can crash into exist on every graphics level; only scenery is thinned out
    if (!solid && keep > q.treeShare) continue;
    m.compose(new THREE.Vector3(x, y, z), rot.setFromAxisAngle(up, turn), new THREE.Vector3(s, s, s));
    const c = Math.floor((x + terrain.size / 2) / CELL) + cols * Math.floor((z + terrain.size / 2) / CELL);
    cells[c].push({ x, z, species, matrix: m.clone(), far: null!, slot: 0 });
    if (solid) fixed(world, x, z, RAPIER.ColliderDesc.cylinder(2, 0.3 * s).setTranslation(x, y + 2, z));
  }

  // far away: flat pictures, one drawing call for each kind (a few thousand flat cards cost the graphics card nothing)
  impostors.forEach((impostor, s) => {
    const list = cells.flat().filter(t => t.species === s);
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(impostor.geometry, impostor.material, list.length);
    list.forEach((t, i) => { t.far = mesh; t.slot = i; mesh.setMatrixAt(i, t.matrix); });
    mesh.frustumCulled = false;
    scene.add(mesh);
  });

  // how far out the real trees stand just now
  const reach = { value: q.treeDetail - 7 };
  for (const impostor of impostors) dissolve(impostor.material, reach, true);
  for (const v of variants) for (const p of v.parts) dissolve(p.material, reach, false);

  // close by: the real 3D trees, only the nearest ones: the full tree around the car, a lighter one beyond
  const instanced = (parts: Parts) => parts.map(p => {
    const mesh = new THREE.InstancedMesh(p.geometry, p.material, q.maxNearTrees);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  });
  const full = variants.map(v => instanced(v.parts)), light = middle.map(instanced);
  const all = cells.flat();
  const nothing = new THREE.Matrix4().makeScale(0, 0, 0);
  let shown: Item[] = [];
  const last = new THREE.Vector2(1e9, 1e9);

  const refresh = (cx: number, cz: number) => {
    for (const t of shown) { t.far.setMatrixAt(t.slot, t.matrix); t.far.instanceMatrix.needsUpdate = true; }
    const r2 = q.treeDetail ** 2;
    shown = all.filter(t => (t.x - cx) ** 2 + (t.z - cz) ** 2 < r2)
      .sort((a, b) => (a.x - cx) ** 2 + (a.z - cz) ** 2 - (b.x - cx) ** 2 - (b.z - cz) ** 2)
      .slice(0, Math.round(q.maxNearTrees * budget.far));
    // fewer than the circle holds: the screen of dots then sits where they end (the car may move 6 m on)
    const full = shown.length < Math.round(q.maxNearTrees * budget.far);
    const last = shown[shown.length - 1];
    reach.value = (full || !last ? q.treeDetail : Math.hypot(last.x - cx, last.z - cz)) - 7;
    for (const t of shown) {
      if (Math.hypot(t.x - cx, t.z - cz) > reach.value - BAND - 7) continue;     // its picture is still needed
      t.far.setMatrixAt(t.slot, nothing);
      t.far.instanceMatrix.needsUpdate = true;
    }
  };

  // Of those, only the ones the camera can see are drawn (and the closest, whose shadows it can see):
  // more than half of them are behind it.
  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), ball = new THREE.Sphere();
  const seen = new THREE.Matrix4();
  const cull = (camera: THREE.Camera) => {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const counts = variants.map(() => [0, 0]);
    const { x: cx, z: cz } = camera.position, around = q.shadowRange * 0.8, detail = q.treeClose;
    for (const t of shown) {
      const d = Math.hypot(t.x - cx, t.z - cz), v = variants[t.species], e = t.matrix.elements, s = Math.hypot(e[0], e[1], e[2]);
      if (d > around) {
        ball.center.set(t.x, e[13] + v.height * s / 2, t.z);
        ball.radius = Math.max(v.height / 2, v.radius) * s * 1.2 + 4;      // room for the camera to turn a little
        if (!frustum.intersectsSphere(ball)) continue;
      }
      const far = d < detail ? 0 : 1;
      const n = counts[t.species][far]++;
      for (const mesh of (far ? light : full)[t.species]) mesh.setMatrixAt(n, t.matrix);
    }
    [full, light].forEach((level, far) => level.forEach((meshes, s) => meshes.forEach(mesh => {
      mesh.count = counts[s][far];
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    })));
  };

  return {
    update(camera) {
      let changed = false;
      if (Math.hypot(camera.position.x - last.x, camera.position.z - last.y) > 6) {
        last.set(camera.position.x, camera.position.z);
        refresh(last.x, last.y);
        changed = true;
      }
      camera.updateMatrixWorld();
      // turned or moved enough to matter
      if (changed || camera.matrixWorld.elements.some((v, i) => Math.abs(v - seen.elements[i]) > (i > 11 ? 1.5 : 0.03))) {
        seen.copy(camera.matrixWorld);
        cull(camera);
      }
      // the far pictures dim with the weather, as the lit things do
      const bright = 0.5 * scene.environmentIntensity + 0.5 * sunLight.intensity / noon;
      for (const i of impostors) i.material.color.setScalar(bright);
    },
  };
}

/** Photo-scanned rocks, simplified to what each graphics level can afford. */
export async function addRocks(scene: THREE.Scene, terrain: Terrain, world: RAPIER.World, q: Quality,
  blocked: (x: number, z: number) => boolean = () => false) {
  const def = terrain.map;
  await MeshoptSimplifier.ready;
  const models = await Promise.all(def.rocks.map(async name => {
    const gltf = await new GLTFLoader().loadAsync(`./assets/models/${name}/${name}.gltf`);
    gltf.scene.updateMatrixWorld(true);
    let mesh!: THREE.Mesh;
    gltf.scene.traverse(o => { if ((o as THREE.Mesh).isMesh) mesh ??= o as THREE.Mesh; });
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const positions = new Float32Array(g.attributes.position.array);
    const indices = new Uint32Array(g.index!.array);
    const target = Math.max(240, Math.floor(indices.length * q.rockDetail / 3) * 3);
    let [result] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.08);
    if (result.length > target * 2.5) [result] = MeshoptSimplifier.simplifySloppy(indices, positions, 3, null, target, 0.1);
    g.setIndex(new THREE.BufferAttribute(result, 1));
    // one metre across, sitting slightly in the ground
    g.computeBoundingBox();
    const box = g.boundingBox!, size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const k = 1 / Math.max(size.x, size.z);
    g.translate(-c.x, -box.min.y - size.y * 0.18, -c.z).scale(k, k, k);
    const source = mesh.material as THREE.MeshStandardMaterial;
    const material = q.simpleMaterials
      ? new THREE.MeshLambertMaterial({ map: source.map })
      : new THREE.MeshStandardMaterial({ map: source.map, normalMap: source.normalMap, roughness: 0.9 });
    if (def.id === 'desert') material.color.setRGB(1.35, 0.85, 0.6);
    // the same rock in a few hundred triangles, for when it is only some pixels high: shares the points
    const few = 1500;
    // on the low levels the rock is that light already: a second copy would only cost a draw
    if (result.length <= few * 2) return { geometry: g, far: null, material, height: size.y * k };
    let [coarse] = MeshoptSimplifier.simplify(result, positions, 3, few, 0.15);
    if (coarse.length > few * 2) [coarse] = MeshoptSimplifier.simplifySloppy(result, positions, 3, null, few, 0.2);
    const far = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(g.attributes)) far.setAttribute(name, attribute);
    far.setIndex(new THREE.BufferAttribute(coarse, 1));
    return { geometry: g, far, material, height: size.y * k };
  }));

  const rnd = random(77);
  const CELL = 256, cols = Math.ceil(terrain.size / CELL);
  const lists = new Map<string, THREE.Matrix4[]>();
  const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < def.rockCount; i++) {
    // half of the rocks line the road, where you can see them
    let x: number, z: number;
    if (i % 2) {
      const k = Math.floor(rnd() * terrain.road.length), p = terrain.road[k], side = terrain.side(k);
      const off = (11 + rnd() * 22) * (rnd() < 0.5 ? -1 : 1);
      x = p.x + side.x * off; z = p.z + side.z * off;
    } else {
      x = (rnd() - 0.5) * (terrain.size - 40); z = (rnd() - 0.5) * (terrain.size - 40);
    }
    const species = Math.floor(rnd() * models.length);
    const big = rnd() < 0.08;
    const s = big ? 5 + rnd() * 9 : 0.7 + rnd() * 2.6;
    const turn = rnd() * 7;
    const road = terrain.distanceToRoad(x, z);
    if (road < ROAD_HALF + 4 + s / 2 || blocked(x, z)) continue;
    if (Math.hypot(x - MUD.x, z - MUD.z) < MUD.r + 8) continue;
    const y = terrain.height(x, z);
    m.compose(new THREE.Vector3(x, y, z), rot.setFromAxisAngle(up, turn), new THREE.Vector3(s, s, s));
    const cell = Math.floor((x + terrain.size / 2) / CELL) + cols * Math.floor((z + terrain.size / 2) / CELL);
    const key = `${species}:${cell}`;
    if (!lists.has(key)) lists.set(key, []);
    lists.get(key)!.push(m.clone());
    if (s > 1.2 && road < 45)
      fixed(world, x, z, RAPIER.ColliderDesc.ball(s * 0.36).setTranslation(x, y + models[species].height * s * 0.1, z));
  }
  const groups = models.map((model, species) => {
    const list = [...lists].filter(([key]) => Number(key.split(':')[0]) === species).flatMap(([, matrices]) => matrices);
    const [near, far] = [model.geometry, model.far ?? model.geometry].map(geometry => {
      const mesh = new THREE.InstancedMesh(geometry, model.material, Math.max(1, list.length));
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      return mesh;
    });
    const rocks = list.map(matrix => ({ matrix, at: new THREE.Vector3().setFromMatrixPosition(matrix), size: matrix.getMaxScaleOnAxis(),
      reach: model.far ? 28 * matrix.getMaxScaleOnAxis() : 0 }));
    return { near, far, rocks };
  });
  const last = new THREE.Vector3(Infinity, 0, 0);
  return (camera: THREE.Vector3) => {
    if (camera.distanceToSquared(last) < 16) return;
    last.copy(camera);
    for (const { near, far, rocks } of groups) {
      let close = 0, away = 0;
      for (const r of rocks) {
        const d = camera.distanceTo(r.at);
        if (d < r.reach) near.setMatrixAt(close++, r.matrix);
        // a stone is not drawn once it is only a few pixels high
        else if (d < Math.min(q.viewDistance, 60 + r.size * 130) * budget.far) far.setMatrixAt(away++, r.matrix);
      }
      // an empty group is not drawn at all
      near.count = close; far.count = away;
      near.visible = close > 0; far.visible = away > 0;
      near.instanceMatrix.needsUpdate = far.instanceMatrix.needsUpdate = true;
    }
  };
}

/** Tufts of grass around the camera: they are what makes the ground stop looking like a flat picture. */
export function addGrass(scene: THREE.Scene, terrain: Terrain, q: Quality,
  blocked: (x: number, z: number) => boolean = () => false, built: (x: number, z: number) => boolean = () => false) {
  const tufts = addTufts(scene, terrain, q, blocked), crops = addCrops(scene, terrain, q, built);
  return (camera: THREE.Vector3) => { tufts(camera); crops(camera); };
}

function addTufts(scene: THREE.Scene, terrain: Terrain, q: Quality,
  blocked: (x: number, z: number) => boolean = () => false) {
  const color = terrain.map.grassTint;
  if (!q.grass || color === null) return (_: THREE.Vector3) => {};
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rnd = random(5);
  for (let i = 0; i < 90; i++) {
    const x = 40 + rnd() * 176, lean = (rnd() - 0.5) * 90, h = 90 + rnd() * 160, w = 3 + rnd() * 5;
    const shade = 150 + rnd() * 105;
    const gradient = ctx.createLinearGradient(0, 256, 0, 256 - h);
    gradient.addColorStop(0, `rgb(${shade * 0.45},${shade * 0.45},${shade * 0.4})`);
    gradient.addColorStop(1, `rgb(${shade},${shade},${shade * 0.85})`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(x - w, 256);
    ctx.quadraticCurveTo(x, 256 - h * 0.6, x + lean, 256 - h);
    ctx.quadraticCurveTo(x + w * 0.4, 256 - h * 0.55, x + w, 256);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const a = new THREE.PlaneGeometry(1.1, 0.62).translate(0, 0.29, 0);
  const g = mergeGeometries([a, a.clone().rotateY(Math.PI / 3), a.clone().rotateY(-Math.PI / 3)]);
  const normals = g.attributes.normal;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  const material = new THREE.MeshLambertMaterial({ map, color, alphaTest: 0.45, side: THREE.DoubleSide });
  // Every tuft has its own distance at which it is gone, so the grass thins out instead of ending in a line;
  // over its last metres it dissolves through dots. That reaches further than one circle for the same number.
  const R = q.grassRadius * 1.35, most = Math.ceil(q.grass * 1.2);
  material.onBeforeCompile = s => {
    s.vertexShader = 'attribute float aEnd;\nvarying float vGone;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vGone = smoothstep(aEnd - 12.0, aEnd, distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz));
      transformed.y *= 1.0 - 0.35 * vGone;`);
    s.fragmentShader = 'varying float vGone;\n' + s.fragmentShader
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (vGone > ${DOTS}) discard;`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );');
  };
  material.customProgramCacheKey = () => 'grass';
  const ends = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
  g.setAttribute('aEnd', ends);
  const mesh = new THREE.InstancedMesh(g, material, most);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  scene.add(mesh);

  const spacing = Math.sqrt(Math.PI * q.grassRadius ** 2 / q.grass);      // as thick underfoot as before
  const last = new THREE.Vector2(1e9, 1e9);
  const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), size = new THREE.Vector3();
  const lowest = terrain.map.water === null ? -1e9 : terrain.map.water + 0.8;
  return (camera: THREE.Vector3) => {
    if (Math.hypot(camera.x - last.x, camera.z - last.y) < 6) return;
    last.set(camera.x, camera.z);
    let n = 0;
    const i0 = Math.floor((camera.x - R) / spacing), j0 = Math.floor((camera.z - R) / spacing);
    for (let j = j0; j < j0 + 2 * R / spacing && n < most; j++)
      for (let i = i0; i < i0 + 2 * R / spacing && n < most; i++) {
        // the same spot always grows the same tuft
        const jitter = noise(i * 13.7, j * 9.1), jitter2 = noise(i * 7.3 + 40, j * 11.9);
        const x = (i + jitter * 1.6) * spacing, z = (j + jitter2 * 1.6) * spacing;
        const d = Math.hypot(x - camera.x, z - camera.z);
        // the car may go 6 m before the next refill
        const end = R * 0.45 + noise(i * 31.7 + 11, j * 27.3 + 5) * R * 0.55;
        if (d > end + 7 || terrain.distanceToRoad(x, z) < ROAD_HALF + 2.2 || terrain.mud(x, z) > 0.3 || blocked(x, z)) continue;
        const y = terrain.height(x, z);
        if (y < lowest || Math.abs(terrain.height(x + 2, z) - y) > 1.2) continue;
        const s = 0.55 + noise(x / 5, z / 5) * 0.9;
        m.compose(p.set(x, y - 0.04, z), rot.setFromAxisAngle(up, jitter * 40), size.set(s, s, s));
        ends.setX(n, end);
        mesh.setMatrixAt(n++, m);
      }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = ends.needsUpdate = true;
  };
}
