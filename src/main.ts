import './compat.ts';
import { inApp, own, rooms } from './server.ts';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Terrain } from './terrain.ts';
import { createPhysics } from './physics.ts';
import { Vehicle, TUNE } from './vehicle.ts';
import { addSky, addGround, addRoad, addRoadside, addForest, addRocks, addGrass, addWater } from './scenery.ts';
import { loadCar, loadGarageCar, disposeCar, pose, carShadows, eye } from './carModel.ts';
import { createRivals } from './rivals.ts';
import { createTraffic, type Route } from './traffic.ts';
import { loadProfile } from './profile.ts';
import { applySliders } from './tuning.ts';
import { createSettings } from './settings.ts';
import { startMotion } from './motion.ts';
import { createTouchSettings } from './touch.ts';
import { createSkills } from './skills.ts';
import { createActivities } from './activities.ts';
import { createRewind } from './rewind.ts';
import { assisted } from './assists.ts';
import { createMeter } from './meter.ts';
import { warmWith } from './warm.ts';
import { collide } from './crash.ts';
import { carById } from './cars.ts';
import { createPause } from './pause.ts';
import { createNet } from './net.ts';
import { createRoyale } from './royaleMode.ts';
import { createParty } from './party.ts';
import { createTagBots } from './partyBots.ts';
import { createProps, drawProps, wakeNear, smash } from './props.ts';
import { createInput } from './input.ts';
import { createEffects } from './effects.ts';
import { createAudio } from './audio.ts';
import { createCamera } from './camera.ts';
import { createGame } from './game.ts';
import { createMiniMap } from './minimap.ts';
import { layout, lanePath, STREETS, LANES, RIVER } from './town.ts';
import { addTown, addCountry } from './townView.ts';
import { addDecor } from './decor.ts';
import { batchScenery, packMeshes } from './batch.ts';
import { matte } from './cheap.ts';
import { createEvents } from './events.ts';
import { createWeather, WEATHERS, WEATHER_NAMES, type Weather } from './weather.ts';
import { budget, createPipeline } from './render.ts';
import { quality as q, level, LEVELS, LEVEL_NAMES, LEVEL_HINTS } from './quality.ts';
import { MAPS, type MapDef, type MapId } from './maps.ts';

const $ = (id: string) => document.getElementById(id)!;
const status = (text: string) => { $('status').textContent = text; };
const DT = 1 / 180;
const params = new URLSearchParams(location.search);
startMotion();
const go = (map: string | null, graphics: string, room = params.get('room'), at = params.get('at')) => {
  localStorage.setItem('quality', graphics);
  location.search = map ? `?map=${map}&quality=${graphics}${room ? `&room=${room}${at ? `&at=${at}` : ''}` : ''}` : '';
};

/** What to tell friends. Empty if there is no room server. */
async function invitation() {
  try {
    await (await fetch(`${rooms}info`)).json();
    return 'Друзья в той же сети Wi-Fi или хотспота вводят код комнаты';
  } catch { return ''; }
}

/** Start screen: pick the graphics level, then a location. */
function menu() {
  let chosen = level;
  const levels = $('levels');
  const paint = () => levels.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.level === chosen));
  for (const l of LEVELS) {
    const b = document.createElement('button');
    b.dataset.level = l;
    b.textContent = LEVEL_NAMES[l];
    b.title = LEVEL_HINTS[l];
    b.onclick = () => { chosen = l; paint(); };
    levels.append(b);
  }
  paint();
  $('play').onclick = () => go('town', chosen, null);
  $('multi').onclick = () => {
    $('rooms').hidden = !$('rooms').hidden;
    invitation().then(text => { $('room-address').textContent = text; });
  };
  const code = $('room-code') as HTMLInputElement;
  const say = (text: string) => { $('room-status').textContent = text; };
  const offline = inApp ? 'Не получается открыть комнату. Закройте игру и откройте снова.'
    : 'Сервер комнат не отвечает. Запустите игру командой npm run host.';
  $('room-create').onclick = async () => {
    try {
      const { room, host } = await (await fetch(`${own}create`, { method: 'POST' })).json();
      localStorage.setItem(`openroad.host.${room}`, host);
      go('town', chosen, room, null);
    } catch { say(offline); }
  };
  let searching = false;
  const join = async () => {
    const room = code.value.trim().toUpperCase();
    if (room.length !== 5) return say('Код состоит из 5 букв и цифр.');
    if (searching) return;
    searching = true;
    say('Ищу комнату в сети…');
    try {
      if ((await fetch(`${own}room?room=${encodeURIComponent(room)}`)).ok) return go('town', chosen, room, null);
      // not ours: ask every device of the same Wi-Fi or hotspot
      const found = await fetch(`${own}find?room=${encodeURIComponent(room)}`);
      if (found.ok) go('town', chosen, room, (await found.json()).host);
      else say('Комната не найдена. Проверьте код и что вы в одной сети с тем, кто её создал.');
    } catch { say(offline); } finally { searching = false; }
  };
  $('room-join').onclick = join;
  code.onkeydown = e => { if (e.key === 'Enter') join(); };
  $('menu').hidden = false;
  $('loading').remove();
}

async function start(map: MapDef) {
  status('Загрузка…');
  const renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // a computer draws the scenery's shadows only when the car has moved on; cars get the soft patch under them
  carShadows.on = q.simpleMaterials;
  renderer.shadowMap.autoUpdate = q.simpleMaterials;
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = map.exposure;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(map.fog, 120, q.viewDistance * 1.7);
  const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.6, 3200);
  warmWith(renderer, camera, scene);

  status('Строю карту…');
  const terrain = new Terrain(map);
  const plan = terrain.town ? layout(terrain) : null;
  const world = await createPhysics(terrain, plan);
  world.timestep = DT;

  status('Загружаю небо и дорогу…');
  const sunDir = await addSky(scene, renderer, map.sky, q);
  const sun = new THREE.DirectionalLight(map.sunColor, map.sunPower);
  sun.castShadow = true;
  sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
  const r = q.shadowRange;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 400 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const staticFrom = scene.children.length;
  const [updateGround, asphalt] = await Promise.all([addGround(scene, terrain, q), addRoad(scene, terrain, q)]);
  const town = plan && addTown(scene, terrain, plan.buildings, q);
  town?.asphalt(asphalt);
  const country = plan && addCountry(scene, terrain, plan.ramps, plan.traps, plan.mills, asphalt, q);
  addRoadside(scene, terrain, world);
  // everything built so far that is not the ground stays put: merge it
  const updateBatches = batchScenery(scene, scene.children.slice(staticFrom), q.viewDistance * 0.75);
  const waves = map.water === null ? null : addWater(scene, map.water, terrain.size);

  status('Расставляю деревья и камни…');
  const forest = await addForest(scene, terrain, world, renderer, q, plan?.blocked, plan?.trees);
  const updateRocks = await addRocks(scene, terrain, world, q, plan?.blocked);
  const updateGrass = addGrass(scene, terrain, q, plan?.blocked, plan?.built);

  const updateDecor = plan && addDecor(scene, world, terrain, plan, q);

  const props = createProps(world, terrain, plan);
  const updateProps = drawProps(scene, props);

  // on weak devices only the car throws a shadow: redrawing the whole scenery for shadows costs too much
  if (q.simpleMaterials) scene.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });

  if (!q.simpleMaterials) matte(scene.children.slice(staticFrom));
  const updatePacks = packMeshes(scene, scene.children.slice(staticFrom));

  // thousands of pieces of scenery never move: their places are worked out once, not every frame
  for (const o of scene.children)
    if ((o as THREE.Mesh).isMesh && !o.children.length) { o.updateMatrixWorld(); o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false; }
  status('Загружаю машину…');
  // on the big map the player drives the chosen garage car
  const model = plan ? await loadGarageCar(loadProfile().car, TUNE.comHeight, q.carTexture, loadProfile().paint[loadProfile().car]) : await loadCar(TUNE.comHeight, q.simpleMaterials);
  model.player = true;
  scene.add(model.root);
  // soft contact shadow, so the car sits on the road instead of floating over it
  const blob = document.createElement('canvas');
  blob.width = blob.height = 128;
  const g = blob.getContext('2d')!;
  const fade = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  fade.addColorStop(0, 'rgba(0,0,0,.75)'); fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade; g.fillRect(0, 0, 128, 128);
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(2.9, 5.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(blob), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -8 }));
  contact.position.y = -TUNE.comHeight + 0.03;
  model.root.add(contact);

  const shadowSpot = new THREE.Vector3();
  let shadowAge = 0;
  const spawnPoint = (x: number, z: number) => new THREE.Vector3(x, terrain.height(x, z) + 0.7, z);
  const car = new Vehicle(world, terrain, model.wheels.map(w => w.position), spawnPoint(-2.8, -60), 0);
  const chase = createCamera(camera, terrain);
  const room = plan ? params.get('room') : null;
  chase.size((model as { halfLength?: number }).halfLength, (model as { height?: number }).height);
  const net = room ? createNet(scene, world, room, { texture: q.carTexture / 2, shadow: () => contact.clone(),
    status: (players, problem) => {
      $('room-badge').hidden = false;
      $('room-badge').textContent = problem ? `Комната ${room}: ${problem}` : `Комната ${room} · игроков: ${players}`;
    } }) : null;
  const effects = createEffects(scene, terrain);
  const audio = createAudio();
  const engineOf = (id: string) => audio.setCar(id);
  if (plan) engineOf(loadProfile().car);
  const rewind = createRewind();
  const pipeline = createPipeline(renderer, scene, camera, q);

  const move = (x: number, z: number, yaw: number) => {
    car.reset(new THREE.Vector3(x, terrain.roadHeight(x, z) + 0.7, z), yaw);
    savePrevious();
    effects.reset();
    chase.snap();
    rewind.clear();
  };
  const roads = plan ? [
    { points: terrain.road.map(p => [p.x, p.z] as [number, number]), color: '#fff', width: 3 },
    ...STREETS.map(([x0, z0, x1, z1]) => ({ points: [[x0, z0], [x1, z1]] as [number, number][], color: '#ffffff88', width: 1.5 })),
    ...LANES.map(l => ({ points: lanePath(l.points), color: l.paved ? '#ffffffcc' : '#e0b060', width: 2 })),
    { points: RIVER, color: '#4aa8ff', width: 5 },
  ] : [];
  // races, money and the garage live on the big map only
  let wanted = 0;
  const wear = async (id: string) => {
    const ticket = ++wanted, next = await loadGarageCar(id, TUNE.comHeight, q.carTexture, loadProfile().paint[id]);
    if (ticket !== wanted) return disposeCar([next.root]);
    disposeCar(model.root.children.filter(child => child !== contact));
    model.root.clear();
    model.root.add(...next.root.children, contact);
    Object.assign(model, { ...next, root: model.root });
    engineOf(id);
    chase.size(next.halfLength, next.height);
  };
  const rivals = createRivals(scene, world, terrain, { count: q.rivals, texture: q.carTexture / 2, shadow: () => contact.clone() });
  const royale = plan ? createRoyale(scene, world, terrain, car, net, roads, { bots: 15, sound: what => audio.cue(what), texture: q.carTexture / 2, water: map.water, shadow: () => contact.clone() }) : null;
  const game = plan && createGame(scene, terrain, car, model, roads, move, wear, rivals, net, royale!);
  const routes: Route[] = plan ? [
    { points: terrain.road.map(p => [p.x, p.z] as [number, number]), speed: 17, loop: true },
    ...STREETS.map(([x0, z0, x1, z1]) => ({ points: [[x0, z0], [x1, z1]] as [number, number][], speed: 11, loop: false })),
    ...LANES.map(l => ({ points: lanePath(l.points), speed: l.paved ? 16 : 9, loop: false })),
  ] : [];
  // the town can be driven before the other cars have loaded
  let traffic: Awaited<ReturnType<typeof createTraffic>> | null = null;
  if (game && !net) createTraffic(scene, world, terrain, routes, q.traffic, () => contact.clone()).then(t => { traffic = t; });
  const events = plan && game && createEvents(plan.traps, props, game.toast, game.earn);
  if (!game) for (const id of ['btn-map', 'btn-garage']) $(id).hidden = true;
  const weather = createWeather(scene, sun, terrain, q);
  let sky = (localStorage.getItem('openroad.weather') ?? 'clear') as Weather;
  const applyWeather = () => {
    weather.set(sky);
    localStorage.setItem('openroad.weather', sky);
    $('btn-weather').textContent = `Погода: ${WEATHER_NAMES[sky]}`;
  };
  applyWeather();
  $('btn-weather').onclick = () => { sky = WEATHERS[(WEATHERS.indexOf(sky) + 1) % WEATHERS.length]; applyWeather(); $('btn-weather').blur(); };

  // --- state of the previous physics step, to draw smoothly at any refresh rate ---
  const prevPos = new THREE.Vector3(), prevRot = new THREE.Quaternion();
  const savePrevious = () => {
    prevPos.copy(car.body.translation() as THREE.Vector3);
    prevRot.copy(car.body.rotation() as THREE.Quaternion);
  };
  savePrevious();

  const reset = () => {
    // put back in the middle of a race: the others pass through for a moment
    if (game?.racing) car.ghost = 3;
    else if (party?.reset()) return;
    if (game?.reset()) return;
    const p = car.body.translation();
    const i = terrain.nearestRoadIndex(p.x, p.z);
    const a = terrain.road[i], b = terrain.road[(i + 3) % terrain.road.length];
    car.reset(new THREE.Vector3(a.x, Math.max(a.y, terrain.height(a.x, a.z)) + 0.7, a.z), Math.atan2(b.x - a.x, b.z - a.z));
    savePrevious();
    effects.reset();
    chase.snap();
  };
  // R is no short cut: in a race or a match the car stands for a while after being put back
  let held = 0;
  const wait = document.createElement('div');
  wait.id = 'reset-wait';
  wait.hidden = true;
  $('hud').append(wait);
  const askReset = () => {
    if (held > 0) return;
    rewind.clear();
    const fighting = !!game?.racing;
    reset();
    if (fighting) held = 3;
  };
  if (room) invitation().then(text => {
    $('room-invite').hidden = false;
    $('room-invite').textContent = `${text}. Код: ${room}`;
  });
  const skills = game && createSkills(() => game.profile, game.toast);
  const activities = plan && game && createActivities(scene, world, terrain, plan, () => game.profile, game.toast);
  if (game && activities) game.setMarks(activities.marks);
  // games of a room between the races
  const tagBots = net && createTagBots(scene, world, terrain, net, { texture: q.carTexture / 2, shadow: () => contact.clone() });
  const party = game && net && createParty(scene, car, net, roads, { profile: () => game.profile, close: () => game.closeWindow(), move, sound: what => audio.cue(what) }, tagBots!);
  let smashedSeen = 0;
  const nextStation = () => {
    const name = audio.radio();
    $('btn-radio').textContent = `Радио: ${name}`;
    game?.toast(`Радио: ${name}`);
  };
  $('btn-radio').textContent = `Радио: ${audio.station}`;
  $('btn-radio').onclick = () => { nextStation(); $('btn-radio').blur(); };
  const pause = createPause({ racing: () => !!game?.racing, leave: () => game?.leave() });
  const read = createInput({ reset: askReset, camera: chase.next, key: code => {
    if (code === 'Escape') { if (!game?.closeWindow()) pause.toggle(); }
    else if (pause.open) return;
    // Enter ends a rewind and must not also start whatever is near
    else if (code === 'Enter' && rewind.on) rewind.resume();
    else if (code === 'KeyH') audio.horn();
    else if (code === 'KeyE') { audio.horn(); game?.key(code); }
    else if (code === 'KeyN') nextStation();
    else game?.key(code);
  } });
  // a phone has no E: a button of its own, for the horn and calling to a duel
  const horn = document.createElement('div');
  horn.className = 'horn';
  horn.textContent = '📢';
  horn.onpointerdown = e => { e.preventDefault(); audio.horn(); game?.key('KeyE'); };
  $('touch').querySelector('.right')!.append(horn);
  // and one for getting back onto the road, without going through the menu
  const back = document.createElement('div');
  back.className = 'back';
  back.textContent = 'НА ДОРОГУ';
  back.title = 'Вернуться на дорогу';
  back.onpointerdown = e => { e.preventDefault(); $('btn-reset').click(); };
  $('touch').querySelector('.right')!.append(back);
  // the little map opens the big one
  $('map').onclick = () => game?.key('KeyM');
  const hornLook = document.createElement('style');
  hornLook.textContent = '#touch.swap .horn{right:auto;left:calc(100% + 10px)}#touch .horn{position:absolute;right:calc(100% + 10px);bottom:0;width:calc(58px * var(--k));height:calc(58px * var(--k));border-radius:50%;background:#0006;border:2px solid #fff6;display:grid;place-content:center;font-size:22px;touch-action:none}#touch .horn:active{background:#fff5}#touch .back{position:absolute;right:calc(100% + 10px);bottom:calc(68px * var(--k));width:calc(46px * var(--k));height:calc(46px * var(--k));margin-right:calc(6px * var(--k));border-radius:50%;background:#0006;border:2px solid #fff6;display:grid;place-content:center;font-size:9px;font-weight:800;line-height:1.1;text-align:center;padding:2px;touch-action:none}#touch.swap .back{right:auto;left:calc(100% + 10px)}#touch .back:active{background:#fff5}#map{pointer-events:auto;cursor:pointer}';
  document.head.append(hornLook);
  const cheat = $('cheat') as HTMLInputElement;
  cheat.onkeydown = e => {
    if (e.key !== 'Enter') return;
    const code = cheat.value.trim().toLowerCase();
    cheat.value = '';
    cheat.blur();
    pause.close();
    // also accepted when typed with the Russian layout left on
    if (game && (code === 'mars' || code === 'ьфкы')) game.cheat(); else if (code) game?.toast('Неверный код');
  };
  if (!game) cheat.hidden = true;

  const fog = scene.fog as THREE.Fog, fogFar = fog.far;
  const settings = createSettings({ audio, camera: chase, light: v => { renderer.toneMappingExposure = map.exposure * v; },
    fog: v => { fog.far = fogFar * v; }, restart: () => go(map.id, level) });
  createTouchSettings(settings.panes.game, $('touch'));
  $('btn-settings').addEventListener('click', settings.refresh);
  $('btn-menu').onclick = () => go(null, level);
  $('btn-sound').onclick = () => { $('btn-sound').textContent = audio.toggle() ? 'Звук: выкл' : 'Звук: вкл'; };
  $('btn-quality').textContent = `Графика: ${LEVEL_NAMES[level].toLowerCase()}`;
  $('btn-quality').onclick = () => go(map.id, LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length]);

  const gauge = { speed: $('speed'), gear: $('gear'), rpm: $('rpm'), fps: $('fps') };
  const shown = new Map<HTMLElement, string>();
  const write = (el: HTMLElement, text: string) => { if (shown.get(el) !== text) { shown.set(el, text); el.textContent = text; } };
  let rpmShown = -1, miniWait = 0;
  const turnNow = new THREE.Quaternion(), nose = new THREE.Vector3();
  const mini = createMiniMap($('map') as HTMLCanvasElement, terrain, plan);
  let last = performance.now(), acc = 0, frames = 0, fpsTime = 0;

  // lower the drawing resolution when frames get slow, raise it back when there is headroom
  const best = Math.min(devicePixelRatio, q.pixelRatio);
  let ratio = best;
  // the player's own choice, as a share of the screen's real pixels; only the 3D picture, never the text
  const sharp = $('sharp').querySelector('input')!;
  let chosen = Number(localStorage.getItem('openroad.sharp')) || 0;
  const draw = (next: number) => {
    renderer.setPixelRatio(ratio = next);
    pipeline.resize();
  };
  const showSharp = () => {
    const share = chosen || Math.round(best / devicePixelRatio * 100);
    sharp.value = String(share);
    $('sharp').querySelector('b')!.textContent = `${share}% (${Math.round(innerWidth * devicePixelRatio * share / 100)}×${Math.round(innerHeight * devicePixelRatio * share / 100)})${chosen ? '' : ', авто'}`;
  };
  sharp.oninput = () => {
    chosen = Number(sharp.value);
    localStorage.setItem('openroad.sharp', sharp.value);
    draw(devicePixelRatio * chosen / 100);
    showSharp();
  };
  if (chosen) draw(devicePixelRatio * chosen / 100);
  showSharp();
  let calm = 0;
  const adapt = (fps: number) => {
    if (chosen) return;                       // set by hand: left as it is
    // a computer is held at 60 frames: drawn a little smaller the moment it falls behind
    const low = q.mobile ? 33 : 56, high = q.mobile ? 55 : 59;
    // on a computer the far detail goes first, and the picture never falls below 85% of its sharpness
    if (!q.mobile && fps < low && budget.far > 0.45) { budget.far = Math.max(0.45, budget.far - 0.15); return; }
    const next = fps < low ? Math.max(Math.min(best, q.mobile ? 1.4 : 0.85), ratio - 0.05) : fps > high ? Math.min(best, ratio + 0.05) : ratio;
    if (next !== ratio) draw(next);
    else if (fps > high && ++calm > 6) { calm = 0; budget.far = Math.min(1, budget.far + 0.1); }
  };

  // the camera must not end up inside a house
  const sight = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const eye = new THREE.Vector3(), way = new THREE.Vector3();
  const keepOutOfWalls = (at: THREE.Vector3) => {
    eye.copy(at).y += 1.4;
    way.copy(camera.position).sub(eye);
    const length = way.length();
    if (length < 1) return;
    sight.origin = eye; sight.dir = way.divideScalar(length);
    const hit = world.castRay(sight, length, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    if (hit) camera.position.copy(eye).addScaledVector(way, Math.max(1.2, hit.timeOfImpact - 0.4));
  };

  const meter = createMeter(renderer);
  let zWas = false;
  const touchGas = () => !!document.querySelector('[data-touch=gas].on');

  function frame(now: number) {
    const elapsed = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    const paused = !net && (pause.open || !!game?.paused);
    meter.begin(!paused && (!!game?.racing || !!royale?.active));
    acc += paused ? 0 : elapsed;
    const input = read(elapsed);
    if (!paused && held > 0) held = game?.racing ? held - elapsed : 0;
    wait.hidden = held <= 0;
    if (held > 0) wait.textContent = `Возврат на дорогу · ${Math.ceil(held)}`;
    const controls = party?.holding || held > 0 ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : game?.filter(input) ?? input;
    // only when playing alone; in a match Z is the plain way back to the road
    const zDown = read.rewinding();
    if (zDown && !zWas && !paused && !net && !party?.active) {
      if (royale?.active) askReset();
      else if (assisted('rewind')) { held = 0; rewind.press(); }
    }
    zWas = zDown;
    // a touch screen has no Enter: the gas goes on
    if (rewind.on && touchGas()) rewind.resume();
    const rewinding = !paused && rewind.update(car, elapsed, () => {
      const g = game?.keep(), t = traffic?.save();
      return () => { g?.(); t?.(); };
    });
    if (rewinding) {
      wait.hidden = false;
      wait.textContent = `⟲ ПЕРЕМОТКА · Enter — продолжить${rewind.left ? ' · Z — ещё назад' : ''}`;
    }
    if (rewinding) { acc = 0; savePrevious(); }
    applySliders(car);
    meter.step(() => {
      while (acc >= DT) {
        savePrevious();
        smash(props, car);
        car.step(DT, controls);
        game?.step(DT, car.body.translation());
        tagBots?.step(DT);
        world.step();
        collide(world);   // car against car, see crash.ts
        acc -= DT;
      }
    });
    const p = car.body.translation();
    const drowned = map.water !== null && p.y < map.water - 0.5;
    if (drowned || p.y < -60 || Math.abs(p.x) > terrain.size / 2 - 14 || Math.abs(p.z) > terrain.size / 2 - 14) reset();

    const alpha = acc / DT;
    model.root.position.copy(prevPos).lerp(car.body.translation() as THREE.Vector3, alpha);
    model.root.quaternion.copy(prevRot).slerp(turnNow.copy(car.body.rotation() as THREE.Quaternion), alpha);
    pose(model, car);
    model.root.visible = !car.ghost || Math.floor(now / 110) % 3 > 0;     // blinks while it is a ghost
    eye.copy(camera.position);
    game?.draw(alpha);
    tagBots?.draw(alpha);
    { const id = game?.carId ?? loadProfile().car; net?.update(car, id, elapsed, loadProfile().paint[id]); }
    const braking = controls.brake > 0 && !car.reversing;
    for (const light of model.brakeLights) light.emissiveIntensity = braking ? 6 : 0.4;
    contact.visible = car.wheels.some(w => w.grounded);

    const car3 = model.root.position;
    wakeNear(world, props, car3.x, car3.z);
    // something knocked about is moving: redraw the shadows soon, or its old one stays behind
    if (updateProps(camera.position)) shadowAge = Math.max(shadowAge, 84);
    if (!paused && !rewinding && skills) {
      let smashed = 0;
      for (const prop of props) if (prop.smashed !== undefined) smashed++;
      skills.update(car, traffic?.near() ?? [], Math.max(0, smashed - smashedSeen), elapsed);
      smashedSeen = smashed;
      const zone = activities ? activities.update(car, elapsed, !!game?.racing) : '';
      $('zone').hidden = !zone;
      write($('zone'), zone);
    }
    party?.update(elapsed, car3.x, car3.z, !!game?.racing);
    // a hit since the last frame: shake, bang and sparks
    if (car.impact > 0) {
      chase.hit(car.impact);
      audio.crash(car.impact);
      effects.burst(car3, car.impact);
      car.impact = 0;
    }
    chase.update(car, car3, model.root.quaternion, elapsed);
    keepOutOfWalls(car3);
    town?.update(camera.position);
    country?.(elapsed);
    weather.update(camera.position, elapsed);
    if (!paused) {
      // time stands for the race while it is wound back
      game?.update(car3.x, car3.z, rewinding ? 0 : elapsed);
      // the roads are cleared for a race
      if (game?.racing) traffic?.clear(); else if (!rewinding) traffic?.update(car3.x, car3.z, elapsed, chase.heading);
      // no speed cameras or bonus toasts in the middle of the countdown screen
      if (!game?.racing) events?.(car3.x, car3.z, Math.abs(car.speed));
    }
    effects.update(car, elapsed, renderer.domElement.height);
    audio.update(car, controls.throttle);
    waves?.(elapsed);
    shadowSpot.copy(car3).addScaledVector(chase.heading, r * 0.4);
    if (renderer.shadowMap.autoUpdate || shadowSpot.distanceToSquared(sun.target.position) > 196 || ++shadowAge > 90) {
      sun.target.position.copy(shadowSpot);
      sun.position.copy(shadowSpot).addScaledVector(sunDir, 180);
      renderer.shadowMap.needsUpdate = true;
      shadowAge = 0;
    }
    forest.update(camera);
    updateGround(camera.position);
    updateGrass(camera.position);
    updateBatches(camera.position);
    updateRocks(camera.position);
    if (updateDecor?.(camera.position)) shadowAge = Math.max(shadowAge, 84);
    updatePacks();

    write(gauge.speed, (Math.abs(car.speed) * 3.6).toFixed(0));
    write(gauge.gear, car.reversing ? 'R' : String(car.gear));
    const rpm = Math.round(Math.min(100, car.rpm / 78));
    if (rpm !== rpmShown) gauge.rpm.style.clipPath = `inset(0 ${100 - (rpmShown = rpm)}% 0 0)`;
    // the little map does not need more than 20 redraws a second
    if ((miniWait -= elapsed) <= 0) {
      miniWait = 1 / 21;
      nose.set(0, 0, 1).applyQuaternion(model.root.quaternion);
      mini(car3.x, car3.z, Math.atan2(nose.x, nose.z), game?.route ?? null, game?.pins ?? [], !!game?.braking, Math.abs(car.speed), royale?.map ?? party?.map ?? null);
    }
    frames++;
    if (now - fpsTime > 500) {
      const fps = frames * 1000 / (now - fpsTime);
      gauge.fps.textContent = `${Math.round(fps)} FPS`;
      if (fpsTime && document.visibilityState === 'visible') adapt(fps);
      frames = 0; fpsTime = now;
    }
    meter.draw(() => pipeline.render(Math.abs(car.speed)));
    meter.end(elapsed);
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    pipeline.resize();
  });
  status('Готовлю графику…');
  await renderer.compileAsync(scene, camera).catch(() => {});
  $('loading').remove();
  $('hud').hidden = false;
  renderer.setAnimationLoop(frame);
  // handle for testing from the browser console
  if (import.meta.env.DEV) Object.assign(window, { game: { car, renderer, scene, camera, terrain, frame, world, props, pipeline, sun, game, royale, move, party, net } });
}

const chosen = params.get('map') as MapId | null;
if (chosen && chosen in MAPS) {
  start(MAPS[chosen]).catch(error => {
    console.error(error);
    status(`Ошибка запуска: ${error.message ?? error}`);
  });
} else menu();
