// Physics world: static colliders of the map.
import RAPIER from '@dimforge/rapier3d-compat';
import { Terrain, PAD, laneRibbon } from './terrain.ts';
import { fixed } from './stream.ts';
import { layout, rampShape, FLOOR, type Layout } from './town.ts';

export async function createPhysics(terrain: Terrain, plan: Layout | null = terrain.town ? layout(terrain) : null) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  if (terrain.size > 2048) {
    // a height field takes a fraction of the memory of two million triangles
    const n = terrain.n, columns = new Float32Array(n * n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) columns[i * n + j] = terrain.heights[j * n + i];
    world.createCollider(RAPIER.ColliderDesc.heightfield(terrain.cells, terrain.cells, columns,
      { x: terrain.size, y: 1, z: terrain.size }).setFriction(0.6));
  } else {
    const ground = terrain.groundMesh();
    world.createCollider(RAPIER.ColliderDesc.trimesh(ground.positions, ground.indices).setFriction(0.6));
  }

  const road = terrain.ribbon([7, 0, -7], 0);
  world.createCollider(RAPIER.ColliderDesc.trimesh(road.positions, road.indices).setFriction(0.6));

  // country roads and tracks are solid ribbons, which is what carries them over the river
  for (const lane of terrain.lanes) {
    if (!lane.main && !lane.bridge) continue;       // elsewhere the ground itself is the road
    const r = laneRibbon(lane.points, lane.main ? [7.4, 0, -7.4] : [6, 0, -6], lane.main ? -0.01 : 0);
    world.createCollider(RAPIER.ColliderDesc.trimesh(r.positions, r.indices).setFriction(0.6));
  }

  // the red rails along bridges: the same stretches that townView.ts draws them on
  for (const lane of terrain.town ? terrain.lanes : []) {
    if (lane.bridge) continue;
    const half = lane.main ? 7.2 : 6.1;
    let span: typeof lane.points = [];
    const build = () => {
      if (span.length > 2) for (const side of [1, -1]) {
        const low = laneRibbon(span, [side * half], -0.2).positions, high = laneRibbon(span, [side * half], 1.05).positions;
        const n = span.length, points = new Float32Array(n * 6), index: number[] = [];
        points.set(low); points.set(high, n * 3);
        for (let i = 0; i < n - 1; i++) index.push(i, i + 1, n + i, n + i, i + 1, n + i + 1);
        world.createCollider(RAPIER.ColliderDesc.trimesh(points, new Uint32Array(index)).setFriction(0.1).setRestitution(0.1));
      }
      span = [];
    };
    for (const p of lane.points) if (p.y - terrain.height(p.x, p.z) > 1.6) span.push(p); else build();
    build();
  }

  world.createCollider(
    RAPIER.ColliderDesc.cylinder(0.5, PAD.r).setTranslation(PAD.x, terrain.padHeight - 0.51, PAD.z).setFriction(0.6));

  for (const b of plan?.buildings ?? []) {
    const h = b.floors * FLOOR;
    const x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2;
    fixed(world, x, z, RAPIER.ColliderDesc.cuboid((b.x1 - b.x0) / 2, h / 2 + 1, (b.z1 - b.z0) / 2)
      .setTranslation((b.x0 + b.x1) / 2, b.y + h / 2 - 1, (b.z0 + b.z1) / 2).setFriction(0.3).setRestitution(0.2));
  }
  // wooden jumps
  for (const r of plan?.ramps ?? []) {
    const points = rampShape((x, z) => terrain.height(x, z), r.x, r.z, r.yaw, 1.5, 9, 4);
    world.createCollider(RAPIER.ColliderDesc.convexHull(points)!
      .setTranslation(r.x, terrain.height(r.x, r.z), r.z)
      .setRotation({ x: 0, y: Math.sin(r.yaw / 2), z: 0, w: Math.cos(r.yaw / 2) }).setFriction(0.7));
  }

  return world;
}
