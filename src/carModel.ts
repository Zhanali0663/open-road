// Loads the car model and reorganises it into: body + 4 wheels, merged by material.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { repaint, rallyKit } from './livery.ts';
import { carById } from './cars.ts';
import { level } from './quality.ts';
import { warm } from './warm.ts';
import { TUNE } from './vehicle.ts';
import type { Vehicle } from './vehicle.ts';

/** Drops triangles too small to change the picture (error below a few millimetres). */
function thin(g: THREE.BufferGeometry, error = 0.004) {
  if (!g.index || g.index.count < 600) return;
  const position = g.attributes.position;
  const points = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) points.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
  const [index] = MeshoptSimplifier.simplify(new Uint32Array(g.index.array), points, 3, 0, error, ['ErrorAbsolute']);
  g.setIndex(new THREE.BufferAttribute(index, 1));
}

const WHEELS = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'];
const HIDDEN = /License|Emblem|Engine|Pedal|Axles/; // logos and parts nobody can see

export interface WheelModel { pivot: THREE.Group; spin: THREE.Group; position: THREE.Vector3; }
export interface CarModel {
  root: THREE.Group; shell: THREE.Group; wheels: WheelModel[]; brakeLights: THREE.MeshStandardMaterial[];
  /** garage cars differ in size: what the physics has to be fitted to */
  radius?: number; halfWidth?: number; halfLength?: number;
  /** top of the body above the road, m: the camera has to see over it */
  height?: number;
  /** the player's own car: always drawn in full */
  player?: boolean;
}

// off where the sun's shadows are redrawn only now and then: a moving car would leave its own one behind
export const carShadows = { on: true };

/** `place` moves each mesh from the file's world space into the space of `target`. */
let lighten = 0;          // how far a simplified surface may stray, m; 0 = as made
function merged(meshes: THREE.Mesh[], place: THREE.Matrix4, target: THREE.Group) {
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const mesh of meshes) {
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld).applyMatrix4(place);
    const material = mesh.material as THREE.Material;
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material)!.push(g);
  }
  for (const [material, list] of groups) {
    if (lighten) for (const g of list) thin(g, lighten);
    // only attributes that every piece has can be merged
    const common = Object.keys(list[0].attributes).filter(a => a !== 'tangent' && list.every(g => g.attributes[a]));
    for (const g of list)
      for (const a of Object.keys(g.attributes)) if (!common.includes(a)) g.deleteAttribute(a);
    const result = mergeGeometries(list);
    const meshList = result ? [result] : list;
    for (const g of meshList) {
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = carShadows.on && !material.transparent;
      mesh.receiveShadow = true;
      target.add(mesh);
    }
  }
}

export async function loadCar(groundOffset: number, simple: boolean, error = simple ? 0.004 : 0,
  textureLimit = 2048, colour?: number): Promise<CarModel> {
  const gltf = await new GLTFLoader().loadAsync('./assets/car/car.glb');
  await shrink(gltf.scene, textureLimit);
  gltf.scene.updateMatrixWorld(true);
  await MeshoptSimplifier.ready;
  lighten = error;

  const body: THREE.Mesh[] = [];
  const parts = WHEELS.map(() => ({ spinning: [] as THREE.Mesh[], fixed: [] as THREE.Mesh[] }));
  const brakeLights = new Set<THREE.MeshStandardMaterial>();

  gltf.scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.MeshPhysicalMaterial;
    if (material.transmission > 0) {
      // real refraction redraws the whole scene — far too slow for a phone
      material.transmission = 0;
      material.transparent = true;
      material.opacity = 0.35;
      material.depthWrite = false;
    }
    if (simple) { material.clearcoat = 0; material.iridescence = 0; }
    if (material.name === 'Brakelight') brakeLights.add(material);
    if (colour !== undefined && material.name.startsWith('Paint 1')) material.color.set(colour);
    let wheel = -1, name = '';
    for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
      name += o.name + ' ';
      const i = WHEELS.indexOf(o.name);
      if (i >= 0) wheel = i;
    }
    if (HIDDEN.test(name)) return;
    if (wheel < 0) body.push(mesh);
    else parts[wheel][/BrakePad/.test(mesh.name) ? 'fixed' : 'spinning'].push(mesh);
  });

  const root = new THREE.Group();
  const shell = new THREE.Group();
  shell.position.y = -groundOffset; // physics origin is the centre of mass
  merged(body, new THREE.Matrix4(), shell);
  // the cabin adds nothing to the car's shadow
  if (simple)
    for (const o of shell.children as THREE.Mesh[])
      if (/Interior|Floormat|Dashboard/.test((o.material as THREE.Material).name)) o.castShadow = false;
  // pivots around the centre of mass, above wheels that stay on the road
  const sprung = new THREE.Group();
  sprung.add(shell);
  root.add(sprung);

  // the file's up-axis conversion, kept when a wheel is taken out of its pose
  const upright = gltf.scene.getObjectByName('BodyUnderside')!.matrixWorld;
  const wheels = parts.map(({ spinning, fixed }, i) => {
    const node = gltf.scene.getObjectByName(WHEELS[i])!;
    // the model is parked with the front wheels turned: undo each wheel's own rotation,
    // otherwise they spin around a crooked axle and wobble
    const unpose = upright.clone().multiply(node.matrixWorld.clone().invert());
    const centre = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    const pivot = new THREE.Group(), spin = new THREE.Group();
    merged(spinning, unpose, spin);
    merged(fixed, unpose, pivot);
    pivot.add(spin);
    root.add(pivot);
    return { pivot, spin, position: centre };
  });

  return { root, shell: sprung, wheels, brakeLights: [...brakeLights] };
}

/** The files carry 2048 px pictures, 67 MB of memory for one car: far more than a car covers on screen. */
async function shrink(scene: THREE.Group, limit: number) {
  const textures = new Set<THREE.Texture>();
  scene.traverse(o => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat())
      for (const value of Object.values(m)) if ((value as THREE.Texture)?.isTexture) textures.add(value as THREE.Texture);
  });
  for (const t of textures) {
    const image = t.image as ImageBitmap, scale = limit / Math.max(image.width, image.height);
    if (scale >= 1) continue;
    t.image = await createImageBitmap(image, { resizeWidth: Math.round(image.width * scale), resizeHeight: Math.round(image.height * scale), resizeQuality: 'high' });
    image.close();
    t.needsUpdate = true;
  }
}

/** Frees everything a car held, on the graphics card too. */
export function disposeCar(parts: THREE.Object3D[]) {
  for (const part of parts) part.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of [mesh.material].flat()) {
      for (const value of Object.values(m)) if ((value as THREE.Texture)?.isTexture) {
        ((value as THREE.Texture).image as ImageBitmap)?.close?.();
        (value as THREE.Texture).dispose();
      }
      m.dispose();
    }
  });
}

/** One of the garage cars: a body and separate wheels. Models: see CREDITS.md. */
export async function loadGarageCar(id: string, groundOffset: number, textureLimit: number, colour?: number, forRoad = true): Promise<CarModel> {
  const model = await readGarageCar(id, groundOffset, textureLimit, colour);
  if (forRoad) { await breathe(); prepare(model); await warm(model.root); }
  return model;
}

/** Lets a frame be drawn in the middle of a long load, so the game slows for an instant instead of stopping. */
const breathe = () => new Promise<void>(done => setTimeout(done));

async function readGarageCar(id: string, groundOffset: number, textureLimit: number, colour?: number): Promise<CarModel> {
  // not cached: only the car being driven stays in memory
  const spec = carById(id);
  if (spec.body === 'concept') {
    // the one very detailed model: thinned hard, to cost about as much as a few ordinary cars
    const model = await loadCar(groundOffset, true, 0.012, textureLimit, colour);
    const size = new THREE.Box3().setFromObject(model.shell);
    return { ...model, radius: model.wheels[0].position.y,
      halfWidth: Math.max(size.max.x, -size.min.x), halfLength: Math.max(size.max.z, -size.min.z) };
  }
  const scene = (await new GLTFLoader().loadAsync(`./assets/cars/${spec.body}.glb`)).scene;
  await shrink(scene, textureLimit);
  const chosen = colour ?? spec.paint;
  if (chosen !== null) {
    const paint = new Set<THREE.Texture>();
    scene.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.map && /^Body/.test(m.name)) paint.add(m.map);
      else if (m && /^Body/.test(m.name)) m.color.set(chosen);   // paint that is a plain colour, not a picture
    });
    for (const t of paint) { await breathe(); await repaint(t, chosen); }
  }
  await breathe();
  scene.updateMatrixWorld(true);
  lighten = 0;
  // parts that are one plain colour share a material, with the colour stored per vertex
  const plain = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.55 });
  const body: THREE.Mesh[] = [], wheelParts: Record<string, THREE.Mesh[]> = {};
  scene.traverse(o => {
    const source = o as THREE.Mesh;
    if (!source.isMesh) return;
    let name = '';
    for (let p: THREE.Object3D | null = source; p; p = p.parent) name += p.name + ' ';
    const mesh = source.clone(false);
    mesh.matrixWorld.copy(source.matrixWorld);
    const material = source.material as THREE.MeshStandardMaterial;
    if (!material.map && !material.transparent) {
      mesh.geometry = source.geometry.clone();
      for (const a of Object.keys(mesh.geometry.attributes)) if (a !== 'position' && a !== 'normal') mesh.geometry.deleteAttribute(a);
      const n = mesh.geometry.attributes.position.count, colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) material.color.toArray(colors, i * 3);
      mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      mesh.material = plain;
    }
    // most files call them wheel_fl, one calls them wheel_front_l
    const wheel = name.match(/wheel_(front_|rear_|[fr])([lr])?(?![a-z])/)?.slice(1).map(part => part?.[0] ?? '').join('');
    if (wheel) (wheelParts[wheel] ??= []).push(mesh); else body.push(mesh);
  });

  const root = new THREE.Group(), shell = new THREE.Group(), sprung = new THREE.Group();
  shell.position.y = -groundOffset;
  if (spec.rally) body.push(...rallyKit(body, spec.rally, plain));
  await breathe();
  merged(body, new THREE.Matrix4(), shell);
  await breathe();
  sprung.add(shell);
  root.add(sprung);
  const bounds = (list: THREE.Mesh[]) => {
    const box = new THREE.Box3();
    // vertex by vertex: the box around a turned box would be wider than the car itself
    const v = new THREE.Vector3();
    for (const m of list) {
      const position = m.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) box.expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld));
    }
    return box;
  };
  const size = bounds(body);
  const centre = (list: THREE.Mesh[]) => bounds(list).getCenter(new THREE.Vector3());
  let radius = 0.33;
  const wheels = ['fl', 'fr', 'rl', 'rr'].map(key => {
    // three-wheelers have one wheel in front: the physics still gets two
    const single = key[0] === 'f' && !!wheelParts.f;
    const list = single ? (key === 'fl' ? wheelParts.f : []) : wheelParts[key] ?? [];
    const at = centre(single ? wheelParts.f : list);
    radius = at.y || radius;
    const track = (key[1] === 'l' ? 1 : -1) * Math.max(0.62, Math.abs(at.x));
    const pivot = new THREE.Group(), spin = new THREE.Group(), shift = new THREE.Group();
    shift.position.x = at.x - track;          // drawn where the model has it, even if the physics stands wider
    merged(list, new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z), spin);
    shift.add(spin);
    pivot.add(shift);
    root.add(pivot);
    return { pivot, spin, position: new THREE.Vector3(track, at.y, at.z) };
  });
  return { root, shell: sprung, wheels, brakeLights: [], radius, height: size.max.y,
    halfWidth: Math.max(size.max.x, -size.min.x), halfLength: Math.max(size.max.z, -size.min.z) };
}

/** Turns the wheels and leans the body the way the physics car is doing it. */
export function pose(model: CarModel, car: Vehicle) {
  model.shell.rotation.set(car.pitch, 0, car.lean);
  car.wheels.forEach((w, i) => {
    const m = model.wheels[i];
    m.pivot.position.set(w.mount.x, w.mount.y - w.length, w.mount.z);
    m.pivot.rotation.y = w.front ? car.steerAngle : 0;
    m.spin.rotation.x = w.spin;
  });
  lodCar(model);
}

/** Where the camera is, set every frame: cars far from it are drawn the cheap way. */
export const eye = new THREE.Vector3();
const FAR_FROM = { low: 6, medium: 14, high: 45 }[level];       // m
const simple = new WeakMap<THREE.Group, THREE.Mesh>();     // by the car's body: the player's is swapped
let farPaint: THREE.MeshStandardMaterial | undefined;
const pixels = new WeakMap<THREE.Texture, ImageData | null>();

/** The picture of a material, small enough to read colours from. */
function sampled(t: THREE.Texture) {
  let data = pixels.get(t);
  if (data !== undefined) return data;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  try { c.drawImage(t.image as CanvasImageSource, 0, 0, 128, 128); data = c.getImageData(0, 0, 128, 128); }
  catch { data = null; }
  pixels.set(t, data);
  return data;
}

/** The whole car as one piece: its pictures turned into colours of the corners, fine detail dropped. */
function simplified(model: CarModel) {
  model.root.updateMatrixWorld(true);
  const toCar = model.root.matrixWorld.clone().invert(), place = new THREE.Matrix4(), turn = new THREE.Matrix3();
  const point = new THREE.Vector3(), uv = new THREE.Vector2(), colour = new THREE.Color(), texel = new THREE.Color();
  const list: THREE.BufferGeometry[] = [];
  for (const part of [model.shell, ...model.wheels.map(w => w.pivot)]) part.traverse(o => {
    const mesh = o as THREE.Mesh, material = mesh.material as THREE.MeshStandardMaterial;
    if (!mesh.isMesh) return;
    const g = mesh.geometry, at = g.attributes.position as THREE.BufferAttribute, normal = g.attributes.normal as THREE.BufferAttribute, map = material.map;
    const data = map && g.attributes.uv ? sampled(map) : null;
    if (map) map.updateMatrix();
    turn.getNormalMatrix(place.multiplyMatrices(toCar, mesh.matrixWorld));
    const positions = new Float32Array(at.count * 3), normals = new Float32Array(at.count * 3), colours = new Float32Array(at.count * 3);
    for (let i = 0; i < at.count; i++) {
      point.fromBufferAttribute(at, i).applyMatrix4(place).toArray(positions, i * 3);
      if (normal) point.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize().toArray(normals, i * 3);
      colour.copy(material.color ?? texel.setScalar(1));
      if (g.attributes.color && material.vertexColors) colour.multiply(texel.fromBufferAttribute(g.attributes.color as THREE.BufferAttribute, i));
      if (data) {
        uv.fromBufferAttribute(g.attributes.uv as THREE.BufferAttribute, i).applyMatrix3(map!.matrix);
        const u = uv.x - Math.floor(uv.x), v = uv.y - Math.floor(uv.y);
        const k = (Math.floor((map!.flipY ? 1 - v : v) * 127.99) * 128 + Math.floor(u * 127.99)) * 4;
        colour.multiply(texel.setRGB(data.data[k] / 255, data.data[k + 1] / 255, data.data[k + 2] / 255, THREE.SRGBColorSpace));
      }
      // glass reads as dark from a distance
      if (material.transparent) colour.multiplyScalar(0.3);
      colour.toArray(colours, i * 3);
    }
    const piece = new THREE.BufferGeometry();
    piece.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    piece.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    piece.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    piece.setIndex(new THREE.BufferAttribute(g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: at.count }, (_, i) => i), 1));
    list.push(piece);
  });
  const whole = mergeGeometries(list)!;
  list.forEach(g => g.dispose());
  thin(whole, 0.03);
  farPaint ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.55 });
  const mesh = new THREE.Mesh(whole, farPaint);
  mesh.castShadow = carShadows.on;
  mesh.receiveShadow = true;
  return mesh;
}

/** Built while the car is being loaded, so nothing is left to do when it first goes far off. Where cars throw
 *  real shadows, the one-piece copy also throws it for the whole car: one drawing call in the shadow pass, not ten. */
function prepare(model: CarModel) {
  for (const w of model.wheels) w.pivot.position.set(w.position.x, w.position.y - TUNE.comHeight, w.position.z);
  const mesh = simplified(model);
  mesh.castShadow = false;
  mesh.visible = false;
  model.root.add(mesh);
  simple.set(model.shell, mesh);
  if (!carShadows.on) return;
  for (const part of [model.shell, ...model.wheels.map(w => w.pivot)]) part.traverse(o => { o.castShadow = false; });
  const shade = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  shade.castShadow = true;
  model.root.add(shade);
}

/** A car far off is one drawing call instead of about ten: the processor's main work with a full field. */
export function lodCar(model: CarModel) {
  const mesh = simple.get(model.shell);
  if (!mesh || model.player) return;
  // a few metres of slack, so a car at the edge does not flicker between the two
  const far = model.root.position.distanceToSquared(eye) > (FAR_FROM - (mesh.visible ? 2 : 0)) ** 2;
  if (far === mesh.visible) return;
  mesh.visible = far;
  model.shell.visible = !far;
  for (const w of model.wheels) w.pivot.visible = !far;
}
