// Matte things (walls, ground furniture, posts, rocks, trees) look the same under the much cheaper Lambert
// shading; the expensive physically based one is kept for shiny metal and the cars.
import * as THREE from 'three';

export function matte(objects: THREE.Object3D[]) {
  const made = new Map<THREE.Material, THREE.Material>();
  const cheap = (old: THREE.Material) => {
    const s = old as THREE.MeshStandardMaterial;
    if (!s.isMeshStandardMaterial || s.metalness > 0.5 || s.transparent) return old;
    let next = made.get(old) as THREE.MeshLambertMaterial | undefined;
    if (!next) {
      next = new THREE.MeshLambertMaterial({ map: s.map, color: s.color, vertexColors: s.vertexColors, side: s.side,
        alphaTest: s.alphaTest, emissive: s.emissive, emissiveMap: s.emissiveMap, emissiveIntensity: s.emissiveIntensity,
        normalMap: s.normalMap, flatShading: s.flatShading, polygonOffset: s.polygonOffset,
        polygonOffsetFactor: s.polygonOffsetFactor, polygonOffsetUnits: s.polygonOffsetUnits });
      next.name = s.name;
      next.onBeforeCompile = s.onBeforeCompile;
      next.customProgramCacheKey = s.customProgramCacheKey;
      made.set(old, next);
    }
    return next;
  };
  for (const object of objects) object.traverse(o => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map(cheap) : cheap(m.material);
  });
}
