// Stunt points while driving: drift, speed, jumps, near misses and smashing, chained into a multiplier.
import type { Vehicle } from './vehicle.ts';
import type { Profile } from './profile.ts';

export function createSkills(profile: () => Profile, say: (text: string) => void) {
  let points = 0, mult = 1, idle = 0, label = '', air = 0, takeoff = { x: 0, z: 0 }, drifting = false;
  const passed = new Map<object, number>();
  const hud = document.getElementById('skill')!;
  const show = () => {
    hud.hidden = points < 30;
    if (!hud.hidden) hud.textContent = `${label} ${Math.round(points).toLocaleString('ru-RU')} × ${mult}`;
  };
  const add = (name: string, amount: number, fresh: boolean) => {
    if (fresh && points > 0) mult = Math.min(5, mult + 0.5);
    points += amount; label = name; idle = 0;
  };
  function bank() {
    const p = profile(), total = Math.round(points * mult);
    if (total >= 100) {
      p.xp += Math.round(total / 4);
      const paid = Math.min(300, Math.round(total / 80));
      p.money += paid;
      p.stats.chain = Math.max(p.stats.chain, total);
      say(`Трюки: ${total.toLocaleString('ru-RU')} очков · +${paid} $`);
    }
    points = 0; mult = 1;
  }
  return {
    /** `others` are cars near by that can be passed closely; `smashed` is how many things were just hit. */
    update(car: Vehicle, others: { x: number; z: number }[], smashed: number, dt: number) {
      const p = profile(), at = car.body.translation(), speed = Math.abs(car.speed), kmh = speed * 3.6;
      p.stats.distance += speed * dt;
      p.stats.topSpeed = Math.max(p.stats.topSpeed, Math.round(kmh));
      const flying = car.wheels.every(w => !w.grounded);
      if (flying) { if (!air) takeoff = { x: at.x, z: at.z }; air += dt; idle = 0; }
      else if (air) {
        if (air > 0.35) {
          const far = Math.hypot(at.x - takeoff.x, at.z - takeoff.z);
          p.stats.air += air;
          p.stats.jump = Math.max(p.stats.jump, Math.round(far));
          add(`Прыжок ${Math.round(far)} м`, air * 500, true);
        }
        air = 0;
      }
      const sliding = !flying && Math.abs(car.slide) > 0.2 && speed > 9;
      if (sliding) {
        const gained = Math.abs(car.slide) * speed * dt * 12;
        p.stats.drift += gained;
        add('Дрифт', gained, !drifting);
      }
      drifting = sliding;
      if (kmh > 130) add('Скорость', dt * 40, false);
      if (smashed) { p.stats.smashed += smashed; add('Снос', 60 * smashed, true); }
      for (const o of others) {
        const d = Math.hypot(at.x - o.x, at.z - o.z);
        const wait = passed.get(o) ?? 0;
        if (d < 3.6 && speed > 16 && !wait && !car.impact) {
          p.stats.nearMiss++;
          add('На волоске!', 200, true);
          passed.set(o, 3);
        } else if (wait) passed.set(o, Math.max(0, wait - dt));
      }
      // a real crash loses the whole chain
      if (car.impact > 6 && points > 0) { points = 0; mult = 1; say('Цепочка трюков потеряна'); }
      if (points > 0 && (idle += dt) > 2.5) bank();
      show();
    },
  };
}
