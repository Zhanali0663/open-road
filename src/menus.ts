// Full-screen windows: the map of races and the garage. They only show data and report clicks.
import { zoomable } from './zoom.ts';
import { CARS, CLASSES, carById, tuneFor, type CarClass, type CarSpec, BUILDS, buildOf } from './cars.ts';
import { owns, type Profile } from './profile.ts';
import { money, careerOrder, passedIn, classOpen, levelsOf, upgraded, upgradePrice, CHAPTERS, UPGRADES, starsOf } from './progress.ts';
import { modeOf, modeTag, drawBadge, badgeCanvas, raceColor, TONE } from './icons.ts';
import type { Marks } from './activities.ts';
import type { Race, Point } from './races.ts';

const $ = (id: string) => document.getElementById(id)!;
export const CLASS_COLOR: Record<CarClass, string> = { C: '#22c55e', B: '#f59e0b', A: '#ef4444', S: '#a855f7' };
const badge = (c: CarClass) => `<i class="cls" style="background:${CLASS_COLOR[c]}">${c}</i>`;
export { money };
const COLOURS = [0xc01616, 0xe05a10, 0xe8b30c, 0x6fae14, 0x12703a, 0x0d8a9a, 0x1546c0, 0x5b25b5, 0xd9368b, 0xe8e8e4, 0x9aa0a8, 0x17181c];

/** What the player sees of a car, worked out from its real handling. */
export function figures(car: CarSpec) {
  const t = tuneFor(car);
  const hp = Math.max(...t.torque.map(([rpm, nm]) => rpm * nm)) / 9549 * 1.36 * t.power;
  const top = Math.cbrt(hp * 736 * 0.85 / t.drag) * 3.6;
  return { hp: Math.round(hp), top: Math.round(top), grip: car.grip, drive: car.rear === 0 ? 'передний' : car.rear === 1 ? 'задний' : 'полный' };
}

import { photo } from './photo.ts';

export interface MapWorld { size: number; roads: { points: Point[]; color: string; width: number }[]; }

export function createMenus(world: MapWorld, races: Race[], actions: {
  travel(race: Race): void; guide(race: Race | null): void; guided(): Race | null; drive(id: string): void;
  teleport(x: number, z: number): void; royale(): void; upgrade(part: number): void; paint(colour: number): void;
}, exists: (race: Race) => boolean) {
  const screen = $('screen'), title = $('screen-title'), body = $('screen-body');
  let open: 'map' | 'garage' | 'other' | null = null;
  let marks: Marks | null = null;
  let filter: CarClass | null = null;
  let picked = '';                   // the car looked at in the shop
  const close = () => { open = null; screen.hidden = true; };
  $('screen-close').onclick = close;

  function showMap(profile: Profile, x: number, z: number) {
    open = 'map';
    screen.hidden = false;
    title.textContent = `Карьера: пройдено ${Object.keys(profile.passed).length} · ★ ${starsOf(profile)} · ${money(profile.money)}${profile.cheat ? ' · клик по карте: телепорт' : ''}`;
    body.innerHTML = '<canvas id="bigmap" width="720" height="720"></canvas><div id="list"></div>';
    const canvas = $('bigmap') as HTMLCanvasElement, c = canvas.getContext('2d')!;
    const k = canvas.width / world.size, at = (px: number, pz: number): [number, number] => [(world.size / 2 - px) * k, (world.size / 2 - pz) * k];
    const line = (points: Point[], color: string, width: number) => {
      c.strokeStyle = color; c.lineWidth = width; c.lineJoin = 'round'; c.beginPath();
      points.forEach(([px, pz], i) => (i ? c.lineTo(...at(px, pz)) : c.moveTo(...at(px, pz))));
      c.stroke();
    };
    const known = careerOrder(races).filter(exists);
    const colour = new Map(careerOrder(races).map((r, i) => [r.id, raceColor(i)]));
    let last = -1;
    const zoom = zoomable(canvas, () => draw(last));
    const draw = (chosen: number) => {
      last = chosen;
      c.setTransform(1, 0, 0, 1, 0, 0);
      const ground = c.createLinearGradient(0, 0, canvas.width, canvas.height);
      ground.addColorStop(0, '#2c4433'); ground.addColorStop(1, '#17241f');
      c.fillStyle = ground; c.fillRect(0, 0, canvas.width, canvas.height);
      c.fillStyle = '#ffffff0d';
      for (let i = 60; i < canvas.width; i += 60) { c.fillRect(i, 0, 1, canvas.height); c.fillRect(0, i, canvas.width, 1); }
      // a dark edge under every road, so they stand off the ground
      c.lineCap = 'round';
      const { k: z, x: ox, y: oy } = zoom.view, fine = 1 / Math.sqrt(z);     // marks grow slower than the land
      c.setTransform(z, 0, 0, z, ox, oy);
      for (const r of world.roads) line(r.points, '#0b110e', (r.width + 3) * fine);
      for (const r of world.roads) line(r.points, r.color, r.width * fine);
      if (chosen >= 0) line(races[chosen].path, '#00e5ff', 5 * fine);
      for (const zone of marks?.zones ?? []) line(zone.points, zone.kind === 'drift' ? '#b45bff' : '#1fd0ff', 4 * fine);
      c.fillStyle = '#ffc400';
      marks?.stars.forEach(([sx, sz], i) => { if (!profile.stars.includes(i)) { c.beginPath(); c.arc(...at(sx, sz), 3 * fine, 0, 7); c.fill(); } });
      for (const zone of marks?.zones ?? [])
        drawBadge(c, zone.kind, ...at(...zone.points[0]), 17 * fine, TONE[zone.kind]);
      // the chosen one is drawn last, on top of its neighbours
      for (const r of [...known].sort((a, b) => Number(races[chosen] === a) - Number(races[chosen] === b)))
        drawBadge(c, modeOf(r.kind), ...at(...r.path[0]), (races[chosen] === r ? 36 : profile.passed[r.id] ? 21 : 28) * fine, colour.get(r.id)!, r.id in profile.passed);
      const [px, py] = at(x, z);
      c.fillStyle = '#ff2d6f'; c.strokeStyle = '#fff'; c.lineWidth = 2 * fine; c.beginPath(); c.arc(px, py, 6 * fine, 0, 7); c.fill(); c.stroke();
    };
    draw(-1);
    canvas.onclick = e => {
      const box = canvas.getBoundingClientRect();
      // a click on a race's badge is the choice of that race
      const mx = (e.clientX - box.left) / box.width * canvas.width, my = (e.clientY - box.top) / box.height * canvas.height;
      if (zoom.dragged) return;
      const { k: z, x: ox, y: oy } = zoom.view, px0 = (mx - ox) / z, py0 = (my - oy) / z;
      const hit = known.find(r => { const [px, py] = at(...r.path[0]); return Math.hypot(px - px0, py - py0) < 16 / Math.sqrt(z); });
      if (hit) { close(); return actions.guide(hit); }
      if (!profile.cheat) return;
      close();
      actions.teleport(world.size / 2 - px0 / k, world.size / 2 - py0 / k);
    };
    const list = $('list');
    list.insertAdjacentHTML('beforeend', '<p class="hint">Навигация выключена, пока вы не выберете гонку: «Маршрут» в списке или значок на карте.</p>');
    const fight = document.createElement('div');
    fight.className = 'race';
    fight.style.setProperty('--c', '#8a2be2');
    fight.innerHTML = `<i class="tile"><img src="${badgeCanvas('royale', '#8a2be2', 96).toDataURL()}" alt=""></i><b>Королевская битва</b><small><span class="chip">вся карта · 16 водителей</span><span class="chip">дым, дуэли, финал</span><span class="chip money">3 000 $</span></small>`;
    const go = document.createElement('button');
    go.textContent = 'Играть';
    go.onclick = () => { close(); actions.royale(); };
    fight.append(go);
    list.append(fight);
    // only what has been reached: a race still to come is not named, counted or marked anywhere
    for (const cls of CLASSES) {
      const chapter = CHAPTERS.findIndex(ch => ch.cls === cls);
      if (!known.some(r => r.class === cls)) continue;
      list.insertAdjacentHTML('beforeend', `<h3>${badge(cls)} Этап ${chapter + 1}: ${CHAPTERS[chapter].name} — пройдено ${passedIn(profile, cls)}</h3>`);
      known.forEach((r, i) => {
        if (r.class !== cls) return;
        const best = profile.best[r.id];
        const row = document.createElement('div');
        row.className = `race${profile.passed[r.id] ? ' passed' : ''}`;
        row.style.setProperty('--c', colour.get(r.id)!);
        const stars = profile.passed[r.id] ? `<span class="chip stars">${'★'.repeat(4 - profile.passed[r.id])}</span>` : '';
        row.innerHTML = `<i class="tile"><img src="${badgeCanvas(modeOf(r.kind), colour.get(r.id)!, 96, r.id in profile.passed).toDataURL()}" alt=""></i><b>${i + 1}. ${r.name}</b><small>${stars}<span class="chip">${r.kind}</span>${r.need ? `<span class="chip">только ${r.need.name}</span>` : ''}<span class="chip">${(r.length / 1000).toFixed(1)} км</span><span class="chip money">${money(r.reward)}</span><span class="chip">золото ${r.gold} с</span>${best ? `<span class="chip">рекорд ${best.toFixed(1)} с</span>` : ''}</small>`;
        // jumping to a start is the developer's shortcut: everybody else drives there
        const jumps = profile.cheat ? [['К старту', actions.travel] as const] : [];
        const chosen = actions.guided() === r;
        for (const [label, act] of [[chosen ? 'Убрать маршрут' : 'Маршрут', () => actions.guide(chosen ? null : r)] as const, ...jumps]) {
          const b = document.createElement('button');
          b.textContent = label;
          b.onclick = () => { close(); act(r); };
          row.append(b);
        }
        row.onpointerenter = row.onclick = () => draw(races.indexOf(r));
        list.append(row);
      });
    }
  }

  function showGarage(profile: Profile, only: CarClass | null = filter) {
    open = 'garage';
    filter = only;
    screen.hidden = false;
    title.textContent = `Магазин машин · ${money(profile.money)} · уровень ${profile.level}${profile.cheat ? ' · РАЗРАБ' : ''}`;
    // the list keeps its place when something is bought and the window is drawn again
    const at = document.getElementById('lot')?.scrollTop ?? 0;
    body.innerHTML = '<div id="tabs"></div><div id="garage"><div id="lot"></div><div id="show"></div></div>';
    for (const cls of [null, ...CLASSES]) {
      const b = document.createElement('button');
      b.innerHTML = cls ? `${badge(cls)} ${CARS.filter(c => c.class === cls).length}` : `Все ${CARS.length}`;
      b.className = cls === filter ? 'on' : '';
      b.onclick = () => showGarage(profile, cls);
      $('tabs').append(b);
    }
    const listed = CARS.filter(c => !filter || c.class === filter);
    const shut = (car: CarSpec) => !owns(profile, car) && !classOpen(profile, car.class);
    const state = (car: CarSpec) => profile.car === car.id ? 'выбрана' : owns(profile, car) ? 'в гараже'
      : shut(car) ? `🔒 ${money(car.price)}` : money(car.price);
    const rows = new Map<string, HTMLButtonElement>();

    /** The right side: the car that was clicked, its picture and figures. */
    const look = (car: CarSpec) => {
      picked = car.id;
      rows.forEach((row, id) => row.classList.toggle('on', id === car.id));
      const mine = profile.car === car.id, have = owns(profile, car);
      const parts = levelsOf(profile, car.id), f = figures(have ? upgraded(car, parts) : car);
      const bar = (name: string, value: string, share: number) =>
        `<div class="stat"><span>${name}</span><i><u style="width:${Math.round(Math.max(0.04, Math.min(1, share)) * 100)}%"></u></i><b>${value}</b></div>`;
      const show = $('show');
      show.innerHTML = `<div class="shot"><img alt=""><small>Готовлю фото…</small></div>
        <h2>${badge(car.class)} ${car.name}</h2><p class="build">${BUILDS[buildOf(car)].name}</p>
        ${bar('Мощность', `${f.hp} л.с.`, f.hp / 600)}${bar('Скорость', `${f.top} км/ч`, f.top / 340)}${bar('Сцепление', f.grip.toFixed(2), (f.grip - 0.7) / 0.6)}${bar('Лёгкость', `${car.mass} кг`, (2400 - car.mass) / 1600)}
        ${bar('Асфальт', '', (f.grip * BUILDS[buildOf(car)].tarmac - 0.8) / 0.45)}${bar('Грязь', '', (BUILDS[buildOf(car)].loose - 0.75) / 0.5)}
        <div class="stat"><span>Привод</span><i class="none"></i><b>${f.drive}</b></div>`;
      const img = show.querySelector('img')!, note = show.querySelector<HTMLElement>('.shot small')!;
      photo(car.id, profile.paint[car.id]).then(url => { img.src = url; note.remove(); })
        .catch(() => { note.textContent = 'Фото не получилось'; });

      const before = CHAPTERS[CHAPTERS.findIndex(ch => ch.cls === car.class) - 1];
      const go = document.createElement('button');
      go.className = 'buy';
      go.textContent = mine ? 'Вы за рулём' : have ? 'Сесть за руль'
        : shut(car) ? `Откроется после этапа «${before.name}»` : profile.money < car.price ? `Не хватает ${money(car.price - profile.money)}` : `Купить за ${money(car.price)}`;
      go.disabled = mine || shut(car) || (!have && profile.money < car.price);
      go.onclick = () => { close(); actions.drive(car.id); };
      show.querySelector('h2')!.after(go);

      // parts and paint for the car being driven
      if (!mine) return;
      show.insertAdjacentHTML('beforeend', '<div id="workshop"><div id="parts"></div><div id="colours"></div></div>');
      UPGRADES.forEach((u, i) => {
        const b = document.createElement('button'), level = parts[i], price = upgradePrice(car, level);
        b.innerHTML = `${u.name} ${'●'.repeat(level)}${'○'.repeat(3 - level)}<br><small>${level >= 3 ? 'максимум' : `${u.about} · ${money(price)}`}</small>`;
        b.disabled = level >= 3 || (profile.money < price && !profile.cheat);
        b.onclick = () => { actions.upgrade(i); showGarage(profile); };
        $('parts').append(b);
      });
      for (const colour of COLOURS) {
        const b = document.createElement('button');
        b.style.background = `#${colour.toString(16).padStart(6, '0')}`;
        b.title = 'Покрасить за 500 $';
        b.onclick = () => { close(); actions.paint(colour); };
        $('colours').append(b);
      }
    };

    for (const car of listed) {
      const b = document.createElement('button');
      b.className = `lot${shut(car) ? ' shut' : ''}${owns(profile, car) ? ' own' : ''}`;
      b.innerHTML = `${badge(car.class)}<b>${car.name}</b><em>${state(car)}</em>`;
      b.onclick = () => look(car);
      rows.set(car.id, b);
      $('lot').append(b);
    }
    $('lot').scrollTop = at;
    look(listed.find(c => c.id === picked) ?? listed.find(c => c.id === profile.car) ?? listed[0]);
  }

  /** Any other full-screen window: the caller draws it. */
  function custom(heading: string, fill: (body: HTMLElement) => void) {
    open = 'other';
    screen.hidden = false;
    title.textContent = heading;
    body.innerHTML = '';
    fill(body);
  }
  return { showMap, showGarage, custom, close, setMarks: (found: Marks) => { marks = found; }, get open() { return open; } };
}
