// The festival window: daily tasks, the wheel of prizes, achievements and the driver's record.
import { saveProfile, type Profile } from './profile.ts';
import { ACHIEVEMENTS, WHEEL, daily, spin, xpFor, money } from './progress.ts';
import { calm, count, pop } from './motion.ts';
import type { Marks } from './activities.ts';

// empty at first: filled when the window is there, so that it is seen growing
const bar = '<span class="meter"><span style="transform:scaleX(0)"></span></span>';
const num = (n: number) => Math.round(n).toLocaleString('ru-RU');

const SIZE = 260;
const SECTORS = [...WHEEL.map(w => money(w.money)), 'Машина'];
const STEP = 360 / SECTORS.length;
const COLOURS = ['#2f62e0', '#d12f6c', '#12804c', '#c2600c', '#7238dc', '#0b7f90', '#ffc928'];

/** Sector 0 has its middle at the top, the others follow clockwise. */
function drawWheel(canvas: HTMLCanvasElement) {
  // never below two pixels a point: the lettering is turned, and turning blurs it
  const k = Math.min(3, Math.max(2, devicePixelRatio)), r = SIZE / 2, turn = STEP * Math.PI / 180;
  canvas.width = canvas.height = SIZE * k;
  const c = canvas.getContext('2d')!;
  c.scale(k, k);
  c.translate(r, r);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  SECTORS.forEach((label, i) => {
    const car = i === SECTORS.length - 1;
    c.save();
    c.rotate(i * turn);
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, r - 5, -Math.PI / 2 - turn / 2, -Math.PI / 2 + turn / 2);
    c.closePath();
    c.fillStyle = COLOURS[i % COLOURS.length];
    c.fill();
    c.strokeStyle = '#ffffff66';
    c.lineWidth = 1.5;
    c.stroke();
    c.fillStyle = car ? '#1b1405' : '#fff';
    c.font = 'italic 800 17px system-ui';
    c.fillText(label, 0, -r + 33, 80);
    if (car) { c.font = '22px system-ui'; c.fillText('★', 0, -r + 58); }
    c.restore();
  });
  c.lineWidth = 6;
  c.strokeStyle = '#f2f4f8';
  c.beginPath(); c.arc(0, 0, r - 4, 0, 7); c.stroke();
  // pegs on the rim between the sectors
  c.fillStyle = '#ff2d6f';
  for (let i = 0; i < SECTORS.length; i++) {
    const a = (i + 0.5) * turn;
    c.beginPath(); c.arc(Math.sin(a) * (r - 4), -Math.cos(a) * (r - 4), 2.6, 0, 7); c.fill();
  }
  c.fillStyle = '#f2f4f8'; c.beginPath(); c.arc(0, 0, 24, 0, 7); c.fill();
  c.fillStyle = '#ff2d6f'; c.beginPath(); c.arc(0, 0, 17, 0, 7); c.fill();
}

/** `say` tells of a prize when the window was closed before the wheel stopped. */
export function fillHub(body: HTMLElement, p: Profile, marks: Marks | null, say: (text: string) => void = () => {}) {
  const s = p.stats, tasks = daily(p);
  saveProfile(p);
  body.innerHTML = `<div id="hub">
    <section><h3 id="hub-level"></h3>${bar}<small id="hub-xp"></small></section>
    <section><h3>Колесо призов</h3><div id="wheel"><canvas></canvas></div>
      <div id="wheel-side"><b id="purse">${money(p.money)}</b><button id="spin"></button><p id="prize"></p></div></section>
    <section><h3>Задания дня</h3>${tasks.map(t => `<div class="goal${t.claimed ? ' done' : ''}"><b>${t.about}</b><small>${money(t.reward)}</small>${bar}</div>`).join('')}</section>
    <section><h3>Коллекции</h3>
      <div class="goal"><b>Звёзды на дорогах</b><small>${p.stars.length}${marks ? ` из ${marks.stars.length}` : ''}</small></div>
      <div class="goal"><b>Находки в сараях</b><small>${p.barns.length}${marks ? ` из ${marks.barns.length}` : ''}</small></div>
      ${(marks?.zones ?? []).map(z => { const r = p.zones[z.id]; return `<div class="goal"><b>${z.name}</b><small>${z.kind === 'drift' ? 'дрифт' : 'скорость'} · ${'★'.repeat(r?.stars ?? 0)}${'☆'.repeat(3 - (r?.stars ?? 0))}${r ? ` · ${r.best}` : ''}</small></div>`; }).join('')}</section>
    <section><h3>Достижения ${p.done.length} из ${ACHIEVEMENTS.length}</h3>${ACHIEVEMENTS.map(a => `<div class="goal${p.done.includes(a.id) ? ' done' : ''}"><b>${a.name}</b><small>${a.about} · ${money(a.reward)}</small>${bar}</div>`).join('')}</section>
    <section><h3>Статистика</h3><small>Пройдено ${(s.distance / 1000).toFixed(1)} км · макс. ${s.topSpeed} км/ч · гонок ${s.races} · побед ${s.wins} · золота ${s.golds}<br>
      дрифт ${num(s.drift)} · лучшая цепочка ${num(s.chain)} · прыжок ${s.jump} м · обгонов на волоске ${s.nearMiss} · сбито ${s.smashed}</small></section>
  </div>`;
  const find = <T extends HTMLElement>(css: string) => body.querySelector<T>(css)!;
  const button = find<HTMLButtonElement>('#spin'), out = find('#prize'), purse = find('#purse');
  const level = find('#hub-level'), xp = find('#hub-xp'), wheel = find<HTMLCanvasElement>('#wheel canvas');
  const meters = body.querySelectorAll<HTMLElement>('.meter > span');
  drawWheel(wheel);

  let sum = p.money;
  /** Writes everything a prize can change. */
  const refresh = () => {
    const into = p.xp - xpFor(p.level), step = xpFor(p.level + 1) - xpFor(p.level);
    level.textContent = `Уровень ${p.level}`;
    xp.textContent = `${num(into)} из ${num(step)} опыта`;
    button.disabled = !p.spins;
    button.textContent = `Крутить колесо призов (${p.spins})`;
    if (sum !== p.money) { count(purse, sum, p.money); pop(purse, 1.15); sum = p.money; }
    // in the order they stand in the window
    [into / step, ...tasks.map(t => t.now / t.goal), ...ACHIEVEMENTS.map(a => a.stat(p) / a.goal)]
      .forEach((share, i) => { meters[i].style.transform = `scaleX(${Math.min(1, Math.max(0, share || 0))})`; });
  };
  void body.offsetWidth;                         // the empty meters are seen first
  refresh();

  let angle = 0;
  button.onclick = () => {
    // paid and saved here and now: whatever happens to the window, the prize is not lost
    const prize = spin(p);
    if (!prize) return;
    button.disabled = true;
    out.textContent = '';
    // a random place in the sector, well away from its edges
    const stop = -(prize.slot + (Math.random() - 0.5) * 0.7) * STEP;
    const from = angle;
    angle += 360 * 5 + (((stop - angle) % 360) + 360) % 360;
    wheel.style.transform = `rotate(${angle}deg)`;
    wheel.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${angle}deg)` }],
      { duration: calm() ? 1 : 4200, easing: 'cubic-bezier(.2,.75,.25,1)' }).onfinish = () => {
      if (!wheel.isConnected || !wheel.offsetParent) say(`Приз с колеса: ${prize.label}`);
      out.textContent = `Ваш приз: ${prize.label}`;
      pop(out, 0.5, '', 0);
      refresh();
    };
  };
}
