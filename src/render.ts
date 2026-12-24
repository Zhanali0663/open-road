// Drawing straight to the screen. The colour grade is part of each material's own tone mapping and the dark
// corners are a plain page layer: separate full-screen passes cost a weak graphics card more than the whole town.
import * as THREE from 'three';
import type { Quality } from './quality.ts';

// Glass seen from both sides is normally drawn twice, and each time its shader is looked up anew: with a street
// full of cars that took more time than the houses. One pass looks the same here.
Object.defineProperty(THREE.Material.prototype, 'forceSinglePass', { get: () => true, set() { /* always */ }, configurable: true });

/** How much of the far detail is drawn, 1 = all of it. Lowered by main.ts when frames get slow, before the picture
 *  is ever made less sharp. */
export const budget = { far: 1 };

// filmic curve, then richer colour and a little contrast
const GRADE = `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = pow(ACESFilmicToneMapping(color), vec3(0.4545));
  c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 1.18);
  c = mix(clamp(c, 0.0, 1.0), c * c * (3.0 - 2.0 * c), 0.22);
  return pow(clamp(c, 0.0, 1.0), vec3(2.2));
}`;

export function createPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, q: Quality) {
  if (q.grade) {
    THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment
      .replace('vec3 CustomToneMapping( vec3 color ) { return color; }', GRADE);
    renderer.toneMapping = THREE.CustomToneMapping;
    const corners = document.createElement('div');
    corners.style.cssText = 'position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 55%,#0000 45%,#0006 100%)';
    renderer.domElement.after(corners);
  }
  return {
    render: (_speed: number) => renderer.render(scene, camera),
    resize: () => renderer.setSize(innerWidth, innerHeight),
  };
}
