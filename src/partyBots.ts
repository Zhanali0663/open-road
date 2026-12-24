// The bots of «Догонялки»: real cars driven by the race AI (ai.ts) along ways found over the roads, only on the
// computer of the room's maker. The others see them through the maker's messages (net.setBots).
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, TUNE, type Controls } from './vehicle.ts';
import { CARS, carById, tunedFor } from './cars.ts';
import { loadGarageCar, disposeCar, pose, type CarModel } from './carModel.ts';
import { BOTS, botLevel, createDriver, planSpeeds, type Neighbour } from './ai.ts';
import { createRouter, resample } from './route.ts';
import { BOT, type createNet } from './net.ts';
import { FIELD, type Party, type Spot } from './party.ts';
import type { Terrain } from './terrain.ts';
import type { Point } from './races.ts';

interface TagBot {
  u: number; id: string; paint: number; car: Vehicle; model: CarModel; shadow: THREE.Object3D;
  driver: ReturnType<typeof createDriver> | null; path: Point[]; speeds: number[];
  /** s until it thinks of a new way, s it has been standing */
  think: number; still: number;
  controls: Controls; position: THREE.Vector3; rotation: THREE.Quaternion;
}
const PAINT = [0xe8e8e4, 0x17181c, 0xe8b30c, 0x12703a, 0xe05a10, 0x5b25b5, 0x0d8a9a, 0x1546c0];
const HOLD: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: true };

export function createTagBots(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain, net: ReturnType<typeof createNet>,
  options: { texture: number; shadow(): THREE.Object3D }) {
  let field: TagBot[] = [];
  let ticket = 0, tick = 0;
  let router: ReturnType<typeof createRouter> | null = null;
  const spot = new THREE.Vector3(), turn = new THREE.Quaternion();

  function clear() {
    ticket++;
    for (const b of field) {
      scene.remove(b.model.root);
      b.model.root.remove(b.shadow);
      disposeCar(b.model.root.children);
      b.car.remove();
    }
    field = [];
    net.setBots('tag', []);
  }
  function put(car: Vehicle, at: Spot) {
    car.reset(spot.set(at.x, terrain.roadHeight(at.x, at.z) + 0.7, at.z), at.yaw);
    car.ghost = 3;
  }

  return {
    clear,
    get count() { return field.length; },
    /** `count` cars of the class of `like`, set down where `spotOf` says (by number among the bots). */
    async make(count: number, like: string, spotOf: (i: number) => Spot) {
      clear();
      const mine = ticket, pool = CARS.filter(c => c.class === carById(like).class && !c.solo);
      const picked = Array.from({ length: count }, () => pool[Math.floor(Math.random() * pool.length)]);
      const models = await Promise.all(picked.map((s, i) => loadGarageCar(s.id, TUNE.comHeight, options.texture, PAINT[i % PAINT.length]).catch(() => null)));
      if (mine !== ticket) return models.forEach(m => m && disposeCar(m.root.children));
      const level = BOTS[botLevel()];
      field = models.flatMap((model, i) => {
        if (!model) return [];
        const at = spotOf(i);
        const car = new Vehicle(world, terrain, model.wheels.map(w => w.position), new THREE.Vector3(at.x, -50, at.z), at.yaw);
        car.tune = tunedFor(picked[i], model.radius, TUNE);
        car.fit(model.wheels.map(w => w.position), car.tune.wheelRadius, model.halfWidth ?? 1, model.halfLength ?? 2.2);
        car.tune.power *= Math.min(1.1, 0.8 * level.power);
        car.solid.kind = 'rival';
        put(car, at);
        const shadow = options.shadow();
        model.root.add(shadow);
        scene.add(model.root);
        return [{ u: BOT + i, id: picked[i].id, paint: PAINT[i % PAINT.length], car, model, shadow, driver: null, path: [], speeds: [],
          think: i * 0.3, still: 0, controls: HOLD, position: new THREE.Vector3(at.x, 0, at.z), rotation: new THREE.Quaternion() }];
      });
    },
    /** One physics step, before the world moves on. */
    step(dt: number) {
      // the drivers think 30 times a second, like the racers
      const every = Math.round(1 / 30 / dt), think = tick++ % every === 0;
      for (const b of field) {
        const p = b.car.body.translation(), q = b.car.body.rotation();
        b.position.set(p.x, p.y, p.z);
        b.rotation.set(q.x, q.y, q.z, q.w);
        if (think && b.driver) {
          const others: Neighbour[] = [...net.neighbours, ...field.filter(o => o !== b).map(o => o.car.body.translation())];
          b.controls = b.driver.drive(b.car, others, dt * every);
        }
        b.car.step(dt, b.controls);
      }
    },
    /** Once a frame: where everybody wants to go, and telling the room. `where` gives a seat's place. */
    update(dt: number, game: Party, clock: number, centre: Point | null, where: (seat: number) => { x: number; z: number } | null) {
      let planned = false;                         // one new way a frame: finding it takes a while
      const level = botLevel();
      for (const b of field) {
        const p = b.car.body.translation(), q = b.car.body.rotation(), seat = game.u.indexOf(b.u);
        if (clock < 0 || game.e || seat < 0) { b.driver = null; b.controls = HOLD; b.think = Math.min(b.think, level < 2 ? 1 : 0.3); }
        else {
          b.still = Math.abs(b.car.speed) < 1.5 ? b.still + dt : 0;
          // stuck, tipped over or lost: back onto a road
          if (b.still > 4 || 1 - 2 * (q.x * q.x + q.z * q.z) < 0.35 || p.y < -60 || b.driver?.lost) {
            const near = (router ??= createRouter(terrain)).path(p.x, p.z, centre?.[0] ?? 0, centre?.[1] ?? 0);
            const [x, z] = near[Math.min(1, near.length - 1)], [nx, nz] = near[Math.min(3, near.length - 1)];
            put(b.car, { x, z, yaw: Math.atan2(nx - x, nz - z) });
            b.still = 0; b.think = 0; b.driver = null;
          }
          const end = b.path[b.path.length - 1];
          if (((b.think -= dt) < 0 || !b.driver || end && Math.hypot(end[0] - p.x, end[1] - p.z) < 12) && !planned) {
            planned = true;
            router ??= createRouter(terrain);
            let to: Point | null = null;
            const hunting = game.c === seat;
            if (hunting) {
              let far = Infinity;
              game.u.forEach((u, k) => {
                const o = u && k !== seat ? where(k) : null, d = o ? Math.hypot(o.x - p.x, o.z - p.z) : Infinity;
                if (d < far) { far = d; to = [o!.x, o!.z]; }
              });
            } else if (centre) {
              const it = game.c === undefined ? null : where(game.c);
              let worth = -Infinity;
              for (let n = 0; n < 12; n++) {
                const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * FIELD * 0.8;
                const x = centre[0] + Math.sin(a) * r, z = centre[1] + Math.cos(a) * r;
                const w = it ? Math.hypot(x - it.x, z - it.z) - Math.hypot(x - p.x, z - p.z) * 0.5 : Math.random();
                if (w > worth) { worth = w; to = [x, z]; }
              }
            }
            if (to) {
              const [x, z] = to as Point, close = hunting && Math.hypot(x - p.x, z - p.z) < 45;
              // close by: straight at them; otherwise by the roads
              b.path = close ? resample([[p.x, p.z], [x, z]], 4, 100) : router.path(p.x, p.z, x, z);
              if (b.path.length > 1) {
                const form = Math.min(0.97, 0.75 * BOTS[level].skill);
                b.speeds = planSpeeds(b.path, terrain, b.car.tune.gripFront, form);
                b.driver = createDriver(b.path, b.speeds);
              }
              b.think = hunting ? [2.5, 1.6, 1, 0.7][level] : 5;
            }
          }
          if (!b.driver) b.controls = HOLD;
        }
      }
      net.setBots('tag', field.map(b => ({ u: b.u, c: b.id, k: b.paint, model: b.model, car: b.car, r: '', n: 0, d: 0, f: 0 })));
    },
    /** Draws the cars between the last two physics steps. */
    draw(alpha: number) {
      for (const b of field) {
        b.model.root.position.copy(b.position).lerp(b.car.body.translation() as THREE.Vector3, alpha);
        b.model.root.quaternion.copy(b.rotation).slerp(turn.copy(b.car.body.rotation() as THREE.Quaternion), alpha);
        pose(b.model, b.car);
        b.model.root.visible = !b.car.ghost || Math.floor(performance.now() / 110) % 3 > 0;
      }
    },
  };
}
export type TagBots = ReturnType<typeof createTagBots>;
