// Rewind, as in Forza: a press takes the car and the world a few seconds back to a sound moment and time
// stands there; a second press goes further, and then the driver says when to go on.
import type { Vehicle } from './vehicle.ts';
import type RAPIER from '@dimforge/rapier3d-compat';

/** Remembers how the rest of the world stands; the returned function puts it back. */
export type Keep = () => () => void;
interface Moment { p: RAPIER.Vector; q: RAPIER.Rotation; v: RAPIER.Vector; w: RAPIER.Vector; good: boolean; rest?: () => void; }

const STEP = 45, FAR = 65;     // one press: at least 4.5 s back, at most 6.5 s in search of a sound moment
const MOST = 2;                // presses in a row
const AFRESH = 5;              // s of driving after which both are there again

/** On its wheels, going where it points and not in the middle of a hit. */
function sound(car: Vehicle) {
  const q = car.body.rotation(), v = car.body.linvel(), speed = Math.hypot(v.x, v.z);
  const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return 1 - 2 * (q.x * q.x + q.z * q.z) > 0.9 && !car.impact && speed > 3 && (v.x * fx + v.z * fz) / speed > 0.97;
}

export function createRewind() {
  const past: Moment[] = [];
  let wait = 0, back = 0, target = 0, used = 0, driven = 0, on = false;
  return {
    clear() { past.length = 0; on = false; used = 0; },
    /** True while time runs backwards or stands waiting. */
    get on() { return on; },
    /** How many more presses there are. */
    get left() { return MOST - used; },
    press() {
      if (used >= MOST || past.length < 2) return;
      used++;
      const from = past.length - 1;
      target = Math.max(0, from - STEP);
      while (target > 0 && !past[target].good && from - target < FAR) target--;
      on = true;
      back = driven = 0;
    },
    resume() { on = false; },
    /** Once a frame. */
    update(car: Vehicle, dt: number, keep?: Keep) {
      const b = car.body;
      if (!on) {
        if (used && (driven += dt) > AFRESH) used = 0;
        if ((wait -= dt) <= 0) {
          wait = 0.1;
          past.push({ p: b.translation(), q: b.rotation(), v: b.linvel(), w: b.angvel(), good: sound(car), rest: keep?.() });
          if (past.length > MOST * FAR + 10) past.shift();
        }
        return false;
      }
      back += dt;
      while (back >= 0.02 && past.length - 1 > target) { back -= 0.02; past.pop(); }
      const m = past[past.length - 1];
      b.setTranslation(m.p, true);
      b.setRotation(m.q, true);
      b.setLinvel(m.v, true);
      b.setAngvel(m.w, true);
      car.roll(Math.hypot(m.v.x, m.v.z));
      car.impact = 0;
      m.rest?.();
      return true;
    },
  };
}
