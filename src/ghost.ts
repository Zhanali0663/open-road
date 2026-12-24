// The ghost of one's best run: every career race is recorded, the fastest run of each is kept in the browser
// and drives along the next time as a see-through car. It touches nothing and costs two things to draw.
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import type { CarModel } from './carModel.ts';
import type { Race, Run } from './races.ts';

// ------------------------------------------------------------- the recording, as numbers
const RATE = 0.1;                 // s between two moments
const MOST = 6000;                // moments in one recording: ten minutes, a longer run is not kept
const WIDTH = 6;                  // x, y, z, heading, pitch, lean
const GRAIN = [0.03, 0.03, 0.03, 0.006, 0.012, 0.012];   // what one step of each figure is worth, m and rad
const JUMP = 12;                  // m in a tenth of a second: put back on the road, not driven

export interface Recording { time: number; gates: number[]; count: number; data: Float32Array; }

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Whole numbers as half bytes: three bits of the number and one saying that more follows. Most need one. */
export function pack(data: Float32Array, count: number): string {
  let text = '', half = -1;
  const put = (n: number) => { if (half < 0) half = n; else { text += String.fromCharCode(half << 4 | n); half = -1; } };
  const before = new Int32Array(WIDTH), change = new Int32Array(WIDTH);
  for (let i = 0; i < count; i++) for (let k = 0; k < WIDTH; k++) {
    const now = Math.round(data[i * WIDTH + k] / GRAIN[k]), step = now - before[k];
    // a car keeps its speed for the most part: only the change of the change is written
    const d = step - change[k];
    before[k] = now; change[k] = step;
    let left = d < 0 ? -d * 2 - 1 : d * 2;
    while (left > 7) { put(left & 7 | 8); left = Math.floor(left / 8); }
    put(left);
  }
  if (half >= 0) put(0);
  return btoa(text);
}
export function unpack(packed: string, count: number): Float32Array {
  const text = atob(packed), data = new Float32Array(count * WIDTH);
  let at = 0;
  const take = () => {
    if (at >= text.length * 2) throw new Error('cut short');
    const byte = text.charCodeAt(at >> 1);
    return at++ % 2 ? byte & 15 : byte >> 4;
  };
  const before = new Int32Array(WIDTH), change = new Int32Array(WIDTH);
  for (let i = 0; i < count; i++) for (let k = 0; k < WIDTH; k++) {
    let n = 0, scale = 1, part: number;
    do { part = take(); n += (part & 7) * scale; scale *= 8; } while (part & 8);
    change[k] += n % 2 ? -(n + 1) / 2 : n / 2;
    before[k] += change[k];
    data[i * WIDTH + k] = before[k] * GRAIN[k];
  }
  return data;
}

/** A number for the exact course of a race: another course, another number. */
export function routeMark(race: Race): string {
  let h = 2166136261;
  const add = (n: number) => { h = Math.imul(h ^ (Math.round(n) | 0), 16777619); };
  for (const [x, z] of race.path) { add(x); add(z); }
  for (const g of race.gates) { add(g.x); add(g.z); }
  return (h >>> 0).toString(36);
}

/** Writes down a run, a moment every tenth of a second whatever the frame rate. */
export function createRecorder() {
  const data = new Float32Array(MOST * WIDTH), last = new Float32Array(WIDTH);
  let count = 0, before = 0, whole = true, gates: number[] = [];
  return {
    start() { count = 0; before = -1; whole = true; gates = []; },
    gate(time: number) { gates.push(Math.round(time * 100) / 100); },
    /** Where the car is at `time`. */
    add(time: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number) {
      // wound back: what was written after this moment never happened
      if (before >= 0 && time < before) {
        count = Math.min(count, Math.floor(time / RATE) + 1);
        gates = gates.filter(g => g <= time);
        before = -1;
      }
      // the heading is counted on past half a turn, so nothing jumps
      if (before >= 0) yaw = last[3] + wrap(yaw - last[3]);
      while (whole && count * RATE <= time + 1e-6) {
        if (count >= MOST) { whole = false; break; }
        const f = before < 0 ? 1 : Math.min(1, Math.max(0, (count * RATE - before) / Math.max(1e-6, time - before))), o = count * WIDTH;
        // half way through being put back is nowhere: one end or the other
        const t = before >= 0 && Math.hypot(x - last[0], z - last[2]) > JUMP ? Math.round(f) : f;
        data[o] = before < 0 ? x : last[0] + (x - last[0]) * t;
        data[o + 1] = before < 0 ? y : last[1] + (y - last[1]) * t;
        data[o + 2] = before < 0 ? z : last[2] + (z - last[2]) * t;
        data[o + 3] = before < 0 ? yaw : last[3] + (yaw - last[3]) * t;
        data[o + 4] = before < 0 ? pitch : last[4] + (pitch - last[4]) * t;
        data[o + 5] = before < 0 ? roll : last[5] + (roll - last[5]) * t;
        count++;
      }
      last[0] = x; last[1] = y; last[2] = z; last[3] = yaw; last[4] = pitch; last[5] = roll;
      before = time;
    },
    /** The finished run, or nothing when it was too long to keep. Good until the next start. */
    done(time: number): Recording | null { return whole && count > 10 ? { time, gates, count, data } : null; },
  };
}

/** Where the car of a recording was at `time`: x, y, z, heading, pitch, lean. False when that is not known. */
export function poseAt(r: Recording, time: number, out: Float32Array): boolean {
  const at = time / RATE, last = r.count - 1;
  if (at > last + 1 || r.count < 2) return false;
  const i = Math.min(last - 1, Math.max(0, Math.floor(at))), f = Math.min(1, Math.max(0, at - i)), d = r.data;
  const b = i * WIDTH, c = b + WIDTH;
  if (Math.hypot(d[c] - d[b], d[c + 2] - d[b + 2]) > JUMP) {
    for (let k = 0; k < WIDTH; k++) out[k] = d[(f < 0.5 ? b : c) + k];
    return true;
  }
  // a curve through the moments, not straight lines between them; at a jump it does not look past it
  const a = i > 0 && Math.hypot(d[b] - d[b - WIDTH], d[b + 2] - d[b - WIDTH + 2]) < JUMP ? b - WIDTH : b;
  const e = i < last - 1 && Math.hypot(d[c + WIDTH] - d[c], d[c + WIDTH + 2] - d[c + 2]) < JUMP ? c + WIDTH : c;
  for (let k = 0; k < WIDTH; k++) {
    const from = a === b ? d[c + k] - d[b + k] : (d[c + k] - d[a + k]) / 2;
    const to = e === c ? d[c + k] - d[b + k] : (d[e + k] - d[b + k]) / 2, step = d[c + k] - d[b + k];
    out[k] = d[b + k] + f * (from + f * (3 * step - 2 * from - to + f * (from + to - 2 * step)));
  }
  return true;
}

/** «−0,8 с» when ahead of the ghost, «+1,2 с» when behind. */
export const gapText = (seconds: number) => {
  const tenths = Math.round(seconds * 10);
  return `${tenths > 0 ? '+' : tenths < 0 ? '−' : '±'}${(Math.abs(tenths) / 10).toFixed(1).replace('.', ',')} с`;
};

// ------------------------------------------------------------- the shelf in the browser
type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const KEY = 'openroad.ghost.';
/** Letters all ghosts together may take; the oldest make room. The browser gives about five million. */
export const ROOM = 600_000;

export function createShelf(store: Shelf, room = ROOM) {
  const names = () => Array.from({ length: store.length }, (_, i) => store.key(i)!).filter(k => k.startsWith(KEY));
  /** Removes the ghost made longest ago, but not `keep`. False when there is none. */
  const dropOldest = (keep: string) => {
    let oldest = '', when = Infinity;
    for (const k of names()) if (k !== keep) {
      let made = 0;
      try { made = Number(JSON.parse(store.getItem(k)!).made) || 0; } catch { /* broken: the first to go */ }
      if (made < when) { when = made; oldest = k; }
    }
    if (oldest) store.removeItem(oldest);
    return !!oldest;
  };
  return {
    load(race: Race): Recording | null {
      const key = KEY + race.id;
      try {
        const text = store.getItem(key);
        if (!text) return null;
        const g = JSON.parse(text);
        if (g.v === 1 && g.route === routeMark(race) && g.gates.length === race.gates.length - 1 && g.count > 10 && g.count <= MOST && g.time > 0)
          return { time: g.time, gates: g.gates, count: g.count, data: unpack(g.data, g.count) };
        store.removeItem(key);        // another course, or another version of the game
      } catch { try { store.removeItem(key); } catch { /* no storage at all */ } }
      return null;
    },
    save(race: Race, r: Recording) {
      const key = KEY + race.id;
      const text = JSON.stringify({ v: 1, route: routeMark(race), made: Date.now(), time: r.time, gates: r.gates, count: r.count, data: pack(r.data, r.count) });
      try {
        let used = text.length;
        for (const k of names()) if (k !== key) used += store.getItem(k)!.length;
        while (used > room) {
          if (!dropOldest(key)) break;
          used = text.length;
          for (const k of names()) if (k !== key) used += store.getItem(k)!.length;
        }
        for (;;) {
          // the place may be short for other reasons: then older ghosts go too
          try { store.setItem(key, text); return true; } catch { if (!dropOldest(key)) return false; }
        }
      } catch { return false; }
    },
  };
}

const SWITCH = 'openroad.ghosts';
export const ghostOn = () => { try { return localStorage.getItem(SWITCH) !== '0'; } catch { return true; } };
export const setGhost = (on: boolean) => { try { localStorage.setItem(SWITCH, on ? '1' : '0'); } catch { /* this visit only */ } };

// ------------------------------------------------------------- the car on the road
/** The whole car as one thinned shape, its wheels included. */
function outline(model: CarModel): THREE.BufferGeometry {
  model.root.updateWorldMatrix(true, true);
  const parts: THREE.Mesh[] = [], inverse = model.root.matrixWorld.clone().invert(), place = new THREE.Matrix4(), turn = new THREE.Matrix3();
  // the soft shadow hangs on the root itself and is left out
  for (const part of [model.shell, ...model.wheels.map(w => w.pivot)])
    part.traverse(o => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.attributes.normal) parts.push(o as THREE.Mesh); });
  const points = parts.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  const corners = parts.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.attributes.position.count), 0);
  const position = new Float32Array(points * 3), normal = new Float32Array(points * 3), v = new THREE.Vector3();
  let index = new Uint32Array(corners), from = 0, at = 0;
  for (const m of parts) {
    const g = m.geometry, p = g.attributes.position, n = g.attributes.normal;
    place.multiplyMatrices(inverse, m.matrixWorld);
    turn.getNormalMatrix(place);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(place).toArray(position, (from + i) * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize().toArray(normal, (from + i) * 3);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index[at++] = from + g.index.getX(i);
    else for (let i = 0; i < p.count; i++) index[at++] = from + i;
    from += p.count;
  }
  // a centimetre or two cannot be seen on something half transparent
  if (MeshoptSimplifier.supported) try { index = MeshoptSimplifier.simplify(index, position, 3, 0, 0.02, ['ErrorAbsolute'])[0] as Uint32Array<ArrayBuffer>; } catch { /* as it was */ }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.BufferAttribute(position, 3));
  shape.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  shape.setIndex(new THREE.BufferAttribute(index, 1));
  return shape;
}

export function createGhost(scene: THREE.Scene, model: CarModel) {
  // drawn twice: first only its depth, then the glow, so the seats and the far side do not shine through
  const look = new THREE.MeshLambertMaterial({ color: 0x8fdcff, emissive: 0x1d6fa8, transparent: true, opacity: 0.4, depthWrite: false });
  const depth = new THREE.Mesh<THREE.BufferGeometry>(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  const glow = new THREE.Mesh(depth.geometry, look);
  depth.renderOrder = 1; glow.renderOrder = 2;
  depth.rotation.order = 'YXZ';
  depth.visible = false;
  depth.add(glow);
  scene.add(depth);
  let shapeOf: THREE.Object3D | null = null;
  void MeshoptSimplifier.ready;

  const shelf = createShelf(globalThis.localStorage), recorder = createRecorder();
  const pose = new Float32Array(WIDTH), turned = new THREE.Euler(0, 0, 0, 'YXZ');
  let run: Run | null = null, best: Recording | null = null, showing = false;

  function begin(next: Run) {
    run = next;
    best = shelf.load(next.race);
    showing = !!best && ghostOn();
    recorder.start();
    if (!showing || shapeOf === model.shell) return;
    depth.geometry.dispose();
    depth.geometry = glow.geometry = outline(model);
    shapeOf = model.shell;
  }

  return {
    /** Once a frame in a race without friends, after its clock has moved on. Returns the gap to show at a checkpoint. */
    update(now: Run, event: 'count' | 'go' | 'gate' | 'finish' | null): string {
      if (now !== run) begin(now);
      const at = model.root.position;
      if (now.countdown <= 0) {
        turned.setFromQuaternion(model.root.quaternion, 'YXZ');
        recorder.add(now.time, at.x, at.y, at.z, turned.y, turned.x, turned.z);
      }
      let said = '';
      if (event === 'gate' || event === 'finish') {
        recorder.gate(now.time);
        const then = best?.gates[now.next - 2];
        if (showing && then !== undefined) said = gapText(now.time - then);
      }
      if (event === 'finish') {
        const mine = recorder.done(now.time);
        if (mine && (!best || mine.time < best.time)) shelf.save(now.race, mine);
        this.stop();
        return said;
      }
      depth.visible = showing && poseAt(best!, Math.max(0, now.time), pose);
      if (depth.visible) {
        depth.position.set(pose[0], pose[1], pose[2]);
        depth.rotation.set(pose[4], pose[3], pose[5]);
        // it melts away close to one's own car, or it would hide the road; and at its own finish
        const near = Math.min(1, Math.max(0, (depth.position.distanceTo(at) - 2.5) / 6)), left = Math.min(1, Math.max(0, best!.time + 0.1 - now.time) * 2);
        look.opacity = 0.42 * near * left;
        depth.visible = look.opacity > 0.01;
      }
      return said;
    },
    /** The race is over, lost or left: nothing of it stays. */
    stop() { run = best = null; showing = depth.visible = false; },
  };
}
