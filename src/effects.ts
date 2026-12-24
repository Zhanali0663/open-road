// Tyre smoke, dust and skid marks.
import * as THREE from 'three';
import type { Vehicle } from './vehicle.ts';
import type { Terrain } from './terrain.ts';

const MARKS = 1500, PUFFS = 260;

export function createEffects(scene: THREE.Scene, terrain: Terrain) {
  // --- skid marks: a ring of short dark strips ---
  const marks = new Float32Array(MARKS * 18);
  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute('position', new THREE.BufferAttribute(marks, 3));
  const markMesh = new THREE.Mesh(markGeo, new THREE.MeshBasicMaterial({
    color: 0x0a0a0a, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -6,
  }));
  markMesh.frustumCulled = false;
  scene.add(markMesh);
  let nextMark = 0;
  const previous: (THREE.Vector3 | null)[] = [null, null, null, null];

  // --- smoke and dust ---
  const pos = new Float32Array(PUFFS * 3), data = new Float32Array(PUFFS * 2), tone = new Float32Array(PUFFS * 3);
  const puffs = Array.from({ length: PUFFS }, () => ({ v: new THREE.Vector3(), age: 9, life: 1 }));
  const puffGeo = new THREE.BufferGeometry();
  puffGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  puffGeo.setAttribute('data', new THREE.BufferAttribute(data, 2)); // size, opacity
  puffGeo.setAttribute('tone', new THREE.BufferAttribute(tone, 3));
  const puffMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { scale: { value: 500 } },
    vertexShader: `
      attribute vec2 data; attribute vec3 tone; uniform float scale;
      varying float vAlpha; varying vec3 vTone;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vAlpha = data.y; vTone = tone;
        gl_PointSize = min(data.x * scale / -view.z, 400.0);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying float vAlpha; varying vec3 vTone;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = vAlpha * smoothstep(1.0, 0.15, d);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vTone, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(puffGeo, puffMat);
  points.frustumCulled = false;
  scene.add(points);
  let nextPuff = 0;
  const smokeColor = new THREE.Color(0.75, 0.75, 0.78), dustColor = new THREE.Color(terrain.map.dust);

  const emit = (at: THREE.Vector3, color: THREE.Color) => {
    const i = nextPuff++ % PUFFS, p = puffs[i];
    pos.set([at.x, at.y + 0.2, at.z], i * 3);
    tone.set([color.r, color.g, color.b], i * 3);
    p.v.set((Math.random() - 0.5) * 2, 0.6 + Math.random(), (Math.random() - 0.5) * 2);
    p.age = 0;
    p.life = 0.8 + Math.random() * 0.6;
  };

  let clock = 0;
  return {
    reset() { previous.fill(null); },
    burst(at: THREE.Vector3, strength: number) {
      const spark = new THREE.Color(1, 0.7, 0.25);
      for (let i = 0; i < Math.min(18, strength * 4); i++)
        emit(at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, -0.3, (Math.random() - 0.5) * 2)), spark);
    },
    update(car: Vehicle, dt: number, viewHeight: number) {
      puffMat.uniforms.scale.value = viewHeight * 0.8;
      clock += dt;
      const spawn = clock > 0.025;
      if (spawn) clock = 0;
      const speed = Math.abs(car.speed);
      car.wheels.forEach((w, i) => {
        const asphalt = terrain.isAsphalt(w.contact.x, w.contact.z);
        const sliding = w.grounded && w.slip > 0.25;
        if (spawn && sliding && asphalt && !w.front) emit(w.contact, smokeColor);
        if (spawn && w.grounded && !asphalt && speed > 6 && Math.random() < 0.7) emit(w.contact, dustColor);
        if (!sliding || !asphalt) { previous[i] = null; return; }
        const last = previous[i], now = w.contact.clone();
        now.y += 0.03;
        if (last && last.distanceToSquared(now) < 0.09) return;
        if (last && last.distanceToSquared(now) < 16) {
          const side = new THREE.Vector3(now.z - last.z, 0, last.x - now.x).setLength(0.14);
          const a = last.clone().add(side), b = last.clone().sub(side);
          const c = now.clone().add(side), d = now.clone().sub(side);
          marks.set([a, b, c, c, b, d].flatMap(v => [v.x, v.y, v.z]), (nextMark++ % MARKS) * 18);
          markGeo.attributes.position.needsUpdate = true;
        }
        previous[i] = now;
      });
      puffs.forEach((p, i) => {
        p.age += dt;
        const t = p.age / p.life;
        if (t >= 1) { data[i * 2 + 1] = 0; return; }
        p.v.multiplyScalar(1 - dt * 1.2);
        pos[i * 3] += p.v.x * dt; pos[i * 3 + 1] += p.v.y * dt; pos[i * 3 + 2] += p.v.z * dt;
        data[i * 2] = 0.6 + t * 2.6;
        data[i * 2 + 1] = 0.4 * (1 - t);
      });
      for (const name of ['position', 'data', 'tone']) puffGeo.attributes[name].needsUpdate = true;
    },
  };
}
