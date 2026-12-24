import { rooms } from './server.ts';
// The other players of a room: sends where our car is, shows theirs and lets us bump into them.
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { TUNE, type Vehicle } from './vehicle.ts';
import { addSolid, removeSolid, type Solid } from './crash.ts';
import { carById } from './cars.ts';
import { loadGarageCar, disposeCar, lodCar, type CarModel } from './carModel.ts';
import type { Match, Blows } from './royale.ts';
import type { Party, News } from './party.ts';

/** Where a player is in the races: standing in a start ring (g), or driving race r: next gate n, d metres away, finished in f s. */
export interface Progress {
  g: string; r: string; n: number; d: number; f: number;
  u?: number;                                   // a number of one's own, to be named by in a match
  x?: { o: number[]; e: number; of?: number };  // knockout, from the maker: who is out, s to the next, how many started
  m?: Match;                                    // battle royale, from the maker
  y?: Blows;                                    // battle royale, from a player
  a?: Party;                                    // tag, from the maker
  b?: News;                                     // tag, from a player who has left it
}
/** car id, position, rotation, velocity, steering angle */
interface State extends Progress { i: number; h?: number; k?: number; c: string; p: number[]; q: number[]; v: number[]; s: number; z?: Wire[]; }
/** One bot inside the maker's message: u c k, p(3) q(4) v(3) s h, then r n d f. */
type Wire = (number | string)[];
/** Room numbers from here on belong to bots; players have smaller ones. */
export const BOT = 10000;
/** A bot as the maker of the room drives it: a real car of this game, told to the others. */
export interface OwnBot { u: number; c: string; k?: number; model: CarModel; car: Vehicle; r: string; n: number; d: number; f: number; }
interface Other {
  state: State; at: number; car: string; model: CarModel | null; shadow: THREE.Object3D;
  spin: number; fresh: boolean; solid: Solid; bump: Bump;
  /** a bot of our own (kept here so that everybody who looks at the room sees it), by what it plays */
  local?: string;
  /** a bot told of by somebody else: their id */
  from?: number;
  /** its connection has gone: taken away at this moment unless heard of again */
  gone?: number;
}
/** What a blow did to another player's car here, until their own messages show it. */
interface Bump { x: number; z: number; vx: number; vz: number; }

/** Once a step or a frame: the car moves on from a blow and settles back onto what its owner reports. */
export function settle(b: Bump, dt: number) {
  const slow = Math.exp(-1.2 * dt), back = Math.exp(-2 * dt);
  b.x = (b.x + b.vx * dt) * back; b.z = (b.z + b.vz * dt) * back;
  b.vx *= slow; b.vz *= slow;
}

/** Another player's car as crash.ts sees it: it weighs as much as ours and gives way like ours. */
export function ghostSolid(o: { model: CarModel | null; state: { v: number[]; h?: number }; bump: Bump }): Solid {
  return {
    x: 0, y: 0, z: 0, fx: 0, fz: 1, vx: 0, vz: 0, w: 0, hw: 0.97, hl: 2.2, mass: 1400, inertia: 3400,
    kind: 'ghost', loose: false,
    read() {
      if (!o.model || o.state.h) return false;
      const { position: p, quaternion: q } = o.model.root;
      const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), flat = Math.hypot(fx, fz) || 1;
      this.x = p.x; this.y = p.y; this.z = p.z; this.fx = fx / flat; this.fz = fz / flat;
      this.vx = o.state.v[0] + o.bump.vx; this.vz = o.state.v[2] + o.bump.vz;
      this.hw = o.model.halfWidth ?? 0.97; this.hl = o.model.halfLength ?? 2.2;
      return true;
    },
    push(dvx, dvz, _dw, dx, dz) {
      o.bump.vx += dvx; o.bump.vz += dvz; o.bump.x += dx; o.bump.z += dz;
      o.model!.root.position.x += dx; o.model!.root.position.z += dz;
    },
  };
}
const RATE = 1 / 20;

export function createNet(scene: THREE.Scene, world: RAPIER.World, room: string,
  options: { texture: number; shadow(): THREE.Object3D; status(players: number, problem: string): void }) {
  const others = new Map<number, Other>();
  const target = new THREE.Vector3(), turn = new THREE.Quaternion();
  let key = '', wait = 0, sending = 0, count = 0, problem = '', host = false;
  const nonce = 100 + Math.floor(Math.random() * 9900);
  const progress: Progress = { g: '', r: '', n: 0, d: 0, f: 0, u: nonce };
  let racers: number[] = [];
  let started: (race: string, slot: number) => void = () => {};
  /** players only: bots are not counted as people */
  const humans = () => { let n = 0; for (const id of others.keys()) if (id > 0) n++; return n; };
  const report = () => options.status(humans() + 1, problem);
  const neighbours: { x: number; z: number; vx: number; vz: number }[] = [];
  const round = (list: number[], k = 100) => list.map(n => Math.round(n * k) / k);

  function drop(id: number) {
    const o = others.get(id);
    if (!o) return;
    others.delete(id);
    if (o.local !== undefined) return;                 // its car belongs to whoever drives it
    removeSolid(world, o.solid);
    if (o.model) unload(o);
    report();
  }
  function unload(o: Other) {
    scene.remove(o.model!.root);
    o.model!.root.remove(o.shadow);
    disposeCar(o.model!.root.children);
    o.model = null;
  }
  const dressOf = (s: State) => `${s.c}|${s.k ?? ''}`;        // another car or another paint
  async function dress(id: number, o: Other) {
    const wanted = o.car = dressOf(o.state), colour = o.state.k;
    const model = await loadGarageCar(carById(o.state.c).id, TUNE.comHeight, options.texture, colour).catch(() => null);
    // could not be loaded: try again a little later, when their next messages come
    if (!model) return void setTimeout(() => { if (o.car === wanted) o.car = ''; }, 3000);
    if (others.get(id) !== o || o.car !== wanted) return disposeCar(model.root.children);
    if (o.model) unload(o);
    o.model = model;
    o.fresh = true;
    for (const w of model.wheels) w.pivot.position.set(w.position.x, w.position.y - TUNE.comHeight, w.position.z);
    model.root.add(o.shadow);
    scene.add(model.root);
  }

  const token = localStorage.getItem(`openroad.host.${room}`) ?? '';
  const events = new EventSource(`${rooms}events?room=${encodeURIComponent(room)}&host=${token}`);
  events.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.key) { key = m.key; host = m.host; problem = ''; for (const [id, o] of others) if (o.local === undefined) leaving(id); return report(); }
    if (m.left) { for (const [id, o] of others) if (o.from === m.left) leaving(id); return leaving(m.left); }
    if (m.start) { racers = m.racers; return started(m.start, m.slot); }
    const before = others.get(m.id);
    if (before && m.state.i < before.state.i) return;   // overtaken on the way by a newer one
    take(m.id, m.state);
    const told = new Set<number>();
    for (const w of (m.state as State).z ?? []) {
      const n = w as number[], u = n[0];
      told.add(-u);
      take(-u, { i: m.state.i, u, c: w[1] as string, k: n[2] < 0 ? undefined : n[2], p: n.slice(3, 6), q: n.slice(6, 10), v: n.slice(10, 13),
        s: n[13], h: n[14], g: '', r: w[15] as string, n: n[16], d: n[17], f: n[18] }, m.id);
    }
    for (const [id, o] of [...others]) if (o.from === m.id && !told.has(id)) drop(id);
  };
  /** A connection that drops for a moment comes straight back under a new number: the car is kept for a few seconds
   *  rather than taken away and loaded all over again, which left it unseen. */
  function leaving(id: number) {
    const o = others.get(id);
    if (o) o.gone = performance.now() + 4000;
  }
  function take(id: number, state: State, from?: number) {
    let o = others.get(id);
    // the same player under a new number
    if (!o && id > 0 && state.u !== undefined)
      for (const [old, was] of others) if (old > 0 && was.state.u === state.u) { others.delete(old); others.set(id, o = was); break; }
    if (!o) {
      const added = { state, at: performance.now(), car: '', model: null, shadow: options.shadow(), spin: 0, fresh: true, from, bump: { x: 0, z: 0, vx: 0, vz: 0 } } as unknown as Other;
      added.solid = ghostSolid(added);
      addSolid(world, added.solid);
      others.set(id, o = added);
      report();
    }
    // their own game has felt the blow too: from here on their figures carry it
    if (Math.hypot(state.v[0] - o.state.v[0], state.v[2] - o.state.v[2]) > 2) o.bump.vx = o.bump.vz = 0;
    o.state = state;
    o.at = performance.now();
    o.gone = 0;
    o.from = from;
    if (o.car !== dressOf(state)) dress(id, o);
  }
  /** Our own bots as they travel in our message. */
  function wire() {
    const list: Wire[] = [];
    for (const o of others.values()) {
      if (o.local === undefined) continue;
      const s = o.state;
      list.push([s.u!, s.c, s.k ?? -1, ...round(s.p, 10), ...round(s.q, 1000), ...round(s.v, 10), ...round([s.s]), s.h ?? 0, s.r, s.n, Math.round(s.d), Math.round(s.f * 100) / 100]);
    }
    return list.length ? list : undefined;
  }
  events.onerror = () => {
    // closed for good: the server said no (no such room, or full)
    problem = events.readyState === EventSource.CLOSED ? 'комната не найдена или заполнена' : 'нет связи';
    key = '';
    report();
  };

  return {
    get host() { return host; },
    nonce,
    /** The others themselves, for those who ask every frame (party.ts); bots too. */
    everyone: others,
    /** How many other people are in the room. */
    get friends() { return humans(); },
    /** Where the other people are, for bot drivers to steer round them. Refilled once a frame. */
    neighbours,
    /** The maker: the bots of one game as they are now (none: take them away). Call once a frame while they drive. */
    setBots(game: string, bots: OwnBot[]) {
      const kept = new Set<number>();
      for (const b of bots) {
        const id = -b.u, p = b.car.body.translation(), q = b.car.body.rotation(), v = b.car.body.linvel();
        kept.add(id);
        const state: State = { i: 0, u: b.u, c: b.c, k: b.k, h: b.car.ghost > 0 ? 1 : 0, g: '', r: b.r, n: b.n, d: b.d, f: b.f,
          p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w], v: [v.x, v.y, v.z], s: b.car.steerAngle };
        const o = others.get(id);
        if (o) { o.state = state; o.at = performance.now(); o.model = b.model; o.solid = b.car.solid; o.local = game; }
        else others.set(id, { state, at: performance.now(), car: '', model: b.model, shadow: b.model.root, spin: 0, fresh: false,
          solid: b.car.solid, bump: { x: 0, z: 0, vx: 0, vz: 0 }, local: game });
      }
      for (const [id, o] of [...others]) if (o.local === game && !kept.has(id)) drop(id);
    },
    /** The others as they are now: where their cars are and what they say. */
    peers() {
      return [...others.values()].filter(o => o.state.u !== undefined).map(o => {
        const p = o.model?.root.position;
        return { nonce: o.state.u!, bot: o.state.u! >= BOT, position: p ?? null, x: p?.x ?? o.state.p[0], z: p?.z ?? o.state.p[2], vx: o.state.v[0], vz: o.state.v[2],
          solid: o.solid, at: o.at, race: o.state.r, next: o.state.n, away: o.state.d, finished: o.state.f, knock: o.state.x, match: o.state.m, blows: o.state.y };
      });
    },
    onStart(handler: typeof started) { started = handler; },
    report(mine: Partial<Progress>) { Object.assign(progress, mine); },
    /** How many of the room stand in this start ring. */
    gathered(race: string) {
      let here = progress.g === race ? 1 : 0;
      for (const o of others.values()) if (o.state.g === race) here++;
      return { here, all: humans() + 1 };
    },
    /** Asks the server to start the race for everybody; false if it refused. */
    async start(race: string) {
      const answer = await fetch(`${rooms}start?room=${encodeURIComponent(room)}&key=${key}&race=${race}`, { method: 'POST' }).catch(() => null);
      return !!answer?.ok;
    },
    /** Our place among the players of the race, and how many there are. */
    place(race: string, next: number, distance: number, time: number | null) {
      let ahead = 0, of = 1;
      for (const id of [...racers, ...[...others.keys()].filter(id => id < 0)]) {
        const s = others.get(id)?.state;
        if (!s || s.r !== race) continue;
        of++;
        if (time !== null ? s.f > 0 && s.f < time : s.f > 0 || s.n * 100000 - s.d > next * 100000 - distance) ahead++;
      }
      return { place: ahead + 1, of };
    },
    /** Once a frame: our car goes out, the others move. */
    update(car: Vehicle, carId: string, elapsed: number, paint?: number) {
      wait -= elapsed;
      if (key && wait <= 0 && sending < 4) {
        wait = RATE;
        sending++;
        const p = car.body.translation(), q = car.body.rotation(), v = car.body.linvel();
        const state: State = { ...progress, z: wire(), h: car.ghost > 0 ? 1 : 0, k: paint, i: ++count, c: carId, p: round([p.x, p.y, p.z]), q: round([q.x, q.y, q.z, q.w], 1000), v: round([v.x, v.y, v.z]), s: round([car.steerAngle])[0] };
        fetch(`${rooms}state?room=${encodeURIComponent(room)}&key=${key}`, { method: 'POST', body: JSON.stringify(state) })
          .catch(() => {}).finally(() => { sending--; });
      }
      const blend = 1 - Math.exp(-14 * elapsed);
      neighbours.length = 0;
      for (const [id, o] of others) if (id > 0) neighbours.push({ x: o.model?.root.position.x ?? o.state.p[0], z: o.model?.root.position.z ?? o.state.p[2], vx: o.state.v[0], vz: o.state.v[2] });
      // bots of a maker who has fallen silent are taken away rather than left standing on the road
      for (const [id, o] of others) if (o.from !== undefined && performance.now() - o.at > 10_000 || o.gone && performance.now() > o.gone) drop(id);
      for (const o of others.values()) {
        if (!o.model || o.local !== undefined) continue;
        const { p, q, v, s } = o.state, root = o.model.root;
        const age = Math.min(0.4, (performance.now() - o.at) / 1000);     // carry on a little between messages
        // what a blow moved it by carries on, and fades as the other side's own messages catch up
        const b = o.bump;
        settle(b, elapsed);
        target.set(p[0] + v[0] * age + b.x, p[1] + v[1] * age, p[2] + v[2] * age + b.z);
        const jumped = o.fresh || root.position.distanceTo(target) > 8;
        if (jumped) { root.position.copy(target); root.quaternion.set(q[0], q[1], q[2], q[3]); o.fresh = false; }
        else { root.position.lerp(target, blend); root.quaternion.slerp(turn.set(q[0], q[1], q[2], q[3]), blend); }
        const forward = v[0] * 2 * (q[0] * q[2] + q[3] * q[1]) + v[2] * (1 - 2 * (q[0] * q[0] + q[1] * q[1]));
        root.visible = !o.state.h || Math.floor(performance.now() / 110) % 3 > 0;
        o.spin += forward / (o.model.radius ?? 0.35) * elapsed;
        o.model.wheels.forEach((w, i) => {
          w.spin.rotation.x = o.spin;
          if (i < 2) w.pivot.rotation.y = s;
        });
        lodCar(o.model);
      }
    },
  };
}
