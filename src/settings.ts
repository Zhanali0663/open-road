// The settings window: every knob of the game in tabs, camera first. Changes show at once behind the window;
// only the few that rebuild the world wait for the «Применить» button.
import { TUNE } from './vehicle.ts';
import { SLIDERS, values, setSlider, loadSliders, DRIVES, drive, setDrive, summary } from './tuning.ts';
import { BOTS, botLevel, setBotLevel } from './ai.ts';
import { ghostOn, setGhost } from './ghost.ts';
import { resetMeter, meterShown, showMeter } from './meter.ts';
import { ASSISTS, assisted, setAssist, HARDER, type Assist } from './assists.ts';
import { MIX, type Channel } from './audio.ts';
import { GFX, saveGfx, level, type Gfx } from './quality.ts';
import type { createCamera } from './camera.ts';

const $ = (id: string) => document.getElementById(id)!;

/** What is only about the picture and the panel: applied live, kept in the browser. */
export const VIEW = { light: 1, fog: 1, hud: 1, map: 1, hints: 1 };
try {
  const kept = JSON.parse(localStorage.getItem('openroad.view') ?? '{}');
  for (const k in VIEW) if (Number.isFinite(kept[k])) VIEW[k as keyof typeof VIEW] = kept[k];
} catch { /* as made */ }

interface Knob { name: string; min: number; max: number; step: number; start: number; get(): number; set(v: number): void; text(v: number): string; less?: string; more?: string; }

export function createSettings(options: {
  audio: { volume(c: Channel, v: number): void }; camera: ReturnType<typeof createCamera>;
  light(v: number): void; fog(v: number): void; restart(): void;
}) {
  loadSliders();
  const box = $('settings'), pause = $('pause');
  const tabs = document.createElement('nav'), panes: Record<string, HTMLElement> = {}, buttons: Record<string, HTMLButtonElement> = {};
  tabs.id = 'set-tabs';
  box.querySelector('header')!.after(tabs);
  const open = (id: string) => {
    for (const k in panes) { panes[k].hidden = k !== id; buttons[k].classList.toggle('on', k === id); }
    // the picture behind must be seen while its knobs are turned
    pause.dataset.tab = id;
  };
  for (const [id, name] of [['cam', 'Камера'], ['steer', 'Руль и дрифт'], ['car', 'Машина'], ['sound', 'Звук'], ['gfx', 'Графика'], ['game', 'Игра']]) {
    const pane = panes[id] = document.createElement('div'), b = buttons[id] = document.createElement('button');
    pane.className = 'pane';
    b.textContent = name;
    b.onclick = () => { open(id); b.blur(); };
    tabs.append(b);
    box.append(pane);
  }
  const refresh: (() => void)[] = [];
  const title = (pane: HTMLElement, text: string) => pane.insertAdjacentHTML('beforeend', `<b class="title">${text}</b>`);
  function knob(pane: HTMLElement, k: Knob) {
    const row = document.createElement('div');
    row.className = 'knob';
    row.innerHTML = `<b>${k.name}</b><output></output><button title="Как было">↺</button><button>−</button><input type="range" min="${k.min}" max="${k.max}" step="${k.step}" aria-label="${k.name}"><button>+</button>${k.less ? `<i><span>${k.less}</span><span>${k.more}</span></i>` : ''}`;
    const input = row.querySelector('input')!, out = row.querySelector('output')!, [back, down, up] = row.querySelectorAll('button');
    const show = () => {
      const v = k.get();
      input.value = String(v);
      out.textContent = k.text(v);
      input.style.setProperty('--at', `${(v - k.min) / (k.max - k.min) * 100}%`);
      back.style.visibility = Math.abs(v - k.start) < k.step / 2 ? 'hidden' : 'visible';
    };
    const put = (v: number) => { k.set(Math.max(k.min, Math.min(k.max, Math.round(v / k.step) * k.step))); show(); };
    input.oninput = () => put(Number(input.value));
    input.onchange = () => input.blur();       // give the arrow keys back to the car
    back.onclick = () => { put(k.start); back.blur(); };
    down.onclick = () => { put(k.get() - k.step); down.blur(); };
    up.onclick = () => { put(k.get() + k.step); up.blur(); };
    refresh.push(show);
    show();
    pane.append(row);
  }
  /** A row of buttons of which one is chosen. */
  function choice(pane: HTMLElement, name: string, list: { id: string; name: string }[], now: () => string, choose: (id: string) => void, start?: string) {
    title(pane, name);
    const row = document.createElement('div');
    row.className = 'choice';
    const paint = () => row.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.id === now()));
    for (const o of list) {
      const b = document.createElement('button');
      b.textContent = o.name; b.dataset.id = o.id;
      if (o.id === start) b.dataset.start = '';
      b.onclick = () => { choose(o.id); paint(); refresh.forEach(f => f()); b.blur(); };
      row.append(b);
    }
    refresh.push(paint);
    paint();
    pane.append(row);
  }
  const percent = (v: number) => `${Math.round(v)}%`;
  const signed = (v: number) => (v > 0 ? `+${Math.round(v)}` : String(Math.round(v)));
  // --- the camera
  choice(panes.cam, 'Вид', [{ id: '0', name: 'Рядом' }, { id: '1', name: 'Подальше' }, { id: '2', name: 'С капота' }], () => String(options.camera.mode), id => options.camera.set(Number(id)), '0');
  const hood = document.createElement('p');
  hood.textContent = 'С капота камера закреплена: высота, расстояние и наклон действуют только в видах сзади.';
  panes.cam.append(hood);
  refresh.push(() => { hood.hidden = options.camera.mode !== 2; });
  const units: Record<string, () => string> = {
    camh: () => `${((options.camera.mode === 1 ? 4.1 : 2.75) * TUNE.camHeight).toFixed(1)} м`,
    camd: () => `${((options.camera.mode === 1 ? 9 : 5.9) * TUNE.camDist).toFixed(1)} м`,
    camf: () => `${Math.round(56 * TUNE.camFov)}°`,
  };
  for (const s of SLIDERS)
    knob(panes[s.tab], { name: s.name, less: s.less, more: s.more, min: -100, max: 100, step: 5, start: s.start * 100,
      get: () => values[s.id] * 100, set: v => setSlider(s.id, v / 100), text: v => units[s.id]?.() ?? signed(v) });
  // --- the car
  const figures = document.createElement('p');
  panes.car.prepend(figures);
  refresh.push(() => {
    const hp = Math.max(...TUNE.torque.map(([rpm, nm]) => rpm * nm)) / 9549 * 1.36 * TUNE.power;
    figures.textContent = `Крутилки действуют на любую вашу машину. Для примера: ${Math.round(TUNE.mass)} кг, ${Math.round(hp)} л.с. У соперников всё как на заводе.`;
  });
  choice(panes.car, 'Привод', DRIVES, () => drive, id => setDrive(id), 'own');
  // --- the sound
  panes.sound.append($('btn-sound'), $('btn-radio'));
  for (const [key, name] of [['all', 'Общая громкость'], ['engine', 'Двигатель'], ['tyres', 'Шины'], ['wind', 'Ветер'], ['effects', 'Удары и сигналы'], ['music', 'Радио']] as [Channel, string][]) {
    const start = { all: 0.7, engine: 0.8, tyres: 0.7, wind: 0.5, effects: 0.8, music: 0.6 }[key];
    knob(panes.sound, { name, min: 0, max: 100, step: 5, start: start * 100, get: () => MIX[key] * 100, set: v => options.audio.volume(key, v / 100), text: percent });
  }
  panes.sound.append($('tracks'));
  // --- the picture
  const keepView = () => { try { localStorage.setItem('openroad.view', JSON.stringify(VIEW)); } catch { /* this visit only */ } };
  const css = () => { const hud = $('hud').style; hud.setProperty('--hud', String(VIEW.hud)); hud.setProperty('--map', String(VIEW.map)); };
  css();
  options.light(VIEW.light);
  options.fog(VIEW.fog);
  panes.gfx.append($('btn-quality'), $('btn-full'), $('sharp'));
  knob(panes.gfx, { name: 'Яркость', min: 60, max: 150, step: 5, start: 100, get: () => VIEW.light * 100, set: v => { options.light(VIEW.light = v / 100); keepView(); }, text: percent });
  knob(panes.gfx, { name: 'Дымка вдали', min: 40, max: 160, step: 10, start: 100, less: 'гуще', more: 'дальше видно', get: () => VIEW.fog * 100, set: v => { options.fog(VIEW.fog = v / 100); keepView(); }, text: percent });
  title(panes.gfx, 'Меняются после «Применить»');
  const apply = document.createElement('button');
  apply.textContent = 'Применить (игра загрузится заново)';
  apply.className = 'wide';
  apply.hidden = true;
  apply.onclick = () => options.restart();
  for (const [key, name] of [['trees', 'Деревья'], ['grass', level === 'low' ? 'Трава (на средней графике и выше)' : 'Трава'], ['traffic', 'Машины на дорогах'], ['far', 'Дальность прорисовки'], ['shadow', 'Дальность теней']] as [keyof Gfx, string][])
    knob(panes.gfx, { name, min: key === 'far' || key === 'shadow' ? 50 : 0, max: 150, step: 10, start: 100, get: () => GFX[key] * 100, set: v => { GFX[key] = v / 100; saveGfx(); apply.hidden = false; }, text: percent });
  panes.gfx.append(apply);
  // --- the game
  choice(panes.game, 'Сложность ботов: гонки и вышибала (со следующей гонки)', BOTS.map((b, i) => ({ id: String(i), name: HARDER[i] ? `${b.name}: приз +${HARDER[i] * 100}%` : b.name })), () => String(botLevel()), id => setBotLevel(Number(id)));
  choice(panes.game, 'Призрак лучшего заезда (со следующей гонки)', [{ id: '1', name: 'показывать' }, { id: '0', name: 'выключен' }], () => (ghostOn() ? '1' : '0'), id => setGhost(id === '1'), '1');
  for (const id of Object.keys(ASSISTS) as Assist[])
    choice(panes.game, `${ASSISTS[id].name}: без неё приз за гонку +${ASSISTS[id].bonus * 100}%`,
      [{ id: '1', name: 'включена' }, { id: '0', name: 'выключена' }], () => (assisted(id) ? '1' : '0'), v => setAssist(id, v === '1'), '1');
  title(panes.game, 'Экран');
  knob(panes.game, { name: 'Размер спидометра и надписей', min: 70, max: 150, step: 5, start: 100, get: () => VIEW.hud * 100, set: v => { VIEW.hud = v / 100; css(); keepView(); }, text: percent });
  knob(panes.game, { name: 'Размер мини-карты', min: 70, max: 170, step: 5, start: 100, get: () => VIEW.map * 100, set: v => { VIEW.map = v / 100; css(); keepView(); }, text: percent });
  const zero = document.createElement('button');
  zero.textContent = 'Обнулить счётчик производительности';
  zero.onclick = () => { resetMeter(); zero.blur(); };
  const counter = document.createElement('button');
  const paint = () => { counter.textContent = `Счётчик производительности: ${meterShown() ? 'вкл' : 'выкл'}`; zero.hidden = !meterShown(); };
  counter.onclick = () => { showMeter(!meterShown()); paint(); counter.blur(); };
  paint();
  panes.game.append(counter, zero);
  panes.game.append($('btn-weather'), $('btn-wipe'), ...box.querySelectorAll('.keys'));
  // --- under all tabs
  const foot = document.createElement('div');
  foot.className = 'foot';
  const all = document.createElement('button'), copy = document.createElement('button');
  all.textContent = 'Вернуть всё на этой вкладке';
  all.onclick = () => { panes[pause.dataset.tab!].querySelectorAll<HTMLButtonElement>('[data-start]:not(.on)').forEach(b => b.click()); panes[pause.dataset.tab!].querySelectorAll<HTMLButtonElement>('.knob button[title]').forEach(b => { if (b.style.visibility !== 'hidden') b.click(); }); all.blur(); };
  copy.textContent = 'Скопировать настройки';
  copy.onclick = () => { navigator.clipboard?.writeText(summary()).then(() => { copy.textContent = 'Скопировано'; setTimeout(() => { copy.textContent = 'Скопировать настройки'; }, 1500); }, () => {}); copy.blur(); };
  foot.append(all, copy);
  box.append(foot);
  refresh.forEach(f => f());
  open('cam');
  return { open, panes, refresh: () => refresh.forEach(f => f()) };
}
