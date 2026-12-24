// The other drivers in a race: real physics cars of the same class. How they drive is src/ai.ts;
// here they get their cars and are drawn.
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, TUNE } from './vehicle.ts';
import { CARS, carById, tunedFor, type CarSpec } from './cars.ts';
import { loadGarageCar, disposeCar, pose, type CarModel } from './carModel.ts';
import { upgraded } from './progress.ts';
import { createPack, pickCast, fieldSize, type Neighbour, type Racer } from './ai.ts';
import { specialOf } from './modes.ts';
import { level as quality } from './quality.ts';
import { BOT, type OwnBot } from './net.ts';
import { allowed, type Race, type Run } from './races.ts';
import type { Terrain } from './terrain.ts';

interface Rival {
  spec: CarSpec; model: CarModel; racer: Racer;
  /** its number in a room, and its paint */
  nonce: number; paint?: number;
  shadow: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Quaternion;
}
export function createRivals(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain,
  options: { count: number; texture: number; shadow(): THREE.Object3D }) {
  let field: Rival[] = [];
  let ticket = 0;
  let pack: ReturnType<typeof createPack> | null = null;
  const turn = new THREE.Quaternion();

  function clear() {
    ticket++;
    for (const r of field) {
      scene.remove(r.model.root);
      r.model.root.remove(r.shadow);      // shared with the player's car: not thrown away
      disposeCar(r.model.root.children);
      r.racer.car.remove();
    }
    field = [];
    pack = null;
  }

  return {
    clear,
    /** How many drivers a field has on this computer. */
    most: options.count,
    /** How many rivals this race has. */
    size: (race: Race) => fieldSize(race, specialOf(race) === 'knockout', quality === 'low'),
    /** Who is winning among the rivals: the first one home, or the furthest along. */
    get leader() {
      const worth = ({ racer: r }: Rival) => (r.finished !== null ? 1e9 - r.finished : r.driver.index);
      return [...field].sort((a, b) => worth(b) - worth(a))[0]?.racer.who;
    },
    /** Lets a field lined up with `held` begin its count. */
    go() { for (const r of field) { r.racer.run.countdown = 3; r.racer.car.ghost = 1; } },
    /** The field as a room is told of it. */
    bots(): OwnBot[] {
      return field.map(r => {
        const { run, car, finished } = r.racer, p = car.body.translation(), g = run.race.gates[Math.min(run.next, run.race.gates.length - 1)];
        return { u: r.nonce, c: r.spec.id, k: r.paint, model: r.model, car, r: run.race.id, n: run.next, d: Math.hypot(p.x - g.x, p.z - g.z), f: finished ?? 0 };
      });
    },
    /** Takes the driver furthest behind out of the race (knockout), or the one with this number. */
    eliminate(nonce?: number) {
      const behind = (r: Rival) => {
        const { run, car, finished } = r.racer, p = car.body.translation();
        const g = run.race.gates[Math.min(run.next, run.race.gates.length - 1)];
        return finished !== null ? 1e9 - finished : run.next * 100000 - Math.hypot(p.x - g.x, p.z - g.z);
      };
      const last = nonce === undefined ? [...field].sort((a, b) => behind(a) - behind(b))[0] : field.find(r => r.nonce === nonce);
      if (!last || !pack) return;
      field.splice(field.indexOf(last), 1);
      // the pack steps this same list: out of it first, only then out of the world
      const racers: Racer[] = pack.racers;
      racers.splice(racers.indexOf(last.racer), 1);
      scene.remove(last.model.root);
      last.model.root.remove(last.shadow);
      disposeCar(last.model.root.children);
      last.racer.car.remove();
    },
    get count() { return field.length; },
    /** Puts a field on the grid, ahead of the player. */
    async line(race: Race, playerCar: string, parts: number[] = [0, 0, 0, 0],
      room: { count?: number; first?: number; held?: boolean } = {}) {
      clear();
      const mine = ticket;
      // a class holds fewer cars than the grid: the same car comes again, in other paint
      const pool = CARS.filter(c => allowed(race, c) && !c.solo);
      // cars about as quick as the player's come first, so the race is decided by driving
      const quick = (c: CarSpec) => Math.log(c.power / c.mass), mineIs = quick(carById(playerCar));
      const order = pool.map(c => [Math.abs(quick(c) - mineIs) + Math.random() * 0.2 + (c.id === playerCar ? 9 : 0), c] as const)
        .sort((a, b) => a[0] - b[0]).map(x => x[1]);
      const count = room.count ?? fieldSize(race, specialOf(race) === 'knockout', quality === 'low');
      const picked = Array.from({ length: count }, (_, i) => order[i % order.length]);
      // every driver has a character and a colour of their own
      const cast = pickCast(count);
      const paints = picked.map((_, i) => cast[i % cast.length].colour);
      const models = await Promise.all(picked.map((s, i) => loadGarageCar(s.id, TUNE.comHeight, options.texture, paints[i])));
      if (mine !== ticket) return models.forEach(m => disposeCar(m.root.children));
      const cars = picked.map((spec, i) => {
        const model = models[i], g = race.gates[0];
        const car = new Vehicle(world, terrain, model.wheels.map(w => w.position), new THREE.Vector3(g.x, -50, g.z), g.yaw);
        // the same parts as the player has fitted: never more car than that
        car.tune = tunedFor(upgraded(carById(spec.id), parts), model.radius, TUNE);
        car.tune.brakeTorque *= 1 + 0.12 * parts[3];
        car.fit(model.wheels.map(w => w.position), car.tune.wheelRadius, model.halfWidth ?? 1, model.halfLength ?? 2.2);
        car.solid.kind = 'rival';
        return car;
      });
      pack = createPack(race, terrain, cars, Math.random, room.first, cast);
      // waits on the grid until go()
      if (room.held) for (const r of pack.racers) r.run.countdown = Infinity;
      field = picked.map((spec, i) => {
        const model = models[i], racer = pack!.racers[i], shadow = options.shadow();
        model.root.add(shadow);
        scene.add(model.root);
        return { spec, model, racer, shadow, nonce: BOT + i, paint: paints[i],
          position: new THREE.Vector3().copy(racer.car.body.translation() as THREE.Vector3),
          rotation: new THREE.Quaternion().copy(racer.car.body.rotation() as THREE.Quaternion) };
      });
    },
    /** One physics step, before the world moves on. */
    step(dt: number, player: { x: number; z: number }, people?: Neighbour[]) {
      for (const r of field) {
        const p = r.racer.car.body.translation(), q = r.racer.car.body.rotation();
        r.position.set(p.x, p.y, p.z);
        r.rotation.set(q.x, q.y, q.z, q.w);
      }
      pack?.step(dt, player, people);
    },
    /** Remembers the field, for the rewind. */
    save() {
      const undo = pack?.save();
      return () => {
        undo?.();
        for (const r of field) {
          const p = r.racer.car.body.translation(), q = r.racer.car.body.rotation();
          r.position.set(p.x, p.y, p.z);
          r.rotation.set(q.x, q.y, q.z, q.w);
        }
      };
    },
    /** Draws the cars between the last two physics steps. */
    draw(alpha: number) {
      for (const r of field) {
        const car = r.racer.car;
        r.model.root.position.copy(r.position).lerp(car.body.translation() as THREE.Vector3, alpha);
        r.model.root.quaternion.copy(r.rotation).slerp(turn.copy(car.body.rotation() as THREE.Quaternion), alpha);
        pose(r.model, car);
        r.model.root.visible = !car.ghost || Math.floor(performance.now() / 110) % 3 > 0;
      }
    },
    /** The player's place: who has finished, or is further along the route. */
    place(run: Run, x: number, z: number, finished = false) {
      const progress = (w: Run, px: number, pz: number) => {
        const g = w.race.gates[Math.min(w.next, w.race.gates.length - 1)];
        return w.next * 100000 - Math.hypot(px - g.x, pz - g.z);
      };
      const mine = progress(run, x, z);
      return 1 + field.filter(({ racer: r }) => r.finished !== null
        || (!finished && progress(r.run, r.car.body.translation().x, r.car.body.translation().z) > mine)).length;
    },
  };
}
