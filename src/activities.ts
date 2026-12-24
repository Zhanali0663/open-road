// Things scattered over the map: ramps, drift and speed zones, gold stars and cars hidden in barns.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PAD, type Terrain } from './terrain.ts';
import { LANES, lanePath, rampShape, RAMP_FACES, type Layout } from './town.ts';
import { CARS } from './cars.ts';
import { classOpen, saveProfile, type Profile } from './profile.ts';
import type { Vehicle } from './vehicle.ts';
import { badgeCanvas, TONE } from './icons.ts';

export interface Zone { id: string; kind: 'drift' | 'speed'; name: string; points: [number, number][]; length: number; goals: number[]; }
export interface Marks { zones: Zone[]; stars: [number, number][]; barns: [number, number][]; ramps: [number, number][]; }

export function createActivities(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain, plan: Layout,
  profile: () => Profile, say: (text: string) => void) {
  const road = terrain.road;
  const clear = (x: number, z: number) => !plan.blocked(x, z) && !plan.trees.some(t => Math.hypot(t.x - x, t.z - z) < 6)
    && !plan.buildings.some(b => x > b.x0 - 7 && x < b.x1 + 7 && z > b.z0 - 7 && z < b.z1 + 7) && terrain.riverDistance(x, z) > 40;

  // --- ramps: a wedge the wheels can climb ---
  const rampPaint = new THREE.MeshStandardMaterial({ color: 0xf2641e, roughness: 0.6 });
  const ramps: [number, number][] = [];
  function ramp(x: number, z: number, yaw: number, rise: number, length: number) {
    const y = terrain.roadHeight(x, z) - 0.05;
    const points = rampShape((px, pz) => terrain.roadHeight(px, pz), x, z, yaw, rise, length, 2.6);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setIndex(RAMP_FACES);
    const flat = geometry.toNonIndexed();
    flat.computeVertexNormals();
    const mesh = new THREE.Mesh(flat, rampPaint);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    scene.add(mesh);
    const shape = RAPIER.ColliderDesc.convexHull(points);
    if (shape) world.createCollider(shape.setTranslation(x, y, z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)).setFriction(0.4));
    ramps.push([x, z]);
  }
  ramp(PAD.x + 45, PAD.z - 25, 0, 1.4, 9);
  ramp(PAD.x - 50, PAD.z - 25, 0, 2.2, 11);
  ramp(PAD.x + 14, PAD.z + 15, 0, 1, 7);
  // beside straight stretches of the loop road, pointing along it
  let last = -999;
  for (let i = 100; i < road.length - 100 && ramps.length < 9; i += 25) {
    const a = road[i - 20], b = road[i], c = road[i + 20];
    const yaw = Math.atan2(c.x - a.x, c.z - a.z);
    const bend = Math.abs(Math.atan2(b.x - a.x, b.z - a.z) - Math.atan2(c.x - b.x, c.z - b.z));
    const x = b.x + Math.cos(yaw) * 15, z = b.z - Math.sin(yaw) * 15;
    if (i - last < road.length / 8 || bend > 0.08 || !clear(x, z) || Math.abs(terrain.height(x, z) - terrain.height(b.x, b.z)) > 1) continue;
    ramp(x, z, yaw, 1.6, 10);
    last = i;
  }

  // --- zones on the loop road ---
  const zones: Zone[] = [];
  const stretch = (from: number, metres: number) => {
    const points: [number, number][] = [[road[from].x, road[from].z]];
    let length = 0;
    for (let i = from + 1; length < metres && i < road.length; i++) {
      length += Math.hypot(road[i].x - road[i - 1].x, road[i].z - road[i - 1].z);
      points.push([road[i].x, road[i].z]);
    }
    return { points, length };
  };
  [[0.1, 'Поворот у реки'], [0.42, 'Горная дуга'], [0.74, 'Дальний вираж']].forEach(([share, name], i) =>
    zones.push({ id: `drift${i}`, kind: 'drift', name: name as string, ...stretch(Math.floor(road.length * (share as number)), 260), goals: [600, 1500, 3000] }));
  [[0.26, 'Долгая прямая'], [0.58, 'Южный разгон'], [0.9, 'Финишная']].forEach(([share, name], i) =>
    zones.push({ id: `speed${i}`, kind: 'speed', name: name as string, ...stretch(Math.floor(road.length * (share as number)), 320), goals: [70, 105, 145] }));
  const post = new THREE.CylinderGeometry(0.18, 0.18, 7, 6).translate(0, 3.5, 0);
  const flag = new THREE.BoxGeometry(2.2, 1.1, 0.08).translate(1.2, 6.4, 0);
  // over the first post a small round badge says which kind of zone begins here
  const signs = new Map(['drift', 'speed'].map(kind => {
    const map = new THREE.CanvasTexture(badgeCanvas(kind as Zone['kind'], TONE[kind as Zone['kind']]));
    map.colorSpace = THREE.SRGBColorSpace;
    return [kind, new THREE.SpriteMaterial({ map, depthWrite: false })];
  }));
  const marked: THREE.Object3D[] = [];     // posts and signs of the zones: away while a race or match is on
  for (const zone of zones) {
    const paint = new THREE.MeshBasicMaterial({ color: zone.kind === 'drift' ? 0xb45bff : 0x1fd0ff });
    for (const end of [0, zone.points.length - 1]) {
      const [x, z] = zone.points[end], [nx, nz] = zone.points[end ? end - 1 : 1];
      const yaw = Math.atan2(nx - x, nz - z), px = x + Math.cos(yaw) * 8.5, pz = z - Math.sin(yaw) * 8.5;
      for (const g of [post, flag]) {
        const m = new THREE.Mesh(g, paint);
        m.position.set(px, terrain.height(px, pz), pz);
        m.rotation.y = yaw;
        scene.add(m);
        marked.push(m);
      }
      if (!end) {
        const sign = new THREE.Sprite(signs.get(zone.kind)!);
        sign.position.set(px, terrain.height(px, pz) + 8.2, pz);
        sign.scale.set(1.8, 1.8, 1);
        scene.add(sign);
        marked.push(sign);
      }
    }
  }

  // --- gold stars along the country lanes and the loop ---
  const stars: [number, number][] = [];
  // ten of them, each a find: every other country lane, halfway along
  for (let i = 0; stars.length < 10; i++) {
    const points = lanePath(LANES[(i * 2 + (i * 2 >= LANES.length ? 1 : 0)) % LANES.length].points);
    stars.push(points[Math.floor(points.length * 0.5)]);
  }
  const starMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.7),
    new THREE.MeshStandardMaterial({ color: 0xffc400, emissive: 0x8a6200, metalness: 0.6, roughness: 0.3 }), stars.length);
  starMesh.frustumCulled = false;
  scene.add(starMesh);
  const dummy = new THREE.Object3D();

  // --- barns with a forgotten car ---
  const barns: [number, number][] = [];
  for (let i = 0; i < 4000 && barns.length < 6; i++) {
    const lane = lanePath(LANES[i % LANES.length].points);
    const k = 1 + (i * 37) % (lane.length - 2), [x, z] = lane[k], [nx, nz] = lane[k + 1];
    const yaw = Math.atan2(nx - x, nz - z), side = i % 2 ? 16 : -16;
    const bx = x + Math.cos(yaw) * side, bz = z - Math.sin(yaw) * side;
    if (clear(bx, bz) && terrain.distanceToRoad(bx, bz) > 10 && !barns.some(([ox, oz]) => Math.hypot(ox - bx, oz - bz) < 220)) barns.push([bx, bz]);
  }
  const shed = barns.map(([x, z]) => {
    const g = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.6, 0.2), new THREE.MeshStandardMaterial({ color: 0x7a3a22 }));
    walls.position.set(0, 1.3, -2.6);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 1.6, 4).rotateY(Math.PI / 4), new THREE.MeshStandardMaterial({ color: 0x40302a }));
    roof.position.y = 3.6;
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 30, 6, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd860, transparent: true, opacity: 0.45, depthWrite: false }));
    glow.position.y = 19;
    g.add(walls, roof, glow);
    for (const [px, pz] of [[-2.2, -2.6], [2.2, -2.6], [-2.2, 2.4], [2.2, 2.4]]) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.8, 0.2), walls.material);
      pole.position.set(px, 1.4, pz);
      g.add(pole);
    }
    g.position.set(x, terrain.height(x, z), z);
    scene.add(g);
    return g;
  });

  let running: { zone: Zone; time: number; score: number } | null = null;
  const inside = new Set<string>();
  let turn = 0;
  const marks: Marks = { zones, stars, barns, ramps };
  return {
    marks,
    /** Returns the line to show while a zone is being driven. */
    update(car: Vehicle, dt: number, racing = false) {
      // during a race there is nothing but the race
      starMesh.visible = !racing;
      for (const m of marked) m.visible = !racing;
      if (racing) { for (const s of shed) s.visible = false; running = null; return ''; }
      const p = profile(), at = car.body.translation(), speed = Math.abs(car.speed);
      turn += dt * 2;
      stars.forEach(([x, z], i) => {
        const got = p.stars.includes(i), d = Math.hypot(at.x - x, at.z - z);
        if (!got && d < 3.5) {
          p.stars.push(i); p.stats.stars++; p.money += 300; p.xp += 500;
          saveProfile(p);
          say(`Звезда ${p.stars.length} из ${stars.length} · +300 $`);
        }
        dummy.position.set(x, terrain.roadHeight(x, z) + 1.3, z);
        dummy.rotation.y = turn;
        dummy.scale.setScalar(got || d > 300 ? 0 : 1);
        dummy.updateMatrix();
        starMesh.setMatrixAt(i, dummy.matrix);
      });
      starMesh.instanceMatrix.needsUpdate = true;
      barns.forEach(([x, z], i) => {
        shed[i].visible = !p.barns.includes(i) && Math.hypot(at.x - x, at.z - z) < 600;
        if (p.barns.includes(i) || Math.hypot(at.x - x, at.z - z) > 5) return;
        p.barns.push(i);
        const kind = (['C', 'C', 'B', 'B', 'A', 'S'] as const)[i];
        // the fast classes are not to be found lying about: those barns hide money
        // nor does a barn give what the shop would not sell yet
        const car = (kind === 'C' || kind === 'B') && classOpen(p, kind) ? CARS.find(c => c.class === kind && !p.owned.includes(c.id)) : undefined;
        if (car) p.owned.push(car.id); else p.money += 3000;
        p.xp += 1500;
        saveProfile(p);
        say(car ? `Находка в сарае: ${car.name} (класс ${car.class}) теперь в гараже!` : 'Находка в сарае: +3 000 $');
      });
      for (const zone of zones) {
        const [x, z] = zone.points[0], near = Math.hypot(at.x - x, at.z - z) < 10;
        if (near && !inside.has(zone.id) && !running && speed > 6) running = { zone, time: 0, score: 0 };
        if (near) inside.add(zone.id); else inside.delete(zone.id);
      }
      if (!running) return '';
      const { zone } = running;
      running.time += dt;
      if (Math.abs(car.slide) > 0.15 && speed > 8) running.score += Math.abs(car.slide) * speed * dt * 18;
      const [ex, ez] = zone.points[zone.points.length - 1];
      let off = 1e9;
      for (let i = 0; i < zone.points.length; i += 3) off = Math.min(off, Math.hypot(at.x - zone.points[i][0], at.z - zone.points[i][1]));
      if (off > 30 || running.time > 60) { running = null; return ''; }
      const result = () => zone.kind === 'drift' ? Math.round(running!.score) : Math.round(zone.length / running!.time * 3.6);
      const unit = zone.kind === 'drift' ? 'очков' : 'км/ч средняя';
      if (Math.hypot(at.x - ex, at.z - ez) < 12) {
        const value = result(), was = p.zones[zone.id] ?? { best: 0, stars: 0 };
        const got = zone.goals.filter(g => value >= g).length;
        const paid = Math.max(0, got - was.stars) * 400;
        p.zones[zone.id] = { best: Math.max(was.best, value), stars: Math.max(was.stars, got) };
        p.money += paid; p.xp += 100 + got * 200;
        saveProfile(p);
        say(`${zone.name}: ${value} ${unit} ${'★'.repeat(got)}${'☆'.repeat(3 - got)}${paid ? ` · +${paid} $` : ''}`);
        running = null;
        return '';
      }
      return `${zone.kind === 'drift' ? 'Дрифт-зона' : 'Скоростной участок'} «${zone.name}»: ${result()} ${unit} · ★ от ${zone.goals[0]}`;
    },
  };
}
