// How races look: a marker where each one starts, unmistakable checkpoints and the line on the road.
import * as THREE from 'three';
import type { Terrain } from './terrain.ts';
import type { Race, Run, Point } from './races.ts';
import { createGuideLine } from './guideLine.ts';
import { assisted } from './assists.ts';
import { badgeCanvas, modeOf } from './icons.ts';

export function createRaceView(scene: THREE.Scene, terrain: Terrain, races: Race[],
  state: (race: Race) => 'open' | 'passed' | 'hidden', colourOf: (race: Race) => string) {
  const glow = (color: number, opacity = 1) => new THREE.MeshBasicMaterial({
    color, transparent: opacity < 1, opacity, depthWrite: opacity === 1, side: THREE.DoubleSide, fog: false });
  const height = (x: number, z: number) => terrain.roadHeight(x, z);

  // --- start markers: a soft circle on the road and the mode's badge floating above it ---
  const paint = (size: number, draw: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d')!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const circle = paint(256, g => {
    const fill = g.createRadialGradient(128, 128, 40, 128, 128, 124);
    fill.addColorStop(0, 'rgba(255,255,255,0)'); fill.addColorStop(1, 'rgba(255,255,255,.4)');
    g.fillStyle = fill; g.beginPath(); g.arc(128, 128, 122, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 7; g.stroke();
    g.setLineDash([26, 22]); g.lineWidth = 5; g.beginPath(); g.arc(128, 128, 102, 0, 7); g.stroke();
  });
  const fadeUp = paint(64, g => {
    const fill = g.createLinearGradient(0, 64, 0, 0);
    fill.addColorStop(0, 'rgba(255,255,255,.7)'); fill.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = fill; g.fillRect(0, 0, 64, 64);
  });
  const disc = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2);
  const column = new THREE.CylinderGeometry(0.35, 0.35, 26, 8, 1, true).translate(0, 19, 0);
  const badges = new Map<string, THREE.CanvasTexture>();
  const badge = (race: Race, now: 'open' | 'passed') => {
    const key = `${modeOf(race.kind)} ${colourOf(race)} ${now}`;
    let t = badges.get(key);
    if (!t) {
      t = new THREE.CanvasTexture(badgeCanvas(modeOf(race.kind), colourOf(race), 128, now === 'passed'));
      t.colorSpace = THREE.SRGBColorSpace;
      badges.set(key, t);
    }
    return t;
  };
  type Marker = { g: THREE.Group; ring: THREE.Mesh; beam: THREE.Mesh; sign: THREE.Sprite; race: Race; shown: string };
  const markers: Marker[] = races.map(r => {
    const g = new THREE.Group();
    const soft = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const ring = new THREE.Mesh(disc, soft(circle)), beam = new THREE.Mesh(column, soft(fadeUp));
    ring.position.y = 0.12;
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }));
    g.add(ring, beam, sign);
    g.position.set(r.gates[0].x, height(r.gates[0].x, r.gates[0].z), r.gates[0].z);
    g.visible = false;
    scene.add(g);
    return { g, ring, beam, sign, race: r, shown: '' };
  });
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  // a checkpoint: two thick posts, a curtain of light between them and a beam seen from far away
  const gate = (color: number, strength: number) => {
    const g = new THREE.Group();
    for (const x of [-9, 9]) {
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 7, 0.7).translate(x, 3.5, 0), glow(color)));
      g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 70, 8, 1, true).translate(x, 42, 0), glow(color, strength)));
    }
    g.add(new THREE.Mesh(new THREE.BoxGeometry(18.7, 1.1, 0.3).translate(0, 7.2, 0), glow(color)));
    g.add(new THREE.Mesh(new THREE.PlaneGeometry(17.3, 6.4).translate(0, 3.4, 0), glow(color, strength * 0.45)));
    g.visible = false;
    scene.add(g);
    return g;
  };
  const next = gate(0x00e5ff, 0.55), after = gate(0xffc53d, 0.22), finish = gate(0x39ff6a, 0.6);
  const line = createGuideLine(scene, terrain);

  const place = (g: THREE.Group, x: number, z: number, yaw: number) => {
    g.visible = true;
    g.position.set(x, height(x, z), z);
    g.rotation.y = yaw;
  };
  let turn = 0;

  /**
   * `way` is the road to a chosen race outside of one (points 4 m apart). True when the line says to brake.
   */
  return (run: Run | null, x: number, z: number, dt: number, speed: number, grip: number, way: Point[] | null) => {
    turn += dt;
    for (const mk of markers) {
      const p = mk.g.position;
      // only the ones near enough to matter are drawn, and a race not yet reached does not exist
      const near = !run && Math.abs(p.x - x) < 350 && Math.abs(p.z - z) < 350;
      const now = near ? state(mk.race) : 'hidden';
      mk.g.visible = now !== 'hidden';
      if (now === 'hidden') continue;
      const d = Math.hypot(p.x - x, p.z - z), small = now === 'passed';
      if (mk.shown !== now) {
        mk.shown = now;
        const tone = new THREE.Color(colourOf(mk.race));
        for (const part of [mk.ring, mk.beam]) (part.material as THREE.MeshBasicMaterial).color.copy(tone);
        mk.sign.material.map = badge(mk.race, now);
        mk.sign.material.needsUpdate = true;
      }
      mk.ring.rotation.y = turn * 0.4;
      mk.ring.scale.setScalar(small ? 0.55 : 1);
      (mk.ring.material as THREE.MeshBasicMaterial).opacity = small ? 0.6 : 0.95;
      // the column is for finding it from afar, and the badge gets out of the way of whoever arrives
      mk.beam.visible = !small && d > 30;
      (mk.beam.material as THREE.MeshBasicMaterial).opacity = clamp((d - 30) / 60);
      mk.sign.material.opacity = clamp((d - 9) / 12);
      mk.sign.visible = d > 9;
      // further off it grows, so it can still be told apart
      const size = (small ? 1.6 : 2.6) * Math.max(1, Math.min(2.6, d / 60));
      mk.sign.scale.set(size, size, 1);
      mk.sign.position.y = 4.6 + size / 4 + Math.sin(turn * 2) * 0.2;
    }
    next.visible = after.visible = finish.visible = false;
    if (!run) {
      if (way) return line.update(way, x, z, speed, grip);
      line.hide();
      return false;
    }
    const { gates, path } = run.race, last = gates.length - 1;
    const a = gates[run.next], b = gates[run.next + 1];
    place(run.next === last ? finish : next, a.x, a.z, a.yaw);
    if (b) place(run.next + 1 === last ? finish : after, b.x, b.z, b.yaw);
    if (!assisted('line')) { line.hide(); return false; }
    return line.update(path, x, z, speed, grip);
  };
}
