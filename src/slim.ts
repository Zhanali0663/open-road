// The same shapes in a third less memory: a direction needs one byte a number and a colour two, not four.
// Nothing on screen changes; it is what lets the game fit in a small phone.
import * as THREE from 'three';

export function slim(g: THREE.BufferGeometry) {
  const normal = g.attributes.normal as THREE.BufferAttribute | undefined;
  if (normal?.array instanceof Float32Array && normal.itemSize === 3) {
    const out = new Int8Array(normal.count * 4);
    for (let i = 0; i < normal.count; i++)
      for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, normal.array[i * 3 + k])) * 127);
    g.setAttribute('normal', new THREE.BufferAttribute(out, 4, true));
  }
  const colour = g.attributes.color as THREE.BufferAttribute | undefined;
  // brighter than full cannot be stored this way: such a shape is left as it is
  if (colour?.array instanceof Float32Array && colour.itemSize === 3 && colour.array.every(v => v >= 0 && v <= 1)) {
    const out = new Uint16Array(colour.count * 4).fill(65535);
    for (let i = 0; i < colour.count; i++)
      for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(colour.array[i * 3 + k] * 65535);
    g.setAttribute('color', new THREE.BufferAttribute(out, 4, true));
  }
  return g;
}
