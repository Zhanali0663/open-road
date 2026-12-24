// The game around the driving: money, garage, approaching and running races.
import * as THREE from 'three';
import { TUNE, type Vehicle, type Controls } from './vehicle.ts';
import { carById, tunedFor } from './cars.ts';
import { loadProfile, saveProfile, takeCar, toggleCheat, ENDLESS } from './profile.ts';
import { reward, passRace, isRaceOpen, nextRace, openAhead, starsFor, starsOf, starsNeeded, careerOrder, levelsOf, upgraded, upgradePrice, UPGRADES } from './progress.ts';
import { unaided, HARDER } from './assists.ts';
import { botLevel } from './ai.ts';
import { modeOf, badgeCanvas, raceColor, type Mode } from './icons.ts';
import type { Pin } from './minimap.ts';
import { fillHub } from './hub.ts';
import { driveChoice } from './tuning.ts';
import type { Marks } from './activities.ts';
import { createRaces, allowed, startRun, stepRun, prize, type Race, type Run, type Point } from './races.ts';
import { createRouter, closest, lengthOf, resample } from './route.ts';
import { createRaceView } from './raceView.ts';
import { setGoldTimes } from './ai.ts';
import { createGhost } from './ghost.ts';
import { applyModes, specialOf, medal, medalTimes, timeLeft, knockEvery, firstKnock, ABOUT } from './modes.ts';
import { createMenus, money, type MapWorld } from './menus.ts';
import type { CarModel } from './carModel.ts';
import type { createRivals } from './rivals.ts';
import { BOT, type createNet } from './net.ts';
import type { Royale } from './royaleMode.ts';
import { drawBadge } from './icons.ts';
import type { Terrain } from './terrain.ts';

const $ = (id: string) => document.getElementById(id)!;
// encoding a picture is slow work: once a badge, not once a frame while the car stands at a start
const badges = new Map<string, string>();
const badgeUrl = (mode: Mode, fill: string) => {
  const key = `${mode} ${fill}`;
  if (!badges.has(key)) badges.set(key, badgeCanvas(mode, fill, 96).toDataURL());
  return badges.get(key)!;
};
const show = (id: string, html: string) => {
  const el = $(id);
  el.hidden = !html;
  if (el.dataset.html !== html) el.innerHTML = el.dataset.html = html;
};

export function createGame(scene: THREE.Scene, terrain: Terrain, car: Vehicle, model: CarModel, roads: MapWorld['roads'],
  move: (x: number, z: number, yaw: number) => void, wear: (id: string) => Promise<void>,
  rivals: ReturnType<typeof createRivals>, net: ReturnType<typeof createNet> | null, royale: Royale) {
  const profile = loadProfile();
  const races = createRaces(terrain);
  applyModes(races);
  setGoldTimes(races, terrain);
  const modeFor = (r: Race) => specialOf(r);
  let knockAt = 0, knockStep = 0;       // knockout: race time of the next one out, and the gap between
  // knockout in a room: its maker keeps the clock and the list of the gone, whatever becomes of their own race
  let knock: { race: string; time: number; at: number; step: number; out: number[] } | null = null;
  let racers = 0, outSeen = 0;
  /** where the battle royale begins in the world */
  const arenaDoor = { x: -2.8, z: -22 };
  let atDoor = false, stopped = 0;           // how long the car has been standing, s
  function hostKnock(dt: number) {
    if (!knock || !net?.host) return;
    knock.time += dt;
    const k = knock, t = Math.max(0, k.time - 3);
    const alive = [...(run?.race.id === k.race ? [{ nonce: net.nonce, next: run.next, away: Math.hypot(car.body.translation().x - run.race.gates[run.next].x, car.body.translation().z - run.race.gates[run.next].z), finished: 0 }] : []),
      ...net.peers().filter(p => p.race === k.race)].filter(p => !k.out.includes(p.nonce));
    if (t >= k.at && alive.length > 1) {
      // the one furthest behind, never somebody already home
      const worth = (p: typeof alive[number]) => (p.finished > 0 ? 1e9 : p.next * 100000 - p.away);
      k.out.push(alive.sort((a, b) => worth(a) - worth(b))[0].nonce);
      k.at = t + k.step;
      // a bot that is out leaves the road
      const gone = k.out[k.out.length - 1];
      if (gone >= BOT) rivals.eliminate(gone);
    }
    net.report({ x: { o: k.out, e: Math.max(0, Math.round((k.at - t) * 10) / 10), of: racers } });
  }
  /** What the maker says about the knockout going on. */
  const knockNews = () => (!net ? null : net.host ? (knock ? { o: knock.out, e: Math.max(0, knock.at - Math.max(0, knock.time - 3)) } : null)
    : net.peers().find(p => p.knock)?.knock ?? null);
  /** To the arena: any race is dropped first. */
  function fight() {
    if (holding || royale.active && !royale.again) return;
    menus.close();
    royale.quit();
    if (!net || net.host) { drop(); guide = null; hush(); }
    royale.start();
  }
  // a race not yet reached in the career does not exist; in a room with friends they are all there
  const exists = (r: Race) => !!net || isRaceOpen(profile, r, races);
  const colourOf = new Map(careerOrder(races).map((r, i) => [r.id, raceColor(i)]));
  let reached = 0;                    // how far along the course the player has really got, in route points
  const view = createRaceView(scene, terrain, races, r => (!exists(r) || royale.active ? 'hidden' : profile.passed[r.id] ? 'passed' : 'open'), r => colourOf.get(r.id)!);
  // the way to a chosen race, ready to be painted on the road
  let toPaint: Point[] | null = null, painted: Point[] | null = null, braking = false;
  let clean = true;
  // the way shown on the little map
  const router = createRouter(terrain);
  let route: Point[] | null = null, routeTo = '', routeIn = 0, along = 0;
  let marks: Marks | null = null, checkIn = 1, saveIn = 5;
  addEventListener('pagehide', () => saveProfile(profile));
  let run: Run | null = null;
  let strayFor = 0;                   // s off the course, the wrong way or past a missed gate
  const ghost = createGhost(scene, model);
  let again: Race | null = null;      // lost just now: offered once more
  let lostAt = { x: 0, z: 0 };        // where that was: a race can be lost far from its finish
  const offer = (race: Race | null) => {
    again = race; $('retry').hidden = !race;
    if (race) { const { x, z } = car.body.translation(); lostAt = { x, z }; }
  };
  let near: Race | null = null;
  let guide: Race | null = null;
  let flash = '', flashFor = 0, tuneIn = 0;
  let holding = false;
  let lining = 0, leaving = 0;          // a field is being loaded; s until a finished field is removed
  /** In a room: the race whose bots are being lined up or stand ready, and how long nobody has been racing them. */
  let prepared = '', preparing = false, quiet = 0;
  const friendsRacing = () => !!net?.peers().some(p => !p.bot && p.race && !p.finished);
  /** Ends whatever race is on, with its other drivers (`keep`: the bots just lined up for a room stay). */
  const drop = (keep = false) => {
    offer(null); royale.quit(); run = null; lining++; leaving = 0; knock = null;
    if (!keep) { rivals.clear(); prepared = ''; net?.setBots('race', []); }
    net?.report({ r: '', f: 0, x: undefined });
  };

  // several messages can arrive at once: they stack, each for a few seconds
  let lines: { text: string; until: number }[] = [], toastTimer = 0;
  const flush = () => {
    const now = performance.now();
    lines = lines.filter(l => l.until > now).slice(-2);
    show('toast', lines.map(l => l.text).join('<br>'));
    clearTimeout(toastTimer);
    if (lines.length) toastTimer = window.setTimeout(flush, Math.max(100, lines[0].until - now));
  };
  // while a race is on the screen stays clear: no messages at all
  const toast = (text: string) => { if (run || royale.active) return; lines.push({ text, until: performance.now() + 3500 }); flush(); };
  const hush = () => { lines = []; flush(); };

  /** The way to draw on the map: the course in a race, otherwise the roads to the race chosen on the map, if any. */
  function findRoute(x: number, z: number) {
    if (run) {
      const { path, gates, id } = run.race, gate = gates[run.next];
      if (routeTo !== `run ${id}`) { routeTo = `run ${id}`; along = 0; }
      // only forwards from where the car was, so a lap does not jump to another one
      const [i, off] = closest(path, x, z, along - 5, along + 60);
      const upTo = Math.round(gate.at / 4);
      if (off < 40) { along = i; route = path.slice(i, Math.max(upTo, i + 100) + 1); return; }
      route = [...router.path(x, z, gate.x, gate.z), ...path.slice(upTo + 1, upTo + 40)];
      return;
    }
    const to = guide;
    if (!to || near === to) { route = null; routeTo = ''; return; }
    const g = to.gates[0];
    if (route && routeTo === to.id) {
      // still on the way found before: only shorten it
      const [i, off] = closest(route, x, z);
      if (off < 30) { route = route.slice(Math.min(i, route.length - 2)); return; }
    }
    routeTo = to.id;
    route = router.path(x, z, g.x, g.z);
  }
  const earn = (sum: number) => { profile.money += sum; saveProfile(profile); };

  // in the battle royale the player sits in a borrowed car, without the parts of their own
  let borrowed: string | null = null;
  const dress = () => {
    const id = borrowed ?? profile.car, parts = borrowed ? [0, 0, 0, 0] : levelsOf(profile, id);
    car.tune = tunedFor(upgraded(carById(id), parts), model.radius, TUNE);
    car.tune.brakeTorque *= 1 + 0.12 * parts[3];
    if (driveChoice !== null) car.tune.rearDrive = driveChoice;
  };
  function fit() {
    dress();
    car.fit(model.wheels.map(w => w.position), car.tune.wheelRadius, model.halfWidth ?? 1.02, model.halfLength ?? 2.22);
  }
  fit();

  royale.wearer = id => {
    if (borrowed === id) return;
    borrowed = id;
    wear(id ?? profile.car).then(() => {
      if (borrowed !== id) return;
      fit();
      const p = car.body.translation(), r = car.body.rotation();
      // on its roof or its side: put on its wheels; otherwise the new car goes on exactly as the old one did
      if (1 - 2 * (r.x * r.x + r.z * r.z) < 0.6) return move(p.x, p.z, Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x)));
      car.body.setTranslation({ x: p.x, y: p.y + 0.1, z: p.z }, true);
      car.roll(car.speed);
    }, () => {});
  };
  const toStart = (race: Race) => { const g = race.gates[0]; move(g.x, g.z, g.yaw); };
  /** Loads the current car again (another model or paint) where it stands. */
  const change = (then?: () => void) => wear(profile.car).then(() => {
    fit();
    const p = car.body.translation(), r = car.body.rotation();
    move(p.x, p.z, Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x)));
    then?.();
  }, () => toast('Не удалось загрузить модель'));
  const menus = createMenus({ size: terrain.size, roads }, races, {
    travel: race => { drop(); guide = null; toStart(race); },
    guide: race => { guide = race; route = null; routeTo = ''; routeIn = 0; toast(race ? `Маршрут до гонки «${race.name}» — на мини-карте` : 'Маршрут убран'); },
    guided: () => guide,
    teleport: (x, z) => { drop(); guide = null; move(x, z, 0); },
    royale: () => fight(),
    drive: id => {
      const had = profile.money;
      if (!takeCar(profile, id)) return toast('Не хватает денег');
      if (profile.cheat) profile.money = ENDLESS;
      const paid = had - profile.money;
      drop();
      change(() => toast(`${paid > 0 ? `Куплена за ${money(paid)}: ` : ''}${carById(id).name}, класс ${carById(id).class}`));
    },
    upgrade: part => {
      const spec = carById(profile.car), parts = [...levelsOf(profile, spec.id)];
      const price = upgradePrice(spec, parts[part]);
      if (parts[part] >= 3 || profile.money < price) return;
      if (!profile.cheat) profile.money -= price;
      parts[part]++;
      profile.upgrades[spec.id] = parts;
      profile.stats.upgrades++;
      saveProfile(profile);
      dress();
      toast(`${UPGRADES[part].name}: уровень ${parts[part]}`);
    },
    paint: colour => {
      if (profile.money < 500 && !profile.cheat) return toast('Покраска стоит 500 $');
      if (!profile.cheat) profile.money -= 500;
      profile.paint[profile.car] = colour;
      saveProfile(profile);
      change();
    },
  }, exists);

  async function start() {
    if (atDoor) return fight();
    if (!near || run || holding || royale.active) return;
    const cls = carById(profile.car).class;
    if (cls !== near.class || !allowed(near, carById(profile.car))) {
      menus.showGarage(profile, near.class);
      return toast(cls !== near.class ? `Эта гонка для класса ${near.class}, у вас ${cls}. Выберите машину.` : `Для этой гонки нужен ${near.need!.name}. Выберите машину.`);
    }
    if (net) return startShared(near);
    if (!exists(near)) return;
    await begin(near);
  }
  async function begin(race: Race) {
    guide = null;
    drop();
    toStart(race);
    const mine = lining;
    holding = true;
    hush();
    // a race still starts if the other cars cannot be loaded
    const special = modeFor(race);
    // against the clock there is nobody else on the road
    if (special !== 'countdown' && special !== 'attack')
      await rivals.line(race, profile.car, levelsOf(profile, profile.car)).catch(() => toast('Соперников загрузить не удалось'));
    holding = false;
    if (mine !== lining) return;
    run = startRun(race);
    reached = 0;
    clean = true; routeIn = 0;
    knockStep = knockEvery(race, rivals.count); knockAt = firstKnock(race, rivals.count);
    flash = '3'; flashFor = 1;
  }
  const retry = () => {
    const race = again;
    if (!race || run || holding || royale.active) return;
    if (!allowed(race, carById(profile.car))) { offer(null); return toast(`Эта гонка для класса ${race.class}${race.need ? `, ${race.need.name}` : ''}`); }
    menus.close();
    begin(race);
  };
  $('retry').onclick = () => { ($('retry') as HTMLButtonElement).blur(); retry(); };
  /** In a room only its maker starts a race, and only when everybody has driven into the ring. */
  async function startShared(race: Race) {
    if (!net!.host) return toast('Гонку запускает создатель комнаты');
    const { here, all } = net!.gathered(race.id);
    if (here < all) return toast(`Ждём игроков: в круге ${here} из ${all}`);
    if (preparing) return;
    // bots join every race of a room; they are lined up first, so that all set off together
    drop();
    preparing = true;
    quiet = 0;                                   // or the count left from the last race takes the new bots away
    prepared = race.id;
    const mine = lining, count = Math.max(2, rivals.size(race) + 1 - all);
    toast('Боты выезжают на старт…');
    await rivals.line(race, profile.car, levelsOf(profile, profile.car), { count, first: 1 + 2 * Math.ceil(all / 2), held: true })
      .catch(() => toast('Ботов загрузить не удалось'));
    const started = mine === lining && await net!.start(race.id);
    preparing = false;
    if (mine !== lining && !started) return;
    if (!started) { drop(); toast('Не все в круге на машине нужного класса'); }
  }
  net?.onStart((id, slot) => {
    const race = races.find(r => r.id === id);
    if (!race) return;
    menus.close();
    const ours = net.host && prepared === id;
    drop(ours);
    if (ours) rivals.go();
    quiet = 0;
    guide = null;
    // two abreast, just past the start line
    const k = Math.min(race.path.length - 2, 1 + (slot >> 1) * 2), side = slot % 2 ? -3.1 : 3.1;
    const [x, z] = race.path[k], [nx, nz] = race.path[k + 1], yaw = Math.atan2(nx - x, nz - z);
    move(x + Math.cos(yaw) * side, z - Math.sin(yaw) * side, yaw);
    hush();
    run = startRun(race);
    racers = net.gathered(id).all + (ours ? rivals.count : 0);
    outSeen = 0;
    if (net.host && specialOf(race) === 'knockout') {
      const others = racers - 1;
      knock = { race: id, time: 0, at: firstKnock(race, others), step: knockEvery(race, others), out: [] };
      net.report({ x: { o: [], e: knock.at, of: racers } });
    }
    reached = 0;
    routeIn = 0;
    net.report({ r: race.id, n: run.next, d: 0, f: 0, g: '' });
    flash = '3'; flashFor = 1;
  });
  function leave() {
    if (royale.active) royale.quit();
    // friends still on the road keep their bots when the maker gives up
    else if (run || holding) { drop(!!net?.host && friendsRacing()); toast('Гонка отменена'); }
    guide = null;
  }
  const toggle = (which: 'map' | 'garage') => {
    if (royale.active) { if (which === 'map') royale.toggleMap(); return; }
    if (menus.open === which) return menus.close();
    const p = car.body.translation();
    if (which === 'map') menus.showMap(profile, p.x, p.z); else menus.showGarage(profile, null);
  };

  $('btn-map').onclick = () => toggle('map');
  $('btn-garage').onclick = () => toggle('garage');
  $('btn-royale').onclick = () => fight();
  $('prompt').onclick = start;
  $('btn-fest').onclick = () => menus.custom('Фестиваль', body => fillHub(body, profile, marks, toast));

  // the sign of the battle royale over the road
  const sign = document.createElement('canvas');
  sign.width = sign.height = 128;
  drawBadge(sign.getContext('2d')!, 'royale', 64, 64, 120, '#8a2be2');
  const door = new THREE.Group();
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sign), transparent: true, depthWrite: false, fog: false }));
  badge.scale.set(2.6, 2.6, 1);
  const floor = new THREE.Mesh(new THREE.RingGeometry(3.4, 4, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x8a2be2, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
  floor.position.y = 0.12;
  door.add(badge, floor);
  door.position.set(arenaDoor.x, terrain.roadHeight(arenaDoor.x, arenaDoor.z), arenaDoor.z);
  scene.add(door);

  return {
    profile, races, earn, toast, leave,
    setMarks(found: Marks) { marks = found; menus.setMarks(found); },
    /** The developer code: typed once it gives everything, typed again it takes it all back. */
    cheat() {
      drop();
      const on = toggleCheat(profile);
      menus.close();
      change(() => toast(on ? 'Режим разработчика: бесконечные деньги, все машины и этапы, телепорт по клику на карте (M)'
        : 'Режим разработчика выключен: всё вернулось как было'));
    },
    /** Closes the map or the garage; false when neither was open. */
    closeWindow() { if (royale.closeMap()) return true; const was = !!menus.open; menus.close(); return was; },
    key(code: string) {
      // behind an open window nothing may start
      if (menus.open && !/^Key[MGF]$/.test(code)) return;
      if (code === 'Enter' || code === 'NumpadEnter') { if (royale.again) fight(); else if (again && !near && !atDoor) retry(); else start(); }
      else if (code === 'KeyE') royale.callOut();
      else if (code === 'KeyM') toggle('map');
      else if (code === 'KeyG') toggle('garage');
      else if (code === 'KeyF') { if (menus.open === 'other') menus.close(); else if (royale.active) royale.answer(true); else $('btn-fest').click(); }
      else if (code === 'KeyX') royale.answer(false);
    },
    /** Road points to draw on the little map, or null. */
    get route() { return royale.active ? royale.route : route; },
    /** The car being driven now, borrowed or one's own. */
    get carId() { return borrowed ?? profile.car; },
    /** True while a window covers the game: the world stands still. */
    get paused() { return !!menus.open; },
    get racing() { return !!run || holding || leaving > 0 || royale.active; },
    /** One physics step of the other racers, and drawing them in between. */
    /** What has to go back with the car when time is wound back. */
    keep() {
      const undo = rivals.save(), of = run, was = run && { ...run }, got = reached, at = along, knock = knockAt, field = rivals.count;
      return () => {
        // a race begun or left since then stays as it is, and nobody knocked out comes back
        if (run !== of || rivals.count !== field) return;
        undo();
        if (run && was) Object.assign(run, was);
        reached = got; along = at; knockAt = knock; routeIn = 0; strayFor = 0;
      };
    },
    step(dt: number, player: { x: number; z: number }) { rivals.step(dt, player, net?.neighbours); if (car.impact > 5) clean = false; },
    draw(alpha: number) { rivals.draw(alpha); },
    /** Holds the car on the line while the countdown runs. */
    filter(c: Controls): Controls {
      return holding || royale.holding || (run && run.countdown > 0) ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : c;
    },
    /** Puts the car back on the course where it left it; the race goes on. False when not racing. */
    reset() {
      if (royale.active) { royale.reset(move); return true; }
      if (!run) return false;
      const { path, gates } = run.race;
      // never further back than the last checkpoint
      const k = Math.min(path.length - 2, Math.max(Math.round(gates[run.next - 1].at / 4), reached - 12));
      const [x, z] = path[k], [nx, nz] = path[k + 1];
      move(x, z, Math.atan2(nx - x, nz - z));
      along = k; routeIn = 0;
      return true;
    },
    update(x: number, z: number, dt: number) {
      // sliders act on whichever car is being driven; no need to rebuild the figures every frame
      if ((tuneIn -= dt) < 0) { dress(); tuneIn = 0.3; }
      flashFor -= dt;
      if (leaving > 0 && (leaving -= dt) <= 0) rivals.clear();
      const fighting = royale.active;
      royale.update(dt, move, !!run || holding);
      // a guest has just been called to the arena
      if (!fighting && royale.active) { menus.close(); guide = null; offer(null); hush(); }
      hostKnock(dt);
      if (net?.host) {
        net.setBots('race', rivals.bots());
        // after our own race the bots drive on for as long as a friend is still racing them
        if (!run && !preparing && rivals.count) {
          quiet = friendsRacing() ? 0 : quiet + dt;
          if (quiet > 8) { rivals.clear(); net.setBots('race', []); prepared = ''; }
        }
      }
      if (run) {
        // only forwards and only a little at a time: a shortcut does not count as progress
        const upTo = Math.round(run.race.gates[run.next].at / 4);
        const [i, off] = closest(run.race.path, x, z, reached - 3, Math.min(reached + 30, upTo + 2));
        if (off < 20 && i > reached) reached = i;
        let event = stepRun(run, x, z, dt);
        // as in Forza: off the course, the wrong way or past a gate, a warning and then back to the road
        const path = run.race.path, gate = Math.round(run.race.gates[run.next]?.at / 4);
        const [here, far] = event === 'finish' ? [reached, 0] : closest(path, x, z, reached - 60, gate + 40);
        const v = car.body.linvel(), p0 = path[here], p1 = path[Math.min(path.length - 1, here + 2)];
        const stray = run.countdown > 0 || event === 'finish' ? ''
          : far < 25 && here > gate + 8 ? 'ПРОПУЩЕН ЧЕКПОИНТ'
          : far > 45 ? 'ВЫ СОШЛИ С ТРАССЫ'
          : here < reached - 6 && v.x * (p1[0] - p0[0]) + v.z * (p1[1] - p0[1]) < 0 && Math.hypot(v.x, v.z) > 4 ? 'НЕ ТУДА' : '';
        strayFor = stray ? strayFor + dt : 0;
        if (stray) {
          if (strayFor > 4.5) { this.reset(); strayFor = 0; }
          else if (strayFor > 0.5) { flash = `<span style="font-size:34px;color:#ffd23f">${stray}<br>возврат через ${Math.ceil(4.5 - strayFor)}</span>`; flashFor = 0.15; }
        }
        const special = modeFor(run.race);
        // one's own best run drives along: not in a room, not where the last one drops out
        const gap = net || special === 'knockout' ? '' : ghost.update(run, event);
        if (gap) { flash = `<span style="font-size:44px;color:${gap[0] === '+' ? '#ff5252' : '#6dea7a'}">${gap}</span>`; flashFor = 1.8; }
        // why the race is lost before the finish, if it is
        let lost = '';
        const news = special === 'knockout' && run.countdown <= 0 && event !== 'finish' ? knockNews() : null;
        if (news && net) {
          if (news.of && run.time > 3) racers = news.of;
          // the first moments may still carry the list of the race before
          if (news.o.includes(net.nonce) && run.time > 3) lost = 'Вы выбыли: были последним';
          else if (run.time > 3 && news.o.length > outSeen) {
            outSeen = news.o.length;
            flash = 'СОПЕРНИК ВЫБЫЛ'; flashFor = 1.5;
            if (racers > 1 && outSeen >= racers - 1) event = 'finish';
          }
        }
        if (special === 'countdown' && event !== 'finish' && timeLeft(run) <= 0) lost = 'Время вышло!';
        if (!net && special === 'knockout' && event !== 'finish' && run.countdown <= 0 && rivals.count) {
          if (run.time >= knockAt) {
            if (rivals.place(run, x, z) > rivals.count) lost = 'Вы выбыли: были последним';
            else {
              rivals.eliminate();
              knockAt += knockStep;
              flash = 'СОПЕРНИК ВЫБЫЛ'; flashFor = 1.5;
              // alone on the road: won
              if (!rivals.count) event = 'finish';
            }
          }
        }
        if (lost) {
          const race = run.race;
          run = null; route = null; routeTo = ''; routeIn = 0;
          if (!net) { leaving = 8; offer(race); }
          net?.report({ r: '', f: 0 });
          toast(`${lost} Гонка «${race.name}» не пройдена`);
        }
        if (run && event === 'count') { flash = String(Math.ceil(run.countdown)); flashFor = 1; }
        if (event === 'go') { flash = 'СТАРТ!'; flashFor = 1; }
        if (run && event === 'finish') {
          const result = prize(run, profile.best[run.race.id]);
          // won by knocking everybody out before the line: not a time over the whole course
          if (run.next < run.race.gates.length) Object.assign(result, { record: false, gold: false, money: run.race.reward });
          if (result.record) profile.best[run.race.id] = run.time;
          // alone against the clock the place comes from the time; a checkpoint race finished is always passed
          const solo = !net && (special === 'attack' || special === 'countdown');
          // the last one standing has won, however far along
          const survived = !!net && special === 'knockout' && run.next < run.race.gates.length;
          const { place, of } = survived ? { place: 1, of: racers } : net ? net.place(run.race.id, run.next, 0, run.time)
            : solo ? { place: special === 'attack' ? medal(run.race, run.time) : Math.min(3, medal(run.race, run.time)), of: 4 }
            : { place: rivals.place(run, x, z, true), of: rivals.count + 1 };
          net?.report({ n: run.next, f: run.time });
          const sum = Math.round(result.money * ([1, 0.6, 0.4][place - 1] ?? 0.2) * (clean ? 1.25 : 1) * unaided()
            // only where there was somebody to beat
            * (1 + (solo ? 0 : HARDER[botLevel()] ?? 0)));
          const wereOpen = new Set(openAhead(profile, races).map(r => r.id));
          earn(sum);
          profile.stats.races++;
          if (place === 1) profile.stats.wins++;
          profile.xp += 300 + Math.max(0, 4 - place) * 200;
          const done = run, news = passRace(profile, done.race.id, done.race.class, place, races.filter(r => r.class === done.race.class).length);
          profile.stats.golds = races.filter(r => (profile.best[r.id] ?? Infinity) <= r.gold).length;
          saveProfile(profile);
          if (!net) leaving = 8;
          if (place > 1 && !net) offer(done.race);
          // the race is over first: messages are not shown while one is on
          run = null; route = null; routeTo = ''; routeIn = 0;
          const opened = !net ? openAhead(profile, races).filter(r => !wereOpen.has(r.id)) : [];
          const waits = nextRace(profile, races);
          toast(`Финиш! ${solo ? ['Золото', 'Серебро', 'Бронза', 'Без медали'][place - 1] : `Место ${place} из ${of}`} · ${done.time.toFixed(1)} с${result.gold ? ' · ЗОЛОТО' : ''}${result.record ? ' · рекорд' : ''}${gap ? ` · к призраку ${gap}` : ''} · +${money(sum)}${clean ? ' (чистая +25%)' : ''}`);
          if (place > 1 && !solo && !net && rivals.leader) toast(`Первым был ${rivals.leader.name}: ${rivals.leader.about}`);
          for (const item of news) toast(item);
          if (!net && place <= 3) toast(`${'★'.repeat(starsFor(place))}${'☆'.repeat(3 - starsFor(place))} · всего звёзд ${starsOf(profile)}`);
          if (opened.length) toast(opened.length > 1 ? `Открыто гонок: ${opened.length}` : `Новая гонка: «${opened[0].name}», класс ${opened[0].class}`);
          else if (!net && waits && !openAhead(profile, races).length)
            toast(`До следующей гонки не хватает ★ ${starsNeeded(careerOrder(races).indexOf(waits)) - starsOf(profile)}: переиграйте пройденную на место повыше`);
        }
      }
      if (!run) ghost.stop();
      // driven well away from where it began: the offer is gone
      if (again && Math.hypot(x - lostAt.x, z - lostAt.z) > 250) offer(null);
      atDoor = !run && !holding && !royale.active && Math.hypot(x - arenaDoor.x, z - arenaDoor.z) < 9;
      near = run || holding || royale.active ? null : races.find(r => Math.hypot(x - r.gates[0].x, z - r.gates[0].z) < 14 && exists(r)) ?? null;
      if (near && guide === near) guide = null;
      $('hud').classList.toggle('racing', !!run || holding || royale.active);
      door.visible = !run && !holding && !royale.active;
      door.children[0].position.y = 4.6 + Math.sin(performance.now() / 500) * 0.2;
      door.children[0].visible = !atDoor;
      if ((routeIn -= dt) <= 0) { routeIn = 0.5; findRoute(x, z); }

      const fits = !!near && allowed(near, carById(profile.car));
      net?.report({ g: near && fits ? near.id : '' });
      let call = '<kbd>Enter</kbd> начать гонку';
      if ((checkIn -= dt) < 0) {
        checkIn = 1;
        if (profile.cheat) profile.money = ENDLESS;
        else if (!run) for (const news of reward(profile)) toast(news);
        // writing to the disk stalls a weak phone, so distance and the like are kept less often
        if (--saveIn < 0) { saveIn = 5; saveProfile(profile); }
      }
      if (near && net) {
        const { here, all } = net.gathered(near.id);
        call = `В круге ${here} из ${all} · ` + (!net.host ? 'ждём, пока создатель комнаты начнёт' : here === all ? '<kbd>Enter</kbd> начать общую гонку' : 'ждём всех');
      }
      show('countdown', flashFor > 0 && run ? flash : '');
      // the plate of an event: its badge and name on its colour, the figures as chips, what to press
      const plate = (mode: Mode, fill: string, over: string, name: string) =>
        `<div class="ev" style="--c:${fill}"><img src="${badgeUrl(mode, fill)}" alt=""><span><small>${over}</small><b>${name}</b></span></div>`;
      const about = near && modeFor(near);
      // the plate is for somebody who has stopped here: driving past, it only got in the way
      stopped = Math.abs(car.speed) < 1.5 ? stopped + dt : 0;
      const halted = stopped > 0.4;
      show('prompt', near && halted ? plate(modeOf(near.kind), colourOf.get(near.id)!, `${near.kind} · класс ${near.class}${profile.passed[near.id] ? ' · пройдена' : ''}`, near.name)
        + `<div class="chips">${near.need ? `<span class="chip">только ${near.need.name}</span>` : ''}<span class="chip">${(near.length / 1000).toFixed(1)} км</span><span class="chip money">приз ${money(near.reward)}</span><span class="chip">золото ${near.gold} с</span></div>`
        + (about ? `<p>${ABOUT[about]}</p>` : '')
        + `<div class="go">${fits ? call : `нужна машина класса ${near.class}${near.need ? `, ${near.need.name}` : ''}: <kbd>Enter</kbd> выбрать`}</div>`
        : atDoor ? plate('royale', '#8a2be2', 'королевская битва', 'Вышибала')
          + '<p>Ищи машины, выигрывай дуэли, не выходи из круга.</p>'
          + `<div class="go">${!net || net.host ? '<kbd>Enter</kbd> начать' : 'ждём, пока создатель комнаты начнёт'}</div>` : '');
      if (run) {
        const special = modeFor(run.race);
        const g = run.race.gates[run.next];
        const away = Math.round(Math.hypot(x - g.x, z - g.z));
        net?.report({ n: run.next, d: away });
        const standing = net ? net.place(run.race.id, run.next, away, null)
          : { place: rivals.place(run, x, z), of: rivals.count + 1 };
        let head = `<b>${standing.place}<small>/${standing.of}</small></b><span>${run.time.toFixed(1)} с</span>`;
        const alarm = (text: string, hot: boolean) => `<span style="color:${hot ? '#ff5252' : '#fff'}">${text}</span>`;
        const news = special === 'knockout' ? knockNews() : null;
        if (news && racers - news.o.length > 1) head += alarm(`✖ выбывание через ${Math.ceil(news.e)} с${standing.place === standing.of ? ' — ВЫ ПОСЛЕДНИЙ' : ''}`, standing.place === standing.of);
        else if (!net && special === 'knockout' && rivals.count) {
          const left = Math.max(0, knockAt - run.time), last = standing.place === standing.of;
          head += alarm(`✖ выбывание через ${Math.ceil(left)} с${last ? ' — ВЫ ПОСЛЕДНИЙ' : ''}`, last);
        } else if (special === 'countdown') {
          const left = Math.max(0, timeLeft(run));
          head = `<b style="color:${left < 6 ? '#ff5252' : '#6dea7a'}">⏳ ${left.toFixed(1)}</b>`;
        } else if (special === 'attack') {
          const place = medal(run.race, run.time), times = medalTimes(run.race);
          head = `<b>${run.time.toFixed(1)}</b>` + alarm(place > 3 ? 'без медали' : `${['🥇', '🥈', '🥉'][place - 1]} до ${times[place - 1]} с`, place > 3);
        }
        // with friends and bots the place is shown against the clock as well
        if (net && (special === 'countdown' || special === 'attack')) head = `<b>${standing.place}<small>/${standing.of}</small></b>` + head;
        show('rally', head
          + `<span>⚑ ${run.next}/${run.race.gates.length - 1}</span><span>${away} м</span>`);
      } else if (guide && route && !royale.active) {
        show('rally', `<span>${guide.name}</span><span>${Math.round(lengthOf(route) / 10) * 10} м</span>`);
      } else show('rally', '');
      // the road to a race picked on the map is painted like a race course
      const chosenWay = royale.active ? royale.route : !run && guide ? route : null;
      if (chosenWay !== painted) { painted = chosenWay; toPaint = chosenWay && resample(chosenWay); }
      braking = view(run, x, z, dt, Math.abs(car.speed), car.tune.gripFront, toPaint);
      return guide;
    },
    /** True while the line on the road says to slow down. */
    get braking() { return braking; },
    /** Race starts and side events for the little map; none during a race. */
    get pins(): Pin[] {
      if (run || holding || royale.active) return [];
      return [
        { x: arenaDoor.x, z: arenaDoor.z, mode: 'royale' as const, passed: false, colour: '#8a2be2' },
        ...(marks?.zones ?? []).map(z => ({ x: z.points[0][0], z: z.points[0][1], mode: z.kind, passed: false, colour: '' })),
        ...races.filter(exists).map(r => ({ x: r.path[0][0], z: r.path[0][1], mode: modeOf(r.kind), passed: r.id in profile.passed, colour: colourOf.get(r.id)! })),
      ];
    },
  };
}
