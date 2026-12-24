// Speed cameras and bonus boards.
import type { Spot } from './town.ts';
import type { Prop } from './props.ts';

export function createEvents(traps: Spot[], props: Prop[], toast: (text: string) => void, earn: (money: number) => void) {
  const boards = props.filter(p => p.kind === 'board');
  // kept with the records of the cameras, so a board pays once and not again after every visit;
  // the name begins like theirs: wiping the progress forgets both
  const PAID = 'openroad.trapboards';
  const name = (b: Prop) => `${Math.round(b.home.x)}:${Math.round(b.home.z)}`;
  const known = new Set(boards.map(name)), seen = new Set<Prop>();
  let paid = new Set<string>();
  try { paid = new Set((JSON.parse(localStorage.getItem(PAID) ?? '[]') as string[]).filter(id => known.has(id))); } catch { /* none yet */ }
  const inside = traps.map(() => false);
  const best = (key: string) => Number(localStorage.getItem(`openroad.${key}`) ?? 0);
  const keep = (key: string, value: number) => localStorage.setItem(`openroad.${key}`, String(value));

  return (x: number, z: number, speed: number) => {
    traps.forEach((t, i) => {
      const near = Math.hypot(x - t.x, z - t.z) < 8;
      if (near && !inside[i] && speed * 3.6 > 30) {
        const kmh = Math.round(speed * 3.6), record = kmh > best(`trap${i}`);
        if (record) keep(`trap${i}`, kmh);
        if (record) earn(100);
        toast(`Радар ${i + 1}: ${kmh} км/ч${record ? ' · рекорд! +100 $' : ` · рекорд ${best(`trap${i}`)}`}`);
      }
      inside[i] = near;
    });

    for (const b of boards) {
      if (seen.has(b) || b.smashed === undefined || !b.body) continue;
      const p = b.body.translation();
      if (Math.hypot(p.x - b.home.x, p.z - b.home.z) > 0.6) {
        seen.add(b);
        if (paid.has(name(b))) continue;
        paid.add(name(b));
        try { localStorage.setItem(PAID, JSON.stringify([...paid])); } catch { /* this visit only */ }
        earn(60);
        toast(`Щит разбит: ${paid.size} из ${boards.length} · +60 $`);
      }
    }
  };
}
