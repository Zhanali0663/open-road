// Merges the many small fixed pieces of the scenery (posts, piers, rails, paint) into a few meshes
// per map square: the graphics card is limited by how many things it is asked to draw.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { budget } from './render.ts';
import { slim } from './slim.ts';

const CELL = 256;

export function batchScenery(scene: THREE.Scene, objects: THREE.Object3D[], range: number) {
  const groups = new Map<string, THREE.Mesh[]>();
  const centre = new THREE.Vector3();
  for (const object of objects) {
    object.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    object.traverse(o => {
      const m = o as THREE.Mesh;
      // town blocks already come merged by square (they have vertex colours) and are culled elsewhere
      if (m.isMesh && !m.userData.ground && !(m as unknown as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(m.material)
          && !(m.material as THREE.MeshLambertMaterial).vertexColors) meshes.push(m);
    });
    for (const mesh of meshes) {
      mesh.geometry.computeBoundingSphere();
      centre.copy(mesh.geometry.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
      const key = [(mesh.material as THREE.Material).uuid, Math.floor(centre.x / CELL), Math.floor(centre.z / CELL),
        mesh.castShadow, mesh.receiveShadow, Object.keys(mesh.geometry.attributes).sort(), !!mesh.geometry.index].join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(mesh);
    }
  }
  const batches: THREE.Mesh[] = [];
  for (const list of groups.values()) {
    const merged = mergeGeometries(list.map(m => m.geometry.clone().applyMatrix4(m.matrixWorld)));
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    batches.push(mesh);
    for (const old of list) old.removeFromParent();
  }
  const last = new THREE.Vector3(Infinity, 0, 0);
  let lastFar = 0;
  return (camera: THREE.Vector3) => {
    if (camera.distanceToSquared(last) < 36 && lastFar === budget.far) return;
    last.copy(camera); lastFar = budget.far;
    for (const mesh of batches) {
      const s = mesh.geometry.boundingSphere!;
      mesh.visible = Math.hypot(camera.x - s.center.x, camera.z - s.center.z) - s.radius < range * budget.far;
    }
  };
}

/** Sorts things scattered over the whole map into map squares, so a square behind the camera costs nothing. */
export function bySquare<T>(list: T[], where: (item: T) => { x: number; z: number }, size = 320) {
  const squares = new Map<string, T[]>();
  for (const item of list) {
    const { x, z } = where(item), key = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    if (!squares.has(key)) squares.set(key, []);
    squares.get(key)!.push(item);
  }
  return [...squares.values()];
}

/** Many fixed meshes of one material drawn with a single call each material (BatchedMesh): the picture is the same,
 *  the processor's work is not. The originals stay as stand-ins: whoever hides them hides their copy. */
export function packMeshes(scene: THREE.Scene, objects: THREE.Object3D[]) {
  const groups = new Map<string, THREE.Mesh[]>();
  for (const object of objects) {
    const m = object as THREE.Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean };
    if (!m.isMesh || m.isInstancedMesh || m.isBatchedMesh || m.children.length || m.userData.ground
        || Array.isArray(m.material) || m.material.transparent || m.parent !== scene) continue;
    const g = slim(m.geometry);
    const layout = Object.entries(g.attributes).map(([name, a]) => `${name}${a.itemSize}${(a as THREE.BufferAttribute).array.constructor.name}`).sort();
    const key = [m.material.uuid, m.castShadow, m.receiveShadow, !!g.index, m.renderOrder, ...layout].join();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  const stands: { mesh: THREE.Mesh; packed: THREE.BatchedMesh; id: number; shown: boolean }[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const vertices = list.reduce((s, m) => s + m.geometry.attributes.position.count, 0);
    const indices = list.reduce((s, m) => s + (m.geometry.index?.count ?? 0), 0);
    const packed = new THREE.BatchedMesh(list.length, vertices, Math.max(1, indices), list[0].material as THREE.Material);
    packed.castShadow = list[0].castShadow;
    packed.receiveShadow = list[0].receiveShadow;
    packed.renderOrder = list[0].renderOrder;
    packed.sortObjects = false;
    for (const mesh of list) {
      mesh.updateMatrixWorld();
      const id = packed.addInstance(packed.addGeometry(mesh.geometry));
      packed.setMatrixAt(id, mesh.matrixWorld);
      packed.setVisibleAt(id, mesh.visible);
      stands.push({ mesh, packed, id, shown: mesh.visible });
      // the stand-in keeps only the size of what it stood for: the numbers live in the pack now
      mesh.geometry.computeBoundingSphere();
      const ball = mesh.geometry.boundingSphere;
      mesh.geometry.dispose();
      mesh.geometry = Object.assign(new THREE.BufferGeometry(), { boundingSphere: ball });
      scene.remove(mesh);
    }
    packed.matrixAutoUpdate = packed.matrixWorldAutoUpdate = false;
    packed.frustumCulled = false;            // each piece is checked on its own
    scene.add(packed);
  }
  return () => {
    for (const s of stands) if (s.mesh.visible !== s.shown) s.packed.setVisibleAt(s.id, s.shown = s.mesh.visible);
  };
}
