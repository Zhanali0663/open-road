// Cuts the downloaded pack into one small file per car, standing on the ground, nose along +Z, with
// wheels named wheel_fl/fr/rl/rr. Run once: node scripts/split-cars.ts
// Source: "Generic passenger car pack" by Comrade1280 (Sketchfab), CC BY 4.0.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Matrix4, Vector3, Box3 } from 'three';

const file = readFileSync('downloads/cars2/generic_passenger_car_pack.glb');
const jsonLength = file.readUInt32LE(12);
const gltf = JSON.parse(file.subarray(20, 20 + jsonLength).toString());
const bin = file.subarray(20 + jsonLength + 8);

const NAMES: Record<string, string> = { 'Compact Body': 'compact', 'Coupe Body': 'coupe', 'Hatchback Body': 'hatchback', 'minivan body': 'minivan',
  'Offroad Body': 'offroad', 'Pickup Body': 'pickup', 'Sedan Body': 'sedan', 'Sport body': 'sport', 'SUV Body': 'suv', 'Wagon Body': 'wagon' };
// where the nose points in the body's own axes (checked by looking at each car): the coupe was modelled sideways
const NOSE: Record<string, [number, number, number]> = { coupe: [1, 0, 0] };

interface Part { node: number; world: Matrix4; name: string; box: Box3; }
const parts: Part[] = [];
function walk(i: number, parent: Matrix4) {
  const n = gltf.nodes[i];
  const local = n.matrix ? new Matrix4().fromArray(n.matrix) : new Matrix4();
  const world = parent.clone().multiply(local);
  if (NAMES[n.name] || /^Wheel/.test(n.name ?? '')) {
    if (n.mesh === undefined) {               // the group above the meshes of one body or wheel
      const box = new Box3();
      for (const c of n.children ?? []) {
        const child = gltf.nodes[c];
        for (const p of gltf.meshes[child.mesh].primitives) {
          const a = gltf.accessors[p.attributes.POSITION];
          box.union(new Box3(new Vector3(...a.min), new Vector3(...a.max)).applyMatrix4(world));
        }
      }
      parts.push({ node: i, world, name: n.name, box });
      return;
    }
  }
  for (const c of n.children ?? []) walk(c, world);
}
for (const i of gltf.scenes[0].nodes) walk(i, new Matrix4());

const bodies = parts.filter(p => NAMES[p.name]);
const wheels = parts.filter(p => !NAMES[p.name]);
const centre = (p: Part) => p.box.getCenter(new Vector3());
mkdirSync('public/assets/cars', { recursive: true });

for (const body of bodies) {
  const id = NAMES[body.name], at = centre(body);
  const mine = wheels.filter(w => bodies.every(o => o === body || centre(w).distanceTo(at) <= centre(w).distanceTo(centre(o))));
  if (mine.length !== 4) throw new Error(`${id}: ${mine.length} wheels`);
  // roughly where the nose is (from the body's axes), then exactly from where the wheels stand: some
  // bodies are turned inside their own shape and would otherwise drive sideways
  const hint = new Vector3(...(NOSE[id] ?? [0, -1, 0])).transformDirection(body.world);
  const spots = mine.map(centre);
  const axle = [1, 2, 3].map(i => spots[i].clone().sub(spots[0]).setY(0)).sort((a, b) => a.length() - b.length());
  const nose = axle[1].normalize();               // shortest = across the axle, longest = diagonal
  if (nose.dot(hint) < 0) nose.negate();
  const turned = Math.acos(Math.min(1, Math.abs(nose.dot(hint.setY(0).normalize())))) * 180 / Math.PI;
  const ground = Math.min(...mine.map(w => w.box.min.y));
  // move under the origin, then turn the nose to +Z
  const place = new Matrix4().makeRotationY(-Math.atan2(nose.x, nose.z))
    .multiply(new Matrix4().makeTranslation(-at.x, -ground, -at.z));

  const out = { asset: { version: '2.0', extras: { source: 'Generic passenger car pack by Comrade1280, CC BY 4.0; split into single cars' } },
    scene: 0, scenes: [{ nodes: [] as number[] }], nodes: [] as object[], meshes: [] as object[], materials: [] as object[],
    textures: [] as object[], images: [] as object[], samplers: gltf.samplers, accessors: [] as object[], bufferViews: [] as object[], buffers: [{ byteLength: 0 }] };
  const chunks: Buffer[] = [];
  let length = 0;
  const views = new Map<number, number>(), accessors = new Map<number, number>(), materials = new Map<number, number>(), images = new Map<number, number>();
  const view = (i: number) => {
    if (!views.has(i)) {
      const v = gltf.bufferViews[i];
      const data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      views.set(i, out.bufferViews.push({ ...v, buffer: 0, byteOffset: length }) - 1);
      chunks.push(data, Buffer.alloc((4 - data.length % 4) % 4));
      length += data.length + (4 - data.length % 4) % 4;
    }
    return views.get(i)!;
  };
  const accessor = (i: number) => {
    if (!accessors.has(i)) accessors.set(i, out.accessors.push({ ...gltf.accessors[i], bufferView: view(gltf.accessors[i].bufferView) }) - 1);
    return accessors.get(i)!;
  };
  const texture = (ref: { index: number }) => {
    const t = gltf.textures[ref.index];
    if (!images.has(t.source)) images.set(t.source, out.images.push({ ...gltf.images[t.source], bufferView: view(gltf.images[t.source].bufferView) }) - 1);
    ref.index = out.textures.push({ ...t, source: images.get(t.source) }) - 1;
  };
  const material = (i: number) => {
    if (!materials.has(i)) {
      const m = structuredClone(gltf.materials[i]);
      const pbr = m.pbrMetallicRoughness ?? {};
      for (const ref of [pbr.baseColorTexture, pbr.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]) if (ref) texture(ref);
      materials.set(i, out.materials.push(m) - 1);
    }
    return materials.get(i)!;
  };
  const add = (part: Part, name: string) => {
    const children = gltf.nodes[part.node].children.map((c: number) => {
      const mesh = gltf.meshes[gltf.nodes[c].mesh];
      const primitives = mesh.primitives.map((p: any) => ({ ...p, indices: accessor(p.indices), material: material(p.material),
        attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, accessor(v as number)])) }));
      return out.nodes.push({ mesh: out.meshes.push({ primitives }) - 1 }) - 1;
    });
    out.scenes[0].nodes.push(out.nodes.push({ name, matrix: place.clone().multiply(part.world).elements, children }) - 1);
  };
  add(body, `${id}_body`);
  for (const w of mine) {
    const p = centre(w).applyMatrix4(place);
    add(w, `${id}_wheel_${p.z > 0 ? 'f' : 'r'}${p.x > 0 ? 'l' : 'r'}`);
  }
  out.buffers[0].byteLength = length;
  let json = Buffer.from(JSON.stringify(out));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + length, 8);
  header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(length, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  writeFileSync(`public/assets/cars/${id}.glb`, Buffer.concat([header, json, binHeader, ...chunks]));
  const size = body.box.getSize(new Vector3());
  const shape = mine.map(w => { const size = w.box.clone().applyMatrix4(place).getSize(new Vector3()); return `${size.x.toFixed(2)}/${size.z.toFixed(2)}`; });
  console.log('   turned by', turned.toFixed(1), 'deg; wheels width/length', shape.join(' '));
  console.log(id, (28 + json.length + length) / 1e6 | 0, 'MB', 'size', Math.max(size.x, size.z).toFixed(2), 'x', size.y.toFixed(2), 'nose', nose.toArray().map(v => +v.toFixed(2)));
}
