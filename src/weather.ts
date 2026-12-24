// Clear, rain or fog. Weather changes the grip for everyone, whatever their graphics level.
import * as THREE from 'three';
import type { Terrain } from './terrain.ts';
import type { Quality } from './quality.ts';

export const WEATHERS = ['clear', 'rain', 'fog'] as const;
export type Weather = typeof WEATHERS[number];
export const WEATHER_NAMES: Record<Weather, string> = { clear: 'ясно', rain: 'дождь', fog: 'туман' };

export function createWeather(scene: THREE.Scene, sun: THREE.DirectionalLight, terrain: Terrain, q: Quality) {
  const fog = scene.fog as THREE.Fog;
  const clear = { near: fog.near, far: fog.far, color: fog.color.clone(), sun: sun.intensity };
  const roads: { material: THREE.MeshStandardMaterial; color: THREE.Color; rough: number }[] = [];
  scene.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && !Array.isArray(m) && m.name === 'asphalt' && !roads.some(r => r.material === m))
      roads.push({ material: m, color: m.color.clone(), rough: m.roughness ?? 1 });
  });

  // falling streaks in a box that travels with the camera
  const count = q.simpleMaterials ? 900 : 4000, BOX = 40;
  const drops = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * BOX, y = Math.random() * BOX * 0.6, z = (Math.random() - 0.5) * BOX;
    drops.set([x, y, z, x + 0.06, y + 0.7, z], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(drops, 3));
  const rain = new THREE.LineSegments(geometry,
    new THREE.LineBasicMaterial({ color: 0xbcd0e6, transparent: true, opacity: 0.45, depthWrite: false }));
  rain.frustumCulled = false;
  rain.visible = false;
  scene.add(rain);
  let current: Weather = 'clear';

  return {
    set(w: Weather) {
      current = w;
      const wet = w === 'rain';
      terrain.wet = wet;
      rain.visible = wet;
      const haze = w === 'fog';
      fog.near = haze ? 8 : wet ? 40 : clear.near;
      fog.far = haze ? 260 : wet ? 650 : clear.far;
      fog.color.copy(haze ? new THREE.Color(0xc4cbd2) : wet ? new THREE.Color(0x6b7480) : clear.color);
      sun.intensity = clear.sun * (haze ? 0.45 : wet ? 0.25 : 1);
      scene.backgroundIntensity = haze ? 0.7 : wet ? 0.35 : 1;
      scene.backgroundBlurriness = haze ? 0.4 : 0;
      scene.environmentIntensity = haze ? 0.85 : wet ? 0.65 : 1;
      for (const r of roads) {
        r.material.color.copy(r.color).multiplyScalar(wet ? 0.55 : 1);
        if ('roughness' in r.material) r.material.roughness = wet ? 0.18 : r.rough;
        if ('roughnessMap' in r.material) {
          r.material.userData.map ??= r.material.roughnessMap;
          r.material.roughnessMap = wet ? null : r.material.userData.map;
          r.material.needsUpdate = true;
        }
      }
    },
    update(camera: THREE.Vector3, dt: number) {
      if (current !== 'rain') return;
      rain.position.set(camera.x, camera.y - 8, camera.z);
      for (let i = 1; i < drops.length; i += 6) {
        drops[i] -= 22 * dt; drops[i + 3] -= 22 * dt;
        if (drops[i] < 0) { drops[i] += BOX * 0.6; drops[i + 3] += BOX * 0.6; }
      }
      geometry.attributes.position.needsUpdate = true;
    },
  };
}
