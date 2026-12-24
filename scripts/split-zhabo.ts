// Cuts Daniel Zhabotinsky's cars (Sketchfab, CC BY 4.0) into the game's layout. Run: node scripts/split-zhabo.ts <folder for pictures> pictures|cut [id,id…]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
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

  const out = { asset: { version: '2.0', extras: { source: 'Daniel Zhabotinsky, CC BY 4.0, see CREDITS.md' } }, scene: 0, extensionsUsed: gltf.extensionsUsed as string[] | undefined,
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
        const full = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength), small = `${PICTURES}/${createHash('md5').update(full).digest('hex')}.small`;
        images.set(t.source, out.images.push({ ...image, mimeType: existsSync(small) ? 'image/png' : image.mimeType, bufferView: view(existsSync(small) ? readFileSync(small) : full) }) - 1);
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


// --- the garage cars by Daniel Zhabotinsky: one download each, every wheel a node named ..._Wheel..._FL
const PICTURES = process.argv[2];
const LENGTH: Record<string, number> = { compact07: 3.0,
  olympic95: 4.4, murphy92: 4.9, illinois90: 5.0, tiara83: 4.2, lolita91: 4.0, phoenix93: 4.8, conquer89: 4.9, trinity03: 4.8, exterminator00: 4.6, jdm99: 4.6,
  kiri86: 4.0, riverside: 4.3, frenchvan: 4.3,
  ace: 3.9, kiri10: 4.5, urban: 4.4,   kiri94: 4.4,
  tozzo: 4.5, sigil: 4.6, libeccio: 4.1, asti: 3.9, phoenix: 5.0, duke: 5.1, thunderbolt: 4.8,
  saba: 4.5, nfr: 4.3, apx: 4.5, stinger: 4.4 };
const fileOf = (id: string) => ['downloads/zhabo', 'downloads/zhabo-new'].map(d => `${d}/${id}.glb`).find(f => existsSync(f));
const only = process.argv[4]?.split(',');
const ids = Object.keys(LENGTH).filter(i => fileOf(i) && (!only || only.includes(i)));
if (process.argv[3] === 'pictures') {
  // every picture of every file, once, for the resizing
  for (const id of ids) {
    const { gltf, bin } = load(fileOf(id)!);
    for (const image of gltf.images ?? []) {
      const v = gltf.bufferViews[image.bufferView], full = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      writeFileSync(`${PICTURES}/${createHash('md5').update(full).digest('hex')}.full`, full);
    }
  }
} else for (const id of ids) {
  const length = LENGTH[id], source = load(fileOf(id)!);
  const wheelOf = (name: string) => /steering/i.test(name) ? undefined : name.match(/wheel[a-z]*_?([fr][lr])(?![a-z])/i)?.[1].toLowerCase();
  const found = source.triangles(name => wheelOf(name) ?? (/_\d+$/.test(name) && !wheelOf(name) && !/^Object_/.test(name) ? 'body' : undefined));
  const unseen = (t: Tri) => /badge|numberplate|shadow/i.test(source.gltf.materials[t.material].name);
  for (const m of source.gltf.materials) if (/body_?mat|bodymat|_body$/i.test(m.name)) m.name = 'Body';
  const wheels = ['fl', 'fr', 'rl', 'rr'].map(k => found[k]);
  if (wheels.some(w => !w)) { console.log(id, 'NO WHEELS', Object.keys(found)); continue; }
  const centre = (w: Tri[]) => boxOf(w).getCenter(new Vector3());
  const nose = centre(wheels[0]).add(centre(wheels[1])).sub(centre(wheels[2])).sub(centre(wheels[3]));
  const spots = wheels.map(centre), guess = heading(spots);
  write(id, source, found.body.filter(t => !unseen(t)), wheels, guess.dot(nose) < 0, length);
}
