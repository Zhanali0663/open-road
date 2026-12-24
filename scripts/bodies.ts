// The size of every garage car, read from its model without a browser: the tests drive cars that stand
// on their own wheels, like the game's (loadGarageCar in carModel.ts).
import { readFileSync } from 'node:fs';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, TUNE } from '../src/vehicle.ts';
import { tunedFor, type CarSpec } from '../src/cars.ts';
import type { Terrain } from '../src/terrain.ts';

export interface Body { wheels: Vector3[]; radius: number; halfWidth: number; halfLength: number; }
const known = new Map<string, Body>();

export function bodyOf(id: string): Body {
  const had = known.get(id);
  if (had) return had;
  const concept = id === 'concept';
  const file = readFileSync(new URL(concept ? '../public/assets/car/car.glb' : `../public/assets/cars/${id}.glb`, import.meta.url));
  const json = file.readUInt32LE(12), gltf = JSON.parse(file.subarray(20, 20 + json).toString()), bytes = file.subarray(28 + json);
  const body = new Box3(), wheels: Record<string, Box3> = {}, places: Record<string, Vector3> = {};
  const visit = (n: number, above: Matrix4, names: string) => {
    const node = gltf.nodes[n], name = `${names}${node.name ?? ''} `;
    const here = above.clone().multiply(node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1]))));
    const wheel = concept ? name.match(/Wheel(Front|Rear)([LR])/)?.slice(1).map(p => p[0].toLowerCase()).join('')
      : name.match(/wheel_(front_|rear_|[fr])([lr])?(?![a-z])/)?.slice(1).map(p => p?.[0] ?? '').join('');
    if (concept && wheel && /^Wheel(Front|Rear)[LR]$/.test(node.name)) places[wheel] = new Vector3().setFromMatrixPosition(here);
    if (node.mesh !== undefined) for (const p of gltf.meshes[node.mesh].primitives) {
      const a = gltf.accessors[p.attributes.POSITION], view = gltf.bufferViews[a.bufferView], box = new Box3(), v = new Vector3();
      // vertex by vertex, as the game does it: the box around a turned box would be too big
      for (let i = 0, from = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), step = view.byteStride ?? 12; i < a.count; i++)
        box.expandByPoint(v.set(bytes.readFloatLE(from + i * step), bytes.readFloatLE(from + i * step + 4), bytes.readFloatLE(from + i * step + 8)).applyMatrix4(here));
      if (wheel) (wheels[wheel] ??= new Box3()).union(box); else body.union(box);
    }
    for (const c of node.children ?? []) visit(c, here, name);
  };
  for (const n of gltf.scenes[gltf.scene ?? 0].nodes) visit(n, new Matrix4(), '');
  let radius = 0.33;
  const at = ['fl', 'fr', 'rl', 'rr'].map(key => {
    if (concept) { radius = places.fl.y; return places[key]; }
    const c = (wheels[key] ?? wheels[key[0]]).getCenter(new Vector3());
    radius = c.y || radius;
    return new Vector3((key[1] === 'l' ? 1 : -1) * Math.max(0.62, Math.abs(c.x)), c.y, c.z);
  });
  const out = { wheels: at, radius, halfWidth: Math.max(body.max.x, -body.min.x), halfLength: Math.max(body.max.z, -body.min.z) };
  known.set(id, out);
  return out;
}

/** Gives a physics car the size of its model; the figures come from tunedFor(spec, bodyOf(id).radius). */
export function fitBody(car: Vehicle, id: string) {
  const b = bodyOf(id);
  car.fit(b.wheels, car.tune.wheelRadius, b.halfWidth, b.halfLength);
}

/** A car of the garage as the game builds it: its own figures, wheels and size. */
export function buildCar(world: RAPIER.World, terrain: Terrain, spec: CarSpec, at = new Vector3(0, -50, 0), yaw = 0) {
  const b = bodyOf(spec.id), car = new Vehicle(world, terrain, b.wheels, at, yaw);
  car.tune = tunedFor(spec, b.radius, TUNE);
  fitBody(car, spec.id);
  return car;
}
