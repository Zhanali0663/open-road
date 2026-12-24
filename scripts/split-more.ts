// Cuts single cars out of the two later downloads, in the same layout as split-cars.ts: standing on the
// ground, nose along +Z, a body and four wheels. Run once: node scripts/split-more.ts
// Sources, both by Comrade1280 on Sketchfab, CC BY 4.0: "Jaguar XJ220 1991", "Generic civil service vehicles pack".
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4, Matrix3, Vector3, Vector2, Quaternion, Box3 } from 'three';

interface Tri { p: Vector3[]; n: Vector3[]; uv: Vector2[]; material: number }
const WHEEL_KEYS = ['fl', 'fr', 'rl', 'rr'];

function load(path: string) {
  const file = readFileSync(path);
  const jsonLength = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + jsonLength).toString());
  const bin = file.subarray(20 + jsonLength + 8);
  const read = (i: number): number[][] => {
    const a = gltf.accessors[i], v = gltf.bufferViews[a.bufferView];
    const size = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
    const [bytes, get] = ({ 5126: [4, 'readFloatLE'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5121: [1, 'readUInt8'] } as Record<number, [number, string]>)[a.componentType];
    const stride = v.byteStride ?? size * bytes, at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return Array.from({ length: a.count }, (_, k) => Array.from({ length: size }, (_, c) => (bin as any)[get](at + k * stride + c * bytes)));
  };
  // every triangle of the subtree, in world space, under the name of the car it belongs to
  const triangles = (carOf: (name: string, parent: string) => string | undefined) => {
    const cars: Record<string, Tri[]> = {};
    const walk = (i: number, parent: Matrix4, parentName: string, car?: string) => {
      const o = gltf.nodes[i];
      const local = o.matrix ? new Matrix4().fromArray(o.matrix) : new Matrix4().compose(new Vector3(...(o.translation ?? [0, 0, 0]) as [number, number, number]),
        new Quaternion(...(o.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]), new Vector3(...(o.scale ?? [1, 1, 1]) as [number, number, number]));
      const world = parent.clone().multiply(local), turn = new Matrix3().getNormalMatrix(world);
      car ??= carOf(o.name, parentName);
      if (o.mesh !== undefined && car) for (const primitive of gltf.meshes[o.mesh].primitives) {
        const at = primitive.attributes;
        const position = read(at.POSITION), normal = read(at.NORMAL), uv = at.TEXCOORD_0 === undefined ? null : read(at.TEXCOORD_0);
        const index = read(primitive.indices).map(x => x[0]);
        for (let t = 0; t < index.length; t += 3) {
          const corners = index.slice(t, t + 3);
          // a mirrored node turns its triangles inside out
          if (world.determinant() < 0) corners.reverse();
          (cars[car] ??= []).push({ material: primitive.material,
            p: corners.map(k => new Vector3().fromArray(position[k]).applyMatrix4(world)),
            n: corners.map(k => new Vector3().fromArray(normal[k]).applyMatrix3(turn).normalize()),
            uv: corners.map(k => uv ? new Vector2().fromArray(uv[k]) : new Vector2()) });
        }
      }
      for (const c of o.children ?? []) walk(c, world, o.name, car);
    };
    for (const i of gltf.scenes[0].nodes) walk(i, new Matrix4(), '');
    return cars;
  };
  return { gltf, bin, triangles };
}

const boxOf = (tris: Tri[]) => { const box = new Box3(); for (const t of tris) for (const p of t.p) box.expandByPoint(p); return box; };

/** Triangles that touch each other, as separate pieces. */
function pieces(tris: Tri[]) {
  const ids = new Map<string, number>(), root: number[] = [];
  const find = (x: number): number => root[x] === x ? x : (root[x] = find(root[x]));
  const keys = tris.map(t => t.p.map(p => {
    const key = `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
    if (!ids.has(key)) { ids.set(key, root.length); root.push(root.length); }
    return ids.get(key)!;
  }));
  for (const k of keys) for (const e of [1, 2]) root[find(k[e])] = find(k[0]);
  const out = new Map<number, Tri[]>();
  tris.forEach((t, i) => { const r = find(keys[i][0]); (out.get(r) ?? out.set(r, []).get(r)!).push(t); });
  return [...out.values()];
}

/** Which way the car points, found from where its four wheels stand. */
function heading(spots: Vector3[]) {
  const from = [1, 2, 3].map(i => spots[i].clone().sub(spots[0]).setY(0)).sort((a, b) => a.length() - b.length());
  // from the middle of one axle to the middle of the other: the front and rear tracks differ
  const along = from[1].normalize(), sorted = [...spots].sort((a, b) => a.dot(along) - b.dot(along));
  return sorted[2].clone().add(sorted[3]).sub(sorted[0]).sub(sorted[1]).setY(0).normalize();
}

function write(id: string, source: ReturnType<typeof load>, body: Tri[], wheels: Tri[][], flip: boolean, length?: number) {
  const { gltf, bin } = source;
  const spots = wheels.map(w => boxOf(w).getCenter(new Vector3()));
  const nose = heading(spots);
  if (flip) nose.negate();
  const middle = spots.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(4);
  const ground = boxOf(wheels.flat()).min.y;
  const turn = new Matrix4().makeRotationY(-Math.atan2(nose.x, nose.z));
  const size = boxOf(body.map(t => ({ ...t, p: t.p.map(p => p.clone().applyMatrix4(turn)) }))).getSize(new Vector3());
  const scale = length ? length / size.z : 1;
  const place = new Matrix4().makeScale(scale, scale, scale).multiply(turn).multiply(new Matrix4().makeTranslation(-middle.x, -ground, -middle.z));
  const normals = new Matrix3().setFromMatrix4(turn);
  for (const t of [...body, ...wheels.flat()]) { t.p.forEach(p => p.applyMatrix4(place)); t.n.forEach(n => n.applyMatrix3(normals)); }

  const out = { asset: { version: '2.0', extras: { source: 'Sketchfab, see CREDITS.md; split into single cars' } }, scene: 0, extensionsUsed: gltf.extensionsUsed as string[] | undefined,
    scenes: [{ nodes: [] as number[] }], nodes: [] as object[], meshes: [] as object[], materials: [] as any[], textures: [] as object[],
    images: [] as object[], samplers: gltf.samplers, accessors: [] as object[], bufferViews: [] as object[], buffers: [{ byteLength: 0 }] };
  const chunks: Buffer[] = [];
  let total = 0;
  const view = (data: Buffer) => {
    const pad = (4 - data.length % 4) % 4;
    const index = out.bufferViews.push({ buffer: 0, byteOffset: total, byteLength: data.length }) - 1;
    chunks.push(data, Buffer.alloc(pad));
    total += data.length + pad;
    return index;
  };
  const images = new Map<number, number>(), materials = new Map<number, number>();
  const material = (i: number) => {
    if (materials.has(i)) return materials.get(i)!;
    const m = structuredClone(gltf.materials[i]);
    const pbr = m.pbrMetallicRoughness ?? {};
    // extension textures are not carried over, and clearcoat is too dear for a weak video chip
    delete m.extensions;
    // some bodies are marked see-through in the pack: blended paint is drawn in the wrong order and looks torn open
    if (m.alphaMode === 'BLEND' && !/glass|decal/i.test(m.name)) m.alphaMode = 'MASK';
    // the loader repaints whatever is called Body
    if (m.name === 'body') { m.name = 'Body'; pbr.baseColorFactor = [1, 1, 1, 1]; }
    for (const ref of [pbr.baseColorTexture, pbr.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]) {
      if (!ref) continue;
      const t = gltf.textures[ref.index];
      if (!images.has(t.source)) {
        const image = gltf.images[t.source], v = gltf.bufferViews[image.bufferView];
        images.set(t.source, out.images.push({ ...image, bufferView: view(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)) }) - 1);
      }
      ref.index = out.textures.push({ ...t, source: images.get(t.source) }) - 1;
    }
    materials.set(i, out.materials.push(m) - 1);
    return materials.get(i)!;
  };
  const accessor = (values: number[], size: number, bounds = false) => {
    const data = Float32Array.from(values);
    const a: Record<string, unknown> = { bufferView: view(Buffer.from(data.buffer)), componentType: 5126, count: values.length / size, type: size === 3 ? 'VEC3' : 'VEC2' };
    if (bounds) {
      a.min = [0, 1, 2].map(c => values.reduce((m, v, k) => k % 3 === c ? Math.min(m, v) : m, Infinity));
      a.max = [0, 1, 2].map(c => values.reduce((m, v, k) => k % 3 === c ? Math.max(m, v) : m, -Infinity));
    }
    return out.accessors.push(a) - 1;
  };
  const add = (tris: Tri[], name: string) => {
    const by = new Map<number, Tri[]>();
    for (const t of tris) (by.get(t.material) ?? by.set(t.material, []).get(t.material)!).push(t);
    const primitives = [...by].map(([m, list]) => ({ material: material(m), attributes: {
      POSITION: accessor(list.flatMap(t => t.p.flatMap(p => p.toArray())), 3, true),
      NORMAL: accessor(list.flatMap(t => t.n.flatMap(n => n.toArray())), 3),
      TEXCOORD_0: accessor(list.flatMap(t => t.uv.flatMap(u => u.toArray())), 2) } }));
    out.scenes[0].nodes.push(out.nodes.push({ name, mesh: out.meshes.push({ primitives }) - 1 }) - 1);
  };
  add(body, `${id}_body`);
  for (const w of wheels) { const p = boxOf(w).getCenter(new Vector3()); add(w, `${id}_wheel_${p.z > 0 ? 'f' : 'r'}${p.x > 0 ? 'l' : 'r'}`); }
  const names = new Set(wheels.map(w => { const p = boxOf(w).getCenter(new Vector3()); return (p.z > 0 ? 'f' : 'r') + (p.x > 0 ? 'l' : 'r'); }));
  if (!WHEEL_KEYS.every(k => names.has(k))) throw new Error(`${id}: wheels ${[...names]}`);
  out.buffers[0].byteLength = total;
  let json = Buffer.from(JSON.stringify(out));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + total, 8);
  header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(total, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  writeFileSync(`public/assets/cars/${id}.glb`, Buffer.concat([header, json, binHeader, ...chunks]));
  const after = boxOf(body).getSize(new Vector3());
  console.log(id, ((28 + json.length + total) / 1e6).toFixed(1), 'MB', after.toArray().map(v => v.toFixed(2)).join(' x '), body.length + wheels.flat().length, 'triangles');
}

// --- the pack: a tyre is a round piece standing on the ground; whatever sits inside it turns with it
const pack = load('downloads/civil/civil.glb');
const fleet = pack.triangles((name, parent) => parent === 'RootNode' ? name : undefined);
for (const [from, id, flip] of [['police_sedan', 'police', false], ['taxi', 'taxi', false], ['postvan', 'postvan', true],
  ['ambulance', 'ambulance', true], ['citybus', 'citybus', false], ['fire_truck', 'firetruck', false], ['garbage_truck', 'garbage', true],
  ['school_bus', 'schoolbus', true], ['towtruck', 'towtruck', false], ['rdservtruck', 'roadservice', true]] as const) {
  const parts = pieces(fleet[from]).map(tris => ({ tris, box: boxOf(tris) }));
  const floor = Math.min(...parts.map(p => p.box.min.y));
  let tyres = parts.filter(p => p.box.min.y - floor < 0.08 && p.tris.length >= 400).map(p => ({ count: p.tris.length, size: p.box.getSize(new Vector3()), at: p.box.getCenter(new Vector3()) }));
  // two rear axles: the game has four wheels, so the front pair and the rearmost pair turn and the middle one stays on the body
  if (tyres.length === 6) {
    const front = [...tyres].sort((a, b) => a.count - b.count).slice(0, 2);
    const nose = front[0].at.clone().add(front[1].at).divideScalar(2);
    tyres = [...front, ...tyres.filter(t => !front.includes(t)).sort((a, b) => b.at.distanceTo(nose) - a.at.distanceTo(nose)).slice(0, 2)];
  }
  if (tyres.length !== 4) throw new Error(`${from}: ${tyres.length} tyres`);
  const wheels: Tri[][] = tyres.map(() => []), body: Tri[] = [];
  for (const part of parts) {
    const size = part.box.getSize(new Vector3()), at = part.box.getCenter(new Vector3());
    const i = tyres.findIndex(t => at.distanceTo(t.at) < 0.22 && size.y <= t.size.y * 1.02 && Math.max(size.x, size.z) <= Math.max(t.size.x, t.size.z) * 1.05);
    (i < 0 ? body : wheels[i]).push(...part.tris);
  }
  write(id, pack, body, wheels, flip);
}

// --- the Jaguar: tyres, rims and discs are one mesh each for all four corners
const cat = load('downloads/jaguar/jaguar.glb');
const all = cat.triangles(name => name === 'RootNode' || name === 'ground' ? undefined : 'jaguar').jaguar
  .filter(t => cat.gltf.materials[t.material].name !== 'material');
const turning = all.filter(t => /^(tyre|rims|disk)$/.test(cat.gltf.materials[t.material].name));
const rest = all.filter(t => !turning.includes(t));
const centre = boxOf(turning).getCenter(new Vector3());
const corners = new Map<string, Tri[]>();
for (const t of turning) {
  const key = `${t.p[0].x > centre.x}${t.p[0].z > centre.z}`;
  (corners.get(key) ?? corners.set(key, []).get(key)!).push(t);
}
// it is parked with the front wheels turned: put them straight, where the brake disc is narrowest
for (const [key, wheel] of corners) {
  if (!key.endsWith('true')) continue;
  const disc = wheel.filter(t => cat.gltf.materials[t.material].name === 'disk').flatMap(t => t.p);
  const at = boxOf(wheel).getCenter(new Vector3()), up = new Vector3(0, 1, 0);
  const width = (angle: number) => { const x = disc.map(p => p.clone().sub(at).applyAxisAngle(up, angle).x); return Math.max(...x) - Math.min(...x); };
  let best = 0;
  for (let a = -0.6; a <= 0.6; a += 0.005) if (width(a) < width(best)) best = a;
  for (const t of wheel) { t.p.forEach(p => p.sub(at).applyAxisAngle(up, best).add(at)); t.n.forEach(n => n.applyAxisAngle(up, best)); }
  console.log('front wheel was turned', (best * 180 / Math.PI).toFixed(1), 'deg');
}
write('jaguar', cat, rest, [...corners.values()], true, 4.93);

// --- "Low Poly Vehicle Mini Pack" by Vladek: three cars taken; the rest are repaints, a second van on the same body and an armoured carrier.
// Each body has one mesh holding all of its wheels.
const mini = load('downloads/mini/low_poly_vehicle_mini_pack.glb');
const PICKED: Record<string, string> = { 'pickup_body.002': 'ute', 'sedan_body.001': 'saloon', 'van_body_extra1': 'minibus' };
const whole = mini.triangles(name => PICKED[name]);
const rubber = mini.triangles((name, parent) => /wheel/.test(name) ? PICKED[parent] : undefined);
for (const id of Object.values(PICKED)) {
  // bodies and wheels share materials: a triangle is a wheel's if it stands exactly where one does
  const key = (t: Tri) => t.p.map(v => `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`).join(';');
  const spinning = new Set(rubber[id].map(key));
  const body = whole[id].filter(t => !spinning.has(key(t)));
  const size = boxOf(body).getSize(new Vector3()), long = size.x > size.z ? 'x' : 'z', wide = long === 'x' ? 'z' : 'x';
  // pieces that share a middle are one wheel; the lugs of a tyre are loose pieces 0.4 m out from it
  const wheels: { at: Vector3; tris: Tri[] }[] = [];
  for (const part of pieces(rubber[id]).sort((a, b) => b.length - a.length)) {
    const at = boxOf(part).getCenter(new Vector3()), mine = wheels.find(w => w.at.distanceTo(at) < 0.55);
    if (mine) mine.tris.push(...part); else wheels.push({ at, tris: [...part] });
  }
  wheels.sort((a, b) => a.at[long] - b.at[long]);
  const ends = [...wheels.slice(0, 2), ...wheels.slice(-2)];
  for (const w of wheels) if (!ends.includes(w)) body.push(...w.tris);   // middle axles do not turn
  const across = ends.map(w => w.at[wide]);
  if (Math.max(...across) - Math.min(...across) < 1) throw new Error(`${id}: wheels not found (${wheels.length})`);
  write(id, mini, body, ends.map(w => w.tris), false);
}

/** Fewer triangles for a model that is too fine for the laptop, keeping paint seams and materials. */
function thin(tris: Tri[], ratio: number) {
  const out: Tri[] = [];
  const by = new Map<number, Tri[]>();
  for (const t of tris) (by.get(t.material) ?? by.set(t.material, []).get(t.material)!).push(t);
  for (const [material, list] of by) {
    const ids = new Map<string, number>(), corner: [Tri, number][] = [], index: number[] = [];
    for (const t of list) for (let k = 0; k < 3; k++) {
      const key = [...t.p[k].toArray(), ...t.n[k].toArray(), ...t.uv[k].toArray()].map(v => v.toFixed(3)).join();
      if (!ids.has(key)) { ids.set(key, corner.length); corner.push([t, k]); }
      index.push(ids.get(key)!);
    }
    const positions = Float32Array.from(corner.flatMap(([t, k]) => t.p[k].toArray()));
    const [kept] = MeshoptSimplifier.simplify(Uint32Array.from(index), positions, 3, Math.floor(index.length * ratio / 3) * 3, 0.01);
    for (let i = 0; i < kept.length; i += 3) {
      const c = [0, 1, 2].map(k => corner[kept[i + k]]);
      out.push({ material, p: c.map(([t, k]) => t.p[k].clone()), n: c.map(([t, k]) => t.n[k].clone()), uv: c.map(([t, k]) => t.uv[k].clone()) });
    }
  }
  return out;
}

await MeshoptSimplifier.ready;
// --- five single downloads; every wheel is a node of its own, so it is found by name. flip is judged by eye
for (const [file, id, root, wheelName, length, flip] of [
  ['generic_sport_car_low_poly', 'veloce', /^r8_4$/, /^r8\.00\d_\d$/, 4.45, false],
  ['алы', 'aero', /^mc\.Body_4$/, /^mc-wheel/, 4.55, false],
  ['тах', 'azura', /./, /^WH_[FR][LR]$/, 4.4, true],
  ['нш', 'granturismo', /./, /^Coupe-Wheel/, 4.6, true],
  ['milano_95_racemod_-_low_poly_model', 'milano', /./, /^Milano95_WheelSport_[FR][LR]$/, 3.8, true]] as const) {
  const source = load(`downloads/sport/${file}.glb`);
  const unseen = (t: Tri) => /shadow|^(interior|media|mechanics)$/i.test(source.gltf.materials[t.material].name);
  const whole = source.triangles(name => root.test(name) ? 'car' : undefined).car.filter(t => !unseen(t));
  const wheels = Object.values(source.triangles((name, parent) => wheelName.test(name) && !wheelName.test(parent) && (root.source === "." || root.test(parent)) ? name : undefined));
  if (wheels.length !== 4) throw new Error(`${id}: ${wheels.length} wheels`);
  const key = (t: Tri) => t.p.map(v => `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`).join(';');
  const spinning = new Set(wheels.flat().map(key));
  const body = whole.filter(t => !spinning.has(key(t)));
  const ratio = id === 'granturismo' ? 0.45 : 1;
  write(id, source, ratio < 1 ? thin(body, ratio) : body, ratio < 1 ? wheels.map(w => thin(w, ratio)) : wheels, flip, length);
}
