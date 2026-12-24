// What grows in the farm fields: wheat of three ripenesses, maize and young shoots. Two layers:
// small dense clumps round the camera, and wide ones that fill each field as far as it can be told apart.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { random, type Terrain } from './terrain.ts';
import type { Quality } from './quality.ts';

/** A number for each dot of the screen, to thin one thing out while another comes in. */
export const DOTS = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))';

/** A field of the patchwork (see Terrain.field). */
const FW = 140, FD = 110;
const hash = (i: number, j: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A strip of plants, drawn once and repeated: transparent above, solid at the foot. */
function picture(kind: 'wheat' | 'leaves') {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 128;
  const c = canvas.getContext('2d')!, rnd = random(kind === 'wheat' ? 17 : 23);
  /** drawn three times, so the strip joins up with itself */
  const wrapped = (draw: (shift: number) => void) => { for (const shift of [-256, 0, 256]) draw(shift); };
  c.lineCap = 'round';
  if (kind === 'wheat') {
    // the thick of the stalks, darker down in the shade
    for (let i = 0; i < 260; i++) {
      const x = rnd() * 256, top = 56 + rnd() * 40, lean = (rnd() - 0.5) * 18, light = 34 + rnd() * 24;
      wrapped(s => {
        c.strokeStyle = `hsl(41, 62%, ${light}%)`; c.lineWidth = 3;
        c.beginPath(); c.moveTo(x + s, 130); c.lineTo(x + s + lean, top); c.stroke();
      });
    }
    // ears with their whiskers
    for (let i = 0; i < 80; i++) {
      const x = rnd() * 256, top = 16 + rnd() * 34, lean = (rnd() - 0.5) * 16, light = 58 + rnd() * 20;
      wrapped(s => {
        const ex = x + s + lean, ey = top + 12;
        c.strokeStyle = `hsl(42, 66%, ${light - 18}%)`; c.lineWidth = 2;
        c.beginPath(); c.moveTo(x + s, 130); c.quadraticCurveTo(x + s, 70, ex, ey + 8); c.stroke();
        c.strokeStyle = `hsl(46, 80%, ${light}%)`; c.lineWidth = 1.2;
        for (const a of [-7, 0, 7]) { c.beginPath(); c.moveTo(ex, ey); c.lineTo(ex + a + lean * 0.3, top - 12); c.stroke(); }
        c.fillStyle = `hsl(44, 78%, ${light}%)`;
        c.beginPath(); c.ellipse(ex, ey, 3.6, 12, lean / 45, 0, 7); c.fill();
      });
    }
  } else {
    for (let i = 0; i < 46; i++) {
      const x = i * 256 / 46 + rnd() * 5, top = 14 + rnd() * 40, light = 26 + rnd() * 18;
      wrapped(s => {
        c.strokeStyle = `hsl(92, 52%, ${light}%)`; c.lineWidth = 3;
        c.beginPath(); c.moveTo(x + s, 130); c.lineTo(x + s, top); c.stroke();
        for (let y = 118; y > top; y -= 17) {
          const side = (y + i) % 34 < 17 ? 1 : -1, reach = 12 + rnd() * 12;
          c.fillStyle = `hsl(${88 + rnd() * 14}, 55%, ${light + 6 + rnd() * 10}%)`;
          c.beginPath(); c.moveTo(x + s, y);
          c.quadraticCurveTo(x + s + side * reach * 0.6, y - 20, x + s + side * reach, y - 2);
          c.quadraticCurveTo(x + s + side * reach * 0.5, y - 9, x + s, y + 5);
          c.fill();
        }
        // the pale tassel on top
        c.strokeStyle = `hsl(48, 55%, ${light + 34}%)`; c.lineWidth = 2;
        for (const a of [-6, 0, 6]) { c.beginPath(); c.moveTo(x + s, top + 4); c.lineTo(x + s + a, top - 11); c.stroke(); }
      });
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

/** Upright crossed cards one metre high, their pictures repeated `repeat` times along the width. */
function cards(count: number, width: number, repeat: number) {
  const parts = Array.from({ length: count }, (_, i) => {
    const g = new THREE.PlaneGeometry(width, 1).translate(0, 0.47, 0).rotateY(i * Math.PI / count);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * repeat + i * 0.37);
    return g;
  });
  const g = mergeGeometries(parts);
  const normals = g.attributes.normal;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return g;
}

/** Plants between `from` and `to` metres of the camera (sinking into the ground at both ends), swaying in the wind. */
function material(map: THREE.Texture, time: { value: number }, from: number, to: number) {
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide });
  m.onBeforeCompile = s => {
    s.uniforms.uTime = time;
    s.uniforms.uRange = { value: new THREE.Vector2(from, to) };
    s.vertexShader = 'uniform float uTime;\nuniform vec2 uRange;\nvarying float vAway;\n' + s.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float away = distance(root.xz, cameraPosition.xz);
      vAway = away;
      // near plants and far cards change places through dots (below); only the very far end still sinks
      transformed.y *= step(uRange.x - 14.0, away) * (uRange.y > 100.0 ? 1.0 - smoothstep(uRange.y * 0.8, uRange.y, away) : step(away, uRange.y + 1.0));
      // gusts running over the field
      float gust = sin(uTime * 1.7 + root.x * 0.13 + root.z * 0.09) + 0.4 * sin(uTime * 3.1 + root.x * 0.41 - root.z * 0.33);
      transformed.xz += vec2(0.09, 0.05) * gust * position.y * position.y;`);
    // the picture's colour is mixed with the black of its empty parts in the smaller copies: undo that,
    // and light both sides of a card as the ground is lit
    s.fragmentShader = 'uniform vec2 uRange;\nvarying float vAway;\n' + s.fragmentShader
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      float dots = ${DOTS};
      // the far cards come in as the near plants go out
      if (uRange.x > 0.0 && dots < 1.0 - smoothstep(uRange.x * 0.7, uRange.x, vAway)) discard;
      if (uRange.y < 100.0 && dots >= 1.0 - smoothstep(uRange.y * 0.7, uRange.y, vAway)) discard;`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb /= max(diffuseColor.a, 0.4);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );');
  };
  m.customProgramCacheKey = () => 'crop';
  return m;
}

interface Kind { sheet: 'wheat' | 'leaves'; height: number; colour: THREE.Color; }
const kind = (sheet: Kind['sheet'], height: number, r: number, g: number, b: number): Kind =>
  ({ sheet, height, colour: new THREE.Color(r, g, b) });
const GOLD = [kind('wheat', 1, 0.86, 0.74, 0.52), kind('wheat', 0.92, 0.82, 0.6, 0.38), kind('wheat', 1.08, 0.94, 0.86, 0.7)];
const MAIZE = kind('leaves', 1.6, 0.8, 0.86, 0.62), SHOOTS = kind('wheat', 0.42, 0.3, 0.72, 0.22);

/** `built` says where a house or barn stands: nothing grows through its floor. */
export function addCrops(scene: THREE.Scene, terrain: Terrain, q: Quality, built: (x: number, z: number) => boolean) {
  if (!terrain.town) return (_: THREE.Vector3) => {};
  const R = q.simpleMaterials ? 30 : 55, spacing = q.simpleMaterials ? 1.5 : 1.15;
  const FAR = q.simpleMaterials ? 220 : 380, wide = q.simpleMaterials ? 4.2 : 3.2;
  const time = { value: 0 };
  const sheets = { wheat: picture('wheat'), leaves: picture('leaves') };
  const nearShape = cards(3, spacing * 1.35, 0.8), farShape = cards(2, wide * 1.35, 2);
  const kindOf = (x: number, z: number) => {
    const type = terrain.field(x, z);
    if (type !== 1 && type !== 2) return null;
    const roll = hash(Math.floor(x / FW), Math.floor(z / FD));
    return type === 1 ? GOLD[Math.floor(roll * GOLD.length)] : roll < 0.5 ? MAIZE : SHOOTS;
  };

  const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), size = new THREE.Vector3();
  /** The plant of the grid square (i, j), always the same one; false where nothing grows. */
  const plant = (mesh: THREE.InstancedMesh, i: number, j: number, step: number, sheet?: Kind['sheet']) => {
    const a = hash(i, j), b = hash(j + 57, i - 13);
    const x = (i + 0.15 + a * 0.7) * step, z = (j + 0.15 + b * 0.7) * step;
    const crop = kindOf(x, z);
    if (!crop || (sheet && crop.sheet !== sheet) || built(x, z) || mesh.count >= mesh.instanceMatrix.count) return false;
    const s = crop.height * (0.85 + hash(i - 91, j + 7) * 0.3);
    m.compose(p.set(x, terrain.height(x, z) - 0.07, z), rot.setFromAxisAngle(up, a * 17), size.set(1, s, 1));
    mesh.setMatrixAt(mesh.count, m);
    mesh.setColorAt(mesh.count++, crop.colour);
    return true;
  };

  // --- close by: one mesh for each picture, refilled as the camera moves ---
  const MARGIN = 6, most = Math.ceil(Math.PI * (R + MARGIN) ** 2 / spacing ** 2) + 100;
  const near = (['wheat', 'leaves'] as const).map(sheet => {
    const mesh = new THREE.InstancedMesh(nearShape, material(sheets[sheet], time, -100, R), most);
    mesh.setColorAt(0, GOLD[0].colour);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return { sheet, mesh };
  });
  // the squares round the camera, nearest first: what the front plants hide is then never shaded
  const reach = R + MARGIN, round: [number, number][] = [], cells = Math.ceil(reach / spacing);
  for (let j = -cells; j <= cells; j++)
    for (let i = -cells; i <= cells; i++) if (i * i + j * j <= cells * cells) round.push([i, j]);
  round.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
  const fill = (cx: number, cz: number) => {
    const ci = Math.floor(cx / spacing), cj = Math.floor(cz / spacing);
    for (const { sheet, mesh } of near) {
      mesh.count = 0;
      for (const [i, j] of round) plant(mesh, ci + i, cj + j, spacing, sheet);
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  };

  // --- further off: one mesh for each field, made when first seen and dropped when far behind ---
  const far = { wheat: material(sheets.wheat, time, R, FAR), leaves: material(sheets.leaves, time, R, FAR) };
  const fields = new Map<string, THREE.InstancedMesh | null>();
  const sow = (fi: number, fj: number) => {
    const x0 = fi * FW, z0 = fj * FD, nx = Math.round(FW / wide), nz = Math.round(FD / wide);
    const crop = kindOf(x0 + FW / 2, z0 + FD / 2) ?? kindOf(x0 + 20, z0 + 20) ?? kindOf(x0 + FW - 20, z0 + FD - 20)
      ?? kindOf(x0 + FW - 20, z0 + 20) ?? kindOf(x0 + 20, z0 + FD - 20);
    // young shoots are too low to be seen from far: the ground's colour does for them
    if (!crop || crop === SHOOTS) return null;
    const mesh = new THREE.InstancedMesh(farShape, far[crop.sheet], nx * nz);
    mesh.count = 0;
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) plant(mesh, Math.round(x0 / wide) + i, Math.round(z0 / wide) + j, wide);
    if (!mesh.count) { mesh.dispose(); return null; }
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return mesh;
  };
  /** At most `limit` new fields at a time, nearest first, so that driving never stutters. */
  const spread = (cx: number, cz: number, limit: number) => {
    const wanted: [number, number, number][] = [];
    for (let fj = Math.floor((cz - FAR) / FD); fj <= Math.floor((cz + FAR) / FD); fj++)
      for (let fi = Math.floor((cx - FAR) / FW); fi <= Math.floor((cx + FAR) / FW); fi++) {
        if (fields.has(`${fi}:${fj}`)) continue;
        const d = Math.hypot(Math.max(fi * FW - cx, 0, cx - (fi + 1) * FW), Math.max(fj * FD - cz, 0, cz - (fj + 1) * FD));
        if (d < FAR) wanted.push([d, fi, fj]);
      }
    wanted.sort((a, b) => a[0] - b[0]);
    for (const [, fi, fj] of wanted.slice(0, limit)) fields.set(`${fi}:${fj}`, sow(fi, fj));
  };
  const drop = (cx: number, cz: number) => {
    for (const [key, mesh] of fields) {
      const [fi, fj] = key.split(':').map(Number);
      if (Math.hypot((fi + 0.5) * FW - cx, (fj + 0.5) * FD - cz) < FAR + 240) continue;
      if (mesh) { scene.remove(mesh); mesh.dispose(); }
      fields.delete(key);
    }
  };

  const last = new THREE.Vector2(1e9, 1e9);
  let first = true;
  return (camera: THREE.Vector3) => {
    time.value = performance.now() / 1000 % 3600;
    if (Math.hypot(camera.x - last.x, camera.z - last.y) > MARGIN - 1) {
      last.set(camera.x, camera.z);
      fill(camera.x, camera.z);
      drop(camera.x, camera.z);
    }
    spread(camera.x, camera.z, first ? 99 : 1);
    first = false;
  };
}
