// A new car put straight into the world stops the game for a moment on a phone: its shaders are built and its
// pictures sent to the graphics card all in the one frame. Here both are done beforehand, a little at a time.
import type * as THREE from 'three';

let gpu: { renderer: THREE.WebGLRenderer; camera: THREE.Camera; scene: THREE.Scene } | null = null;
export function warmWith(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene) { gpu = { renderer, camera, scene }; }

const frame = () => new Promise<void>(done => { const t = setTimeout(done, 60); requestAnimationFrame(() => { clearTimeout(t); done(); }); });

export async function warm(object: THREE.Object3D) {
  if (!gpu) return;
  const textures = new Set<THREE.Texture>();
  object.traverse(o => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat())
      for (const value of Object.values(m)) if ((value as THREE.Texture)?.isTexture) textures.add(value as THREE.Texture);
  });
  for (const t of textures) { gpu.renderer.initTexture(t); await frame(); }
  await gpu.renderer.compileAsync(object, gpu.camera, gpu.scene).catch(() => {});
}
