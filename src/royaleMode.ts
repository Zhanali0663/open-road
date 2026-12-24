// A match of «Вышибала» on the screen: the whole map to choose a place on, the closing wall, cars in purple
// smoke, the other drivers, duels and the last race. The rules are in royale.ts. In a room its maker keeps the
// score (Match) and drives the bots; the others only say whom they call to a duel and draw what comes back.
import { zoomable } from './zoom.ts';
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { TUNE, type Vehicle } from './vehicle.ts';
import { carById } from './cars.ts';
import { loadGarageCar, disposeCar, lodCar, type CarModel } from './carModel.ts';
import { addSolid, removeSolid, type Solid } from './crash.ts';
import { ghostSolid, settle, type createNet } from './net.ts';
import { botLevel } from './ai.ts';
import { loadProfile, saveProfile } from './profile.ts';
import { money } from './progress.ts';
import { closest, createRouter, resample } from './route.ts';
import { createShortcut } from './shortcut.ts';
import type { MapWorld } from './menus.ts';
import type { Point } from './races.ts';
import type { Terrain } from './terrain.ts';
import * as R from './royale.ts';
import type { Match, Blows, Drop } from './royale.ts';

type Move = (x: number, z: number, yaw: number) => void;
type Spot = { x: number; z: number; r: number };
/** A bot as the authority drives it: a point running along a road at the pace of its car. */
interface Driver extends R.Rolling {
  wait: number; goal: 'roam' | 'smoke' | 'flee' | 'duel' | 'last'; drop: number; random: () => number;
  /** smokes it has seen with a better car in them: where to go back to */
  known: Set<string>;
  /** s until it next looks round for others */
  scan: number;
  /** where to go once `wait` is over; `back`: the road there leads back, so it stops first to turn round */
  order: { to: Point; goal: 'duel' | 'last'; back: boolean } | null;
  /** for a guest: where the maker last said it was */
  told: Point;
}
/** A bot near enough to be seen: a car standing where the driver is. */
interface Seen {
  car: number; model: CarModel; shadow: THREE.Object3D; solid: Solid; position: THREE.Vector3; quaternion: THREE.Quaternion;
  state: { v: number[]; h?: number }; bump: { x: number; z: number; vx: number; vz: number }; spin: number; tag: THREE.Sprite; tagText: string;
  /** s since this one was knocked out: it stops and blinks before it goes */
  gone: number;
}
const LEVEL_COLOUR = ['#9aa0a8', '#7bd88f', '#39d353', '#19c3e3', '#3d8bff', '#7a6bff', '#b45bff', '#ff4fb0', '#ff7a00', '#ffd23f'];
const colourOf = (level: number) => LEVEL_COLOUR[Math.max(0, Math.min(9, level - 1))];
const NEAR = 380, MOST_SEEN = 5, CALL = 65;
const UNSEEN = 560;        // m from every player: here a bot may come or go without anybody noticing
const LOST = 7;            // s without a word from somebody before they count as gone

export function createRoyale(scene: THREE.Scene, world: RAPIER.World, terrain: Terrain, car: Vehicle,
  net: ReturnType<typeof createNet> | null, roads: MapWorld['roads'],
  options: { bots: number; texture: number; water: number | null; shadow(): THREE.Object3D; sound(what: 'swap' | 'call' | 'win' | 'out' | 'tick'): void }) {
  const me = net?.nonce ?? 1;
  let router: ReturnType<typeof createRouter> | null = null;
  let cut: ReturnType<typeof createShortcut> | null = null;
  /** cars in the smoke the player has said no to, until they drive away */
  const refused = new Set<number>();
  let offered = '';
  let match: Match | null = null, mine = 0;
  let circles: R.Circle[] = [], drops: Drop[] = [], stage = -1;
  let drivers: Driver[] = [];
  const seen = new Map<number, Seen>();
  let loadingSeen = false;
  /** a guest: the room number of who keeps the score */
  let boss = 0;
  let out = false, over = 0, paid = false, seenMatch = 0, heard = 0, againUntil = 0, shownOut = 0;
  let spawn: Point | null = null, placed = false, wearing = -1;
  let duelKey = '', route: Point[] | null = null, routeIn = 0, asked: Blows = { i: 0 };
  // the authority's own books
  let calm: number[] = [], silent: number[] = [], botCalm = 0, thinned = 0, lastAt = 0;
  const duelAge = new Map<number[], number>();
  /** Races of bots between themselves: only the authority knows of them, so they cost the room message nothing. */
  let scraps: { a: number; b: number; spot: Point; age: number }[] = [], scrapWait = 0;
  const scrapOf = (i: number) => scraps.find(s => s.a === i || s.b === i);
  /** Calls a race of two bots off; whoever is left of them goes their own way again. */
  function unscrap(i: number) {
    const s = scrapOf(i);
    if (!s) return;
    scraps.splice(scraps.indexOf(s), 1);
    for (const k of [s.a, s.b]) Object.assign(drivers[k - match!.u.length], { pace: null, goal: 'roam', order: null, wait: 0 });
  }
  /** Puts the player into another car (null: back into their own); given by game.ts. */
  let wear: (id: string | null) => void = () => {};
  const authority = () => !net || net.host;

  // ------------------------------------------------------------- places on roads
  let spots: Point[] = [];
  function findSpots() {
    if (spots.length) return;
    router = createRouter(terrain);
    cut = createShortcut(world, terrain, options.water);
    const half = terrain.size / 2 - 120;
    for (const road of roads) {
      if (road.color === '#4aa8ff') continue;            // the river
      const even = resample(road.points as Point[], 55, 1e6);
      for (const [x, z] of even) if (Math.abs(x) < half && Math.abs(z) < half) spots.push([Math.round(x), Math.round(z)]);
    }
    // only places a road leads to from the town
    const far = router.metresFrom(0, -60);
    spots = spots.filter(([x, z]) => Number.isFinite(far(x, z)));
  }
  const spotIn = (c: Spot, random: () => number, tries = 60): Point => {
    for (let i = 0; i < tries; i++) { const s = spots[Math.floor(random() * spots.length)]; if (Math.hypot(s[0] - c.x, s[1] - c.z) < c.r * 0.9) return s; }
    return spots.reduce((a, b) => (Math.hypot(a[0] - c.x, a[1] - c.z) < Math.hypot(b[0] - c.x, b[1] - c.z) ? a : b));
  };

  /** The circle to stay in, as far as anybody can know it. */
  const safeOf = (zone: ReturnType<typeof R.zoneAt>) => (zone.closing ? zone.next : zone.now);

  // ------------------------------------------------------------- the wall and the smoke
  const picture = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    draw(canvas.getContext('2d')!);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const wallPicture = picture(64, 128, g => {
    const fade = g.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, 'rgba(190,90,255,0)'); fade.addColorStop(0.75, 'rgba(170,70,255,.45)'); fade.addColorStop(1, 'rgba(225,150,255,.95)');
    g.fillStyle = fade; g.fillRect(0, 0, 64, 128);
    g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(0, 0, 3, 128);
  });
  wallPicture.wrapS = THREE.RepeatWrapping;
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 128, 1, true),
    new THREE.MeshBasicMaterial({ map: wallPicture, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false, toneMapped: false }));
  wall.visible = false;
  wall.frustumCulled = false;
  scene.add(wall);
  const smokePicture = picture(64, 256, g => {
    for (let i = 0; i < 70; i++) {
      const y = 250 - i * 3.6, r = 9 + i * 0.3, x = 32 + Math.sin(i * 1.3) * (4 + i * 0.09);
      const puff = g.createRadialGradient(x, y, 1, x, y, r), a = 0.34 * (1 - i / 76);
      puff.addColorStop(0, `rgba(205,110,255,${a})`); puff.addColorStop(1, 'rgba(150,40,230,0)');
      g.fillStyle = puff; g.fillRect(0, y - r, 64, r * 2);
    }
  });
  const smokeShape = new THREE.PlaneGeometry(24, 110).translate(0, 55, 0);
  const smokeLook = new THREE.MeshBasicMaterial({ map: smokePicture, transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide });
  const ringShape = new THREE.RingGeometry(5.2, 6.2, 40).rotateX(-Math.PI / 2);
  const rings: THREE.MeshBasicMaterial[] = [];
  const ringOf = (level: number) => rings[level] ??= new THREE.MeshBasicMaterial({ color: colourOf(level), transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  let smokes: THREE.Group[] = [];
  const SEE = 220, CLOSE = 25;           // m: how near the smoke, and then the name of the car, can be seen
  const tagSprite = () => new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
  function clearSmokes() {
    for (const s of smokes) {
      scene.remove(s);
      const name = (s.children[1] as THREE.Sprite).material;
      name.map?.dispose(); name.dispose();
    }
    smokes = [];
    refused.clear();
  }
  function layDrops(k: number) {
    clearSmokes();
    stage = k;
    drops = R.dropsOf(match!.s, k, circles[Math.min(circles.length - 1, k * 2 + 2)], spots);
    smokes = drops.map(d => {
      const level = R.levelOf(d.car), group = new THREE.Group();
      const ring = new THREE.Mesh(ringShape, ringOf(level));
      ring.position.y = 0.25;
      const name = tagSprite();
      name.material.map = tagOf(carById(R.ROSTER[d.car]).name, level);
      name.renderOrder = 5;
      name.position.y = 4.2;
      name.scale.set(7, 1.75, 1);
      group.add(new THREE.Mesh(smokeShape, smokeLook), name, ring);
      group.position.set(d.x, terrain.roadHeight(d.x, d.z), d.z);
      scene.add(group);
      return group;
    });
  }
  // the finish of a duel or of the last race
  const flag = new THREE.Group();
  {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(R.GOAL * 0.55, R.GOAL * 0.55, 70, 32, 1, true).translate(0, 35, 0),
      new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false, toneMapped: false, map: picture(8, 128, g => {
        const f = g.createLinearGradient(0, 0, 0, 128);
        f.addColorStop(0, 'rgba(255,210,63,0)'); f.addColorStop(1, 'rgba(255,210,63,.8)');
        g.fillStyle = f; g.fillRect(0, 0, 8, 128);
      }) }));
    flag.add(post);
    flag.visible = false;
    scene.add(flag);
  }

  // ------------------------------------------------------------- what is written on the screen
  const style = document.createElement('style');
  style.textContent = `#royale{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:14px;max-width:100%;padding:5px 16px;background:#0b0714d9;border-bottom:3px solid #b45bff;font:italic 800 15px system-ui;white-space:nowrap;font-variant-numeric:tabular-nums}
#royale[hidden],#royale-note[hidden],#royale-call[hidden],#royale-map[hidden],#royale-out[hidden]{display:none}
#royale b{font-size:22px}#royale .lv{padding:1px 9px;border-radius:5px;color:#fff}
#royale-out{width:220px;height:12px;background:#0009;border:1px solid #fff6}#royale-out u{display:block;height:100%;background:#ff3d6e}
#royale-note{font:italic 900 20px system-ui;text-shadow:0 2px 10px #000,0 0 3px #000;pointer-events:none}
#royale-note.big{font-size:36px;color:#ffd23f}#royale-note small{font-size:16px;color:#fff}#royale-note.in{animation:pop .35s cubic-bezier(.2,1.6,.4,1)}
#royale-call{pointer-events:auto;cursor:pointer;padding:8px 18px;border:0;border-left:5px solid #ffd23f;background:#0b0714e6;color:#fff;font:italic 800 15px system-ui;animation:slidein .25s ease-out}
#royale-swap{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:10px;pointer-events:auto;padding:8px 14px;border-left:5px solid #b45bff;background:#0b0714e6;color:#fff;font:italic 800 15px system-ui}
#royale-swap[hidden]{display:none}#royale-swap button{pointer-events:auto;cursor:pointer;padding:6px 14px;border:1px solid #fff6;background:#2a1844;color:#fff;font:italic 800 14px system-ui}
#royale-hurt{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 120px 40px #a13cff;opacity:0;transition:opacity .3s}
#royale-flash{position:fixed;inset:0;pointer-events:none;background:radial-gradient(#d9a0ff,#7a1fd0);opacity:0}
#royale-map{position:fixed;inset:0;z-index:7;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;pointer-events:auto;background:#0b0714c9;animation:fadein .25s}
#royale-map h2{font:italic 900 24px system-ui;text-align:center}#royale-map h2 small{font-size:14px;font-weight:600;opacity:.8}
#royale-map canvas{height:min(78vh,94vw);aspect-ratio:1;border-radius:14px;border:2px solid #b45bff88;cursor:crosshair}
@media (pointer:coarse){#royale{font-size:12px;gap:8px}#royale b{font-size:16px}#royale-note{font-size:15px}#royale-note.big{font-size:22px}}`;
  document.head.append(style);
  const el = <K extends keyof HTMLElementTagNameMap = 'div'>(id: string, parent: Element, tag: K = 'div' as K) => {
    const e = document.createElement(tag);
    e.id = id; e.hidden = true;
    parent.append(e);
    return e;
  };
  const top = document.getElementById('top')!, hud = document.getElementById('hud')!;
  const panel = el('royale', top), patience = el('royale-out', top), note = el('royale-note', top), call = el('royale-call', top, 'button');
  patience.innerHTML = '<u></u>';
  const swap = el('royale-swap', top);
  swap.innerHTML = '<span></span><button><kbd>F</kbd> пересесть</button><button><kbd>X</kbd> остаться</button>';
  const [swapYes, swapNo] = swap.querySelectorAll('button');
  swapYes.onclick = () => { swapYes.blur(); answer(true); };
  swapNo.onclick = () => { swapNo.blur(); answer(false); };
  const hurt = el('royale-hurt', hud), flash = el('royale-flash', hud);
  hurt.hidden = flash.hidden = false;
  let noteFor = 0, panelHtml = '', callHtml = '', callTo = -1;
  const say = (text: string, seconds = 2.5, big = false) => {
    // something important is not wiped away by news about strangers
    if (!big && note.className.includes('big') && noteFor > 0.6) return;
    note.innerHTML = text; note.hidden = false;
    note.className = big ? 'big' : '';
    void note.offsetWidth;                       // starts the animation again
    note.classList.add('in');
    noteFor = seconds;
  };
  const flare = () => flash.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 650, easing: 'ease-out' });

  // the whole map: to choose where to begin, and later on M
  const chart = el('royale-map', hud);
  chart.innerHTML = '<h2></h2><canvas width="900" height="900"></canvas>';
  const chartTitle = chart.querySelector('h2')!, sheet = chart.querySelector('canvas')!;
  let ground: HTMLCanvasElement | null = null, chartIn = 0;
  const size = terrain.size, K = 900 / size;
  const on = (x: number, z: number): [number, number] => [(size / 2 - x) * K, (size / 2 - z) * K];
  function paintGround() {
    if (ground) return ground;
    ground = document.createElement('canvas');
    ground.width = ground.height = 900;
    const g = ground.getContext('2d')!, cells = 180, step = 900 / cells;
    // hills by height, so the map reads like the land outside
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
      const x = size / 2 - (i + 0.5) * size / cells, z = size / 2 - (j + 0.5) * size / cells, h = terrain.height(x, z), slope = terrain.height(x + 18, z + 18) - h;
      const water = options.water !== null && h < options.water, l = Math.max(12, Math.min(62, 24 + h * 0.16 + slope * 1.6));
      g.fillStyle = water ? '#1d5f94' : `hsl(${h > 90 ? 60 : 105},${h > 90 ? 10 : 24}%,${l}%)`;
      g.fillRect(i * step, j * step, step + 1, step + 1);
    }
    g.lineJoin = g.lineCap = 'round';
    for (const pass of [0, 1]) for (const r of roads) {
      g.beginPath();
      r.points.forEach(([x, z], i) => (i ? g.lineTo(...on(x, z)) : g.moveTo(...on(x, z))));
      g.strokeStyle = pass ? r.color : '#0008'; g.lineWidth = r.width * 0.9 + (pass ? 0 : 2.5); g.stroke();
    }
    return ground;
  }
  const READY_AT = R.READY;
  const zoom = zoomable(sheet, () => paintChart(), 3);
  function paintChart() {
    const m = match;
    if (!m) return;
    const g = sheet.getContext('2d')!, zone = R.zoneAt(circles, Math.max(0, m.t));
    const { k: z, x: ox, y: oy } = zoom.view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, 900, 900);
    g.setTransform(z, 0, 0, z, ox, oy);
    g.drawImage(paintGround(), 0, 0);
    if (!m.f) {
      g.beginPath(); g.arc(...on(zone.now.x, zone.now.z), zone.now.r * K, 0, 7); g.rect(0, 0, 900, 900);
      g.fillStyle = 'rgba(120,20,200,.5)'; g.fill('evenodd');
      g.lineWidth = 4; g.strokeStyle = '#d18bff'; g.beginPath(); g.arc(...on(zone.now.x, zone.now.z), zone.now.r * K, 0, 7); g.stroke();
      if (zone.closing) { g.setLineDash([12, 9]); g.lineWidth = 3; g.strokeStyle = '#fff'; g.beginPath(); g.arc(...on(zone.next.x, zone.next.z), zone.next.r * K, 0, 7); g.stroke(); g.setLineDash([]); }
    }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (route) {
      g.beginPath(); route.forEach(([x, z], i) => (i ? g.lineTo(...on(x, z)) : g.moveTo(...on(x, z))));
      g.strokeStyle = '#19e3ff'; g.lineWidth = 6; g.stroke();
    }
    const p = car.body.translation();
    for (const i of others()) {
      const o = where(i);
      // only those near enough to be noticed; the rest have to be found
      if (!o || m.t < 0 || Math.hypot(o.x - p.x, o.z - p.z) > 900) continue;
      g.fillStyle = '#ff4040'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(...on(o.x, o.z), 7, 0, 7); g.fill(); g.stroke();
    }
    const [x, y] = m.t < -READY_AT && spawn ? on(...spawn) : on(p.x, p.z);
    g.fillStyle = '#ff2d6f'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill(); g.stroke();
    if (m.t < -READY_AT) { g.beginPath(); g.arc(x, y, 18 + Math.sin(performance.now() / 160) * 4, 0, 7); g.stroke(); }
    chartTitle.innerHTML = m.t < -READY_AT
      ? `Выберите, где начать: ${Math.ceil(-m.t - READY_AT)}<br><small>машины получше прячутся в фиолетовом дыму, его видно только вблизи; куда сожмётся круг, станет видно, только когда он тронется</small>`
      : `Карта вышибалы<br><small>M или щелчок — закрыть</small>`;
  }
  sheet.onclick = e => {
    if (!match || zoom.dragged) return;
    if (match.t >= -READY_AT) { chart.hidden = true; return; }
    const at = zoom.on(e), { k, x: ox, y: oy } = zoom.view;
    const x = size / 2 - (at.x - ox) / k / sheet.width * size, z = size / 2 - (at.y - oy) / k / sheet.height * size;
    spawn = spots.reduce((a, b) => (Math.hypot(a[0] - x, a[1] - z) < Math.hypot(b[0] - x, b[1] - z) ? a : b));
    options.sound('tick');
    paintChart();
  };

  // ------------------------------------------------------------- who is where
  const total = () => match!.u.length + match!.n;
  const alive = (i: number) => !match!.o.includes(i);
  const others = () => Array.from({ length: total() }, (_, i) => i).filter(i => i !== mine && alive(i));
  const peerOf = (i: number) => net?.peers().find(p => p.nonce === match!.u[i]);
  function where(i: number): { x: number; z: number } | null {
    if (i === mine) return car.body.translation();
    if (i < match!.u.length) {
      // asked many times a frame: without building the list of everybody each time
      for (const o of net?.everyone.values() ?? []) if (o.state.u === match!.u[i]) return o.model?.root.position ?? { x: o.state.p[0], z: o.state.p[2] };
      return null;
    }
    return drivers[i - match!.u.length] ?? null;
  }
  const nameOf = (i: number) => (i === mine ? 'Вы' : i < match!.u.length ? `Игрок ${i + 1}` : R.nameOfBot(match!.s, i - match!.u.length));
  const duelOf = (i: number) => match!.d.find(d => d[0] === i || d[1] === i);

  // ------------------------------------------------------------- begin and end
  function newDriver(k: number, m: Match): Driver {
    const random = R.seeded(m.s + 31 * k + 5), [x, z] = spotIn({ ...circles[0], r: circles[0].r * 0.95 }, random);
    return { x, z, yaw: random() * 6.28, speed: 0, path: [], pace: null, at: 0, wait: random() * 2.5, goal: 'roam', drop: -1, random, order: null, told: [x, z], known: new Set(), scan: random() * 2 };
  }
  function enter(m: Match) {
    findSpots();
    match = m; seenMatch = m.i; mine = m.u.indexOf(me);
    circles = R.circlesOf(m.s, spots);
    drivers = Array.from({ length: m.n }, (_, k) => newDriver(k, m));
    out = paid = placed = false; over = 0; shownOut = 0; heard = performance.now(); duelKey = ''; route = null; wearing = -1;
    asked = { i: m.i };
    layDrops(0);
    // somewhere sensible even for those who choose nothing
    const c = m.t > 0 ? safeOf(R.zoneAt(circles, m.t)) : circles[0];
    spawn = spotIn({ ...c, r: c.r * 0.8 }, Math.random);
    car.ghost = 0;
    chart.hidden = m.t >= -R.READY;
    if (!chart.hidden) paintChart();
  }
  /** The maker (or the single player) opens a new match. */
  function start() {
    if (match) return;
    againUntil = 0;
    if (net && !net.host) return say('Вышибалу запускает создатель комнаты');
    const players = net ? [me, ...net.peers().filter(p => !p.bot).map(p => p.nonce)].slice(0, 8) : [me];
    // friends take the places of bots: as many drivers in a room as alone
    const n = options.bots + 1 - players.length, all = players.length + n, s = 1 + Math.floor(Math.random() * 1e6);
    calm = Array(all).fill(12); silent = Array(all).fill(0); duelAge.clear(); scraps = []; scrapWait = 0; botCalm = 25; thinned = lastAt = 0;
    enter({ i: s, s, t: -(R.PICK + R.READY), u: players, n, h: players.map(() => 100), v: Array(all).fill(0), k: Array(all).fill(0), o: [], p: 0, d: [], b: '' });
  }
  /** Takes everything of the match away. */
  function end() {
    for (const i of [...seen.keys()]) hide(i);
    clearSmokes();
    drops = []; drivers = [];
    swap.hidden = true;
    wall.visible = flag.visible = false;
    panel.hidden = patience.hidden = call.hidden = chart.hidden = true;
    hurt.style.opacity = '0';
    if (car.ghost > 3) car.ghost = 3;
    const was = !!match;
    match = null; route = null; callTo = -1; out = false;
    if (!was) return;
    wear(null);
    net?.report({ y: undefined, m: undefined });
  }

  // ------------------------------------------------------------- the cars of the bots near by
  const tagOf = (text: string, level: number) => picture(256, 64, g => {
    g.font = 'italic 800 30px system-ui'; g.textBaseline = 'middle';
    const w = g.measureText(text).width + 62, x = (256 - w) / 2;
    g.fillStyle = '#0b0714cc'; g.beginPath(); g.roundRect(x, 8, w, 48, 10); g.fill();
    g.fillStyle = colourOf(level); g.beginPath(); g.arc(x + 26, 32, 18, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.fillText(text, x + 52, 34);
    g.textAlign = 'center'; g.font = '900 24px system-ui'; g.fillText(String(level), x + 26, 34);
  });
  let showAgain = 0;                         // not before this moment, after a car could not be loaded
  async function show(i: number) {
    loadingSeen = true;
    const m = match!, number = m.v[i];
    try {
      const paint = [0x1546c0, 0xe8e8e4, 0x17181c, 0xe8b30c, 0x12703a, 0xe05a10, 0x5b25b5, 0x0d8a9a][i % 8];
      const model = await loadGarageCar(R.ROSTER[number], TUNE.comHeight, options.texture, paint);
      if (match?.i !== m.i || !alive(i) || match.v[i] !== number || seen.get(i)?.car === number) return disposeCar(model.root.children);
      hide(i);                               // it has changed cars: the old one stood in until now
      const shadow = options.shadow(), tag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
      for (const w of model.wheels) w.pivot.position.set(w.position.x, w.position.y - TUNE.comHeight, w.position.z);
      model.root.add(shadow);
      scene.add(model.root, tag);
      const s = { car: number, model, shadow, position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), state: { v: [0, 0, 0] }, bump: { x: 0, z: 0, vx: 0, vz: 0 }, spin: 0, tag, tagText: '', gone: 0 } as unknown as Seen;
      s.solid = ghostSolid(s);
      addSolid(world, s.solid);
      pose(s, drivers[i - match.u.length], 0, true);
      seen.set(i, s);
    } catch { showAgain = performance.now() + 3000; /* not seen, but still in the match */ } finally { loadingSeen = false; }
  }
  function hide(i: number) {
    const s = seen.get(i);
    if (!s) return;
    seen.delete(i);
    removeSolid(world, s.solid);
    scene.remove(s.model.root, s.tag);
    s.model.root.remove(s.shadow);
    disposeCar(s.model.root.children);
    s.tag.material.map?.dispose(); s.tag.material.dispose();
  }
  const ahead = new THREE.Vector3(), side = new THREE.Vector3(), upward = new THREE.Vector3(), basis = new THREE.Matrix4();
  function pose(s: Seen, d: Driver, dt: number, jump = false) {
    settle(s.bump, dt);
    s.state.v = [Math.sin(d.yaw) * d.speed, 0, Math.cos(d.yaw) * d.speed];
    // on the right-hand side of the road
    const x = d.x - Math.cos(d.yaw) * 2 + s.bump.x, z = d.z + Math.sin(d.yaw) * 2 + s.bump.z;
    const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw), h = (a: number, b: number) => terrain.roadHeight(x + fx * a + fz * b, z + fz * a - fx * b);
    const front = h(1.4, 0), rear = h(-1.4, 0), left = h(0, 0.8), right = h(0, -0.8);
    ahead.set(fx * 2.8, front - rear, fz * 2.8).normalize();
    side.set(fz * 1.6, left - right, -fx * 1.6).normalize();
    upward.crossVectors(ahead, side).normalize();
    side.crossVectors(upward, ahead);
    s.quaternion.setFromRotationMatrix(basis.makeBasis(side, upward, ahead));
    s.position.set(x, (front + rear) / 2 + TUNE.comHeight, z);
    const root = s.model.root, blend = jump || root.position.distanceTo(s.position) > 12 ? 1 : 1 - Math.exp(-16 * dt);
    root.position.lerp(s.position, blend);
    root.quaternion.slerp(s.quaternion, blend);
    s.spin += d.speed / (s.model.radius ?? 0.35) * dt;
    for (const w of s.model.wheels) w.spin.rotation.x = s.spin;
    lodCar(s.model);
  }

  // ------------------------------------------------------------- the authority: driving the bots
  function send(d: Driver, i: number, to: Point, goal: Driver['goal'], drop = -1) {
    const racing = goal === 'duel' || goal === 'last';
    const hard = botLevel(), road = resample(router!.path(d.x, d.z, to[0], to[1]), 6, 30000);
    road.push(to);
    // all but the easy ones leave the road where it is shorter across
    d.path = hard ? cut!(road) : road;
    const skill = R.skillOf(hard) * (racing ? R.formOf(Math.random) : 0.93);
    d.pace = R.paceOf(d.path, R.levelOf(match!.v[i]), skill, racing ? Infinity : 7);
    // soft ground holds a bot back as it does a player
    d.path.forEach(([x, z], k) => { if (terrain.distanceToRoad(x, z) > 6) d.pace![k] *= 1 - terrain.surface(x, z).drag * 1.8; });
    d.keen = [0.85, 1.05, 1.2, 1.35][hard];
    d.at = 0; d.goal = goal; d.drop = drop; d.order = null;
  }
  /** Sends a bot to a race: it drives on until it has understood, and stops first if it has to turn round. */
  function summon(d: Driver, to: Point, goal: 'duel' | 'last', wait: number) {
    d.order = { to, goal, back: R.isBehind(d.yaw, resample(router!.path(d.x, d.z, to[0], to[1]), 6, 60)) };
    d.wait = wait;
  }
  let planned = false;                       // one new way a frame: finding it takes a while
  /** The nearest smoke a bot has seen that is still worth the way, or -1. */
  function remembered(d: Driver, level: number, safe: Spot) {
    let best = -1, far = 900;
    drops.forEach((o, k) => {
      const away = Math.hypot(o.x - d.x, o.z - d.z);
      if (away < far && d.known.has(`${stage}:${k}`) && !(match!.p & (1 << k)) && R.levelOf(o.car) > level && Math.hypot(o.x - safe.x, o.z - safe.z) < safe.r) { best = k; far = away; }
    });
    return best;
  }
  /** Looks round as a person would: away from a better car, after a worse one. */
  function lookRound(d: Driver, i: number, safe: Spot) {
    const hard = botLevel(), m = match!, level = R.levelOf(m.v[i]), sight = [100, 200, 270, 330][hard];
    d.scan = [4, 1.6, 0.9, 0.5][hard];
    if (planned || !hard) return;
    const near = Array.from({ length: total() }, (_, n) => n).filter(n => n !== i && alive(n))
      .map(n => ({ n, at: where(n) })).filter(o => o.at && Math.hypot(o.at.x - d.x, o.at.z - d.z) < sight)
      .map(o => ({ x: o.at!.x, z: o.at!.z, level: R.levelOf(m.v[o.n]), far: Math.hypot(o.at!.x - d.x, o.at!.z - d.z) })).sort((a, b) => a.far - b.far);
    const threat = near.find(o => o.level > level);
    if (threat) {
      if (d.goal === 'flee') return;
      // the place in reach that gets furthest from it, without going past it
      let best: Point | null = null, worth = -Infinity;
      for (let n = 0; n < 60; n++) {
        const s = spots[Math.floor(Math.random() * spots.length)], way = Math.hypot(s[0] - d.x, s[1] - d.z);
        if (way < 200 || way > 700 || Math.hypot(s[0] - safe.x, s[1] - safe.z) > safe.r) continue;
        const w = Math.hypot(s[0] - threat.x, s[1] - threat.z) - way * 0.5;
        if (w > worth) { worth = w; best = s; }
      }
      if (best) { planned = true; send(d, i, best, 'flee'); d.scan = 4; }
      return;
    }
    const prey = hard > 1 && d.goal === 'roam' ? near.find(o => o.level < level && Math.hypot(o.x - safe.x, o.z - safe.z) < safe.r) : undefined;
    if (prey) { planned = true; send(d, i, [prey.x, prey.z], 'roam'); d.scan = 4; }
  }
  function think(d: Driver, i: number, zone: ReturnType<typeof R.zoneAt>) {
    if (planned) return;
    planned = true;
    const m = match!, from = (x: number, z: number) => Math.hypot(x - d.x, z - d.z), safe = safeOf(zone);
    if (from(safe.x, safe.z) > safe.r * 0.95) return send(d, i, spotIn({ ...safe, r: safe.r * 0.7 }, d.random), 'roam');
    // back to a better car it has seen and not yet reached
    const k = remembered(d, R.levelOf(m.v[i]), safe);
    if (k >= 0) return send(d, i, [drops[k].x, drops[k].z], 'smoke', k);
    // nobody knows where the smokes are: they drive about and look. A player noticed near by may be gone after.
    const human = m.u.map((_, n) => n).filter(alive)[Math.floor(d.random() * m.u.length)], who = human !== undefined && d.random() < 0.45 ? where(human) : null,
      h = who && from(who.x, who.z) < 350 ? who : null;
    send(d, i, spotIn(h && Math.hypot(h.x - safe.x, h.z - safe.z) < safe.r ? { x: h.x, z: h.z, r: 350 } : safe, d.random), 'roam');
  }
  function drive(d: Driver, i: number, dt: number, zone: ReturnType<typeof R.zoneAt>) {
    const level = R.levelOf(match!.v[i]), waiting = (d.wait -= dt) > 0;
    if (d.order) {
      const o = d.order;
      if (waiting || o.back && d.speed > 4) { R.advance(d, level, dt, o.back || o.goal === 'last' ? 0 : undefined); return; }
      send(d, i, o.to, o.goal);
      if (o.back) d.wait = 1;                            // turning round
      return;
    }
    if (waiting) { d.speed = Math.max(0, d.speed - 8 * dt); return; }
    // the way it is on leads out of the circle: it turns for safety at once
    const safe = safeOf(zone), end = d.path[d.path.length - 1], free = !match!.f && d.pace && d.goal !== 'duel' && d.goal !== 'last';
    if (free && !planned && Math.hypot(end[0] - safe.x, end[1] - safe.z) > safe.r) think(d, i, zone);
    // a smoke is noticed only from as near as a player would see it, and is not forgotten
    if (free) drops.forEach((o, k) => { if (R.levelOf(o.car) > level && Math.hypot(o.x - d.x, o.z - d.z) < SEE) d.known.add(`${stage}:${k}`); });
    if (free && !planned && d.goal === 'roam') {
      const k = remembered(d, level, safe);
      if (k >= 0) { planned = true; send(d, i, [drops[k].x, drops[k].z], 'smoke', k); }
    }
    if (free && (d.scan -= dt) < 0) lookRound(d, i, safe);
    if (R.advance(d, level, dt) || d.goal === 'duel' || d.goal === 'last') return;
    if (d.goal === 'smoke' && d.pace) take(i, d.drop, d);
    d.pace = null;
    think(d, i, zone);
  }
  const announce = (text: string) => { if (!out) say(text); };
  /** Someone has reached a car in the smoke. */
  function take(i: number, k: number, at: { x: number; z: number }) {
    const m = match!, d = drops[k];
    // the smoke a bot set out for may have been replaced by the next stage's on the way
    if (!d || m.p & (1 << k) || Math.hypot(d.x - at.x, d.z - at.z) > R.SMOKE || R.levelOf(d.car) <= R.levelOf(m.v[i])) return;
    m.p |= 1 << k;
    m.v[i] = d.car;
  }
  function knockOut(i: number, by: number) {
    const m = match!;
    if (!alive(i)) return;
    m.o.push(i);
    unscrap(i);
    for (const d of m.d) if (d[0] === i || d[1] === i) {
      duelAge.delete(d);
      // a bot whose duel is over goes its own way again
      for (const k of d.slice(0, 2)) if (k >= m.u.length) Object.assign(drivers[k - m.u.length], { pace: null, goal: 'roam', order: null, wait: 0 });
    }
    m.d = m.d.filter(d => d[0] !== i && d[1] !== i);
    if (by < 0) return;
    // the winner takes the better car, or something a little better than their own
    m.k[by]++;
    const prize = R.levelOf(m.v[i]) > R.levelOf(m.v[by]) ? m.v[i] : R.carOfLevel(R.levelOf(m.v[by]) + 1, Math.random);
    if (by < m.u.length) (m.g ??= {})[by] = prize; else m.v[by] = prize;
    calm[by] = 12;
  }
  /** A player gives up or is lost: whoever they were racing has won that duel. */
  function leave(i: number) {
    const foe = duelOf(i);
    knockOut(i, foe ? (foe[0] === i ? foe[1] : foe[0]) : -1);
  }
  /** Which way somebody is looking, or null if it cannot be told. */
  function heading(i: number): number | null {
    if (i >= match!.u.length) return drivers[i - match!.u.length].yaw;
    if (i === mine) { const r = car.body.rotation(); return Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x)); }
    const p = peerOf(i);
    return p && Math.hypot(p.vx, p.vz) > 2 ? Math.atan2(p.vx, p.vz) : null;
  }
  /** Places that will still be inside the circle `after` s from now: no race may end beyond the wall. */
  function placesWithin(after: number): Point[] {
    const c = R.zoneAt(circles, match!.t + after).now, far = (s: Point) => Math.hypot(s[0] - c.x, s[1] - c.z);
    const inside = spots.filter(s => far(s) < c.r * 0.92);
    return inside.length ? inside : [spots.reduce((a, b) => (far(a) < far(b) ? a : b))];
  }
  /** A place to race to, about equally far for both, and not behind a player's back if it can be helped. */
  function fairPlace(a: number, b: number): { spot: Point; far: [number, number] } | null {
    const A = where(a), B = where(b);
    if (!A || !B) return null;
    const fromA = router!.metresFrom(A.x, A.z), fromB = router!.metresFrom(B.x, B.z), humans = match!.u.length;
    let best: { spot: Point; far: [number, number] } | null = null, worth = Infinity;
    for (const spot of placesWithin(60)) {
      const far: [number, number] = [fromA(...spot), fromB(...spot)];
      let w = Math.abs(far[0] - far[1]) * 1.5 + Math.max(0, 700 - far[0]) + Math.max(0, far[0] - 1400) + Math.random() * 60;
      for (const [i, p] of [[a, A], [b, B]] as const) {
        const yaw = i < humans ? heading(i) : null;
        if (yaw !== null && Math.sin(yaw) * (spot[0] - p.x) + Math.cos(yaw) * (spot[1] - p.z) < 0) w += 80;
      }
      if (w < worth) { worth = w; best = { spot, far }; }
    }
    return best;
  }
  function challenge(a: number, b: number) {
    const m = match!;
    if (a === b || !alive(a) || !alive(b) || duelOf(a) || duelOf(b) || m.f || m.t < 5 || m.t > R.LAST) return;
    const place = fairPlace(a, b);
    if (!place) return;
    const { spot, far } = place;
    unscrap(a); unscrap(b);
    m.d.push([a, b, ...spot]);
    // the time a person needs to understand, and what the bot is nearer by
    [a, b].forEach((i, n) => { if (i >= m.u.length) summon(drivers[i - m.u.length], spot, 'duel', [2.2, 1.2, 0.7, 0.3][botLevel()] + Math.max(0, far[1 - n] - far[n]) / [20, 30, 60, 1e9][botLevel()]); });
  }
  /** How far the nearest player still in the match is. */
  const toPlayers = (x: number, z: number) => Math.min(...match!.u.map((_, n) => {
    const p = alive(n) ? where(n) : null;
    return p ? Math.hypot(p.x - x, p.z - z) : 1e9;
  }));
  /** The last race: a finish about equally far for every player, and for the bots as well. */
  function openLast() {
    const m = match!, zone = R.zoneAt(circles, m.t);
    const humans = m.u.map((_, n) => n).filter(alive).map(where).filter(p => !!p), from = humans.map(p => router!.metresFrom(p.x, p.z));
    if (!from.length) from.push(router!.metresFrom(zone.now.x, zone.now.z));
    const inside = placesWithin(40);
    let best: Point = inside[0], worth = Infinity;
    for (const spot of inside) {
      const far = from.map(f => f(...spot)), long = Math.max(...far), short = Math.min(...far);
      const w = (long - short) * 2 + Math.max(0, 2300 - short) + Math.max(0, long - 3300) + Math.random() * 100;
      if (w < worth) { worth = w; best = spot; }
    }
    m.d = []; duelAge.clear(); scraps = [];
    m.f = [best[0], best[1]];
    lastAt = m.t;
    const left = router!.metresFrom(...best), ours = Math.min(...(humans.length ? humans : [zone.now]).map(p => left(p.x, p.z)));
    const starts = spots.filter(([x, z]) => Math.abs(left(x, z) - ours) < 150 && toPlayers(x, z) > UNSEEN);
    drivers.forEach((d, k) => {
      if (!alive(m.u.length + k)) return;
      // one out of everybody's sight sets off from a place about as far as the players'
      if (Math.abs(left(d.x, d.z) - ours) > 150 && toPlayers(d.x, d.z) > UNSEEN && starts.length) {
        [d.x, d.z] = starts[Math.floor(Math.random() * starts.length)];
        d.pace = null; d.speed = 0;
      }
      // one that is nearer sets off later
      summon(d, best, 'last', 1.5 + Math.max(0, ours - left(d.x, d.z)) / 30);
    });
  }
  function judge(dt: number) {
    const m = match!;
    m.t += dt;
    if (m.w !== undefined) return;
    if (m.t < 0) {
      // nobody finds a bot standing where they have just been put
      if (placed && m.t > 0.3 - R.READY) for (const d of drivers)
        for (let k = 0; k < 20 && toPlayers(d.x, d.z) < 160; k++) [d.x, d.z] = spotIn({ ...circles[0], r: circles[0].r * 0.95 }, Math.random);
      return;
    }
    planned = false;
    const zone = R.zoneAt(circles, m.t), humans = m.u.length;
    if (!m.f && zone.stage !== stage) { m.p = 0; layDrops(zone.stage); }
    drivers.forEach((d, k) => { if (alive(humans + k)) drive(d, humans + k, dt, zone); else if (d.speed) R.advance(d, 1, dt, 0); });
    // the players: smoke, the circle, what they ask for
    for (let i = 0; i < humans; i++) {
      if (!alive(i)) continue;
      const p = where(i), told = i === mine ? asked : peerOf(i)?.blows;
      if (told?.i === m.i && told.q) { leave(i); continue; }
      // a short break in the connection is forgiven
      silent[i] = p ? 0 : silent[i] + dt;
      if (!p) { if (silent[i] > LOST) leave(i); continue; }
      if (m.f) continue;
      const want = told?.i === m.i ? told.t : undefined, smoke = want === undefined ? undefined : drops[want];
      // a little further than the smoke itself: a guest is heard late
      if (smoke && !(m.p & (1 << want!)) && Math.hypot(p.x - smoke.x, p.z - smoke.z) < R.SMOKE * 4) { m.p |= 1 << want!; m.v[i] = smoke.car; }
      if (told?.i === m.i && told.g !== undefined && m.g?.[i] !== undefined) {
        if (told.g) m.v[i] = m.g[i];
        delete m.g[i];
      }
      if (i === mine) asked.t = asked.g = undefined;
      const lost = !duelOf(i) && Math.hypot(p.x - zone.now.x, p.z - zone.now.z) > zone.now.r;
      m.h[i] = Math.max(0, Math.min(100, m.h[i] + (lost ? -100 / R.OUTSIDE : 8) * dt));
      if (m.h[i] <= 0) { knockOut(i, -1); continue; }
      const c = told?.i === m.i ? told.c : undefined, them = c !== undefined && c >= 0 && alive(c) ? where(c) : null;
      if (them && Math.hypot(them.x - p.x, them.z - p.z) < CALL * 1.4) challenge(i, c!);
      if (i === mine) asked.c = undefined;
    }
    calm = calm.map(c => c - dt);
    // duels: the first at the place wins
    for (const d of [...m.d]) {
      if (!m.d.includes(d)) continue;
      const far = [d[0], d[1]].map(i => { const p = where(i); return p ? Math.hypot(p.x - d[2], p.z - d[3]) : 1e9; });
      const age = (duelAge.get(d) ?? 0) + dt;
      duelAge.set(d, age);
      // a bot runs along the middle of the road to the very post, a player only has to pass it
      const here = far.map((f, n) => f < (d[n] < humans ? R.GOAL : R.GOAL * 0.6));
      if (here[0] || here[1] || age > 110) {
        const winner = here[0] !== here[1] ? (here[0] ? 0 : 1) : far[0] <= far[1] ? 0 : 1;
        knockOut(d[1 - winner], d[winner]);
      }
    }
    if (!m.f) {
      const left = total() - m.o.length;
      // bots that meet race each other to a place near by, the loser is out
      for (const s of [...scraps]) {
        if (!scraps.includes(s)) continue;
        s.age += dt;
        const far = [s.a, s.b].map(i => { const d = drivers[i - humans]; return Math.hypot(d.x - s.spot[0], d.z - s.spot[1]); });
        if (far[0] < R.GOAL || far[1] < R.GOAL || s.age > 90) { const a = far[0] <= far[1]; knockOut(a ? s.b : s.a, a ? s.a : s.b); }
      }
      if ((scrapWait -= dt) < 0 && scraps.length < 2 && m.t > 20 && left > R.FEW && left > R.wantedAlive(total(), m.t) - 1) {
        scrapWait = 3;
        const free = drivers.map((d, k) => ({ i: humans + k, d })).filter(o => alive(o.i) && !duelOf(o.i) && !scrapOf(o.i));
        const pair = free.flatMap((a, n) => free.slice(n + 1).map(b => ({ a, b, far: Math.hypot(a.d.x - b.d.x, a.d.z - b.d.z) }))).filter(o => o.far < 250 && (Math.abs(R.levelOf(m.v[o.a.i]) - R.levelOf(m.v[o.b.i])) <= 1 || o.far < 90)).sort((x, y) => x.far - y.far)[0];
        const near = pair && spots.filter(([x, z]) => { const far = Math.hypot(x - pair.a.d.x, z - pair.a.d.z); return far > 300 && far < 700 && Math.hypot(x - safeOf(zone).x, z - safeOf(zone).z) < safeOf(zone).r; });
        if (pair && near!.length) {
          const spot = near![Math.floor(Math.random() * near!.length)];
          scraps.push({ a: pair.a.i, b: pair.b.i, spot, age: 0 });
          summon(pair.a.d, spot, 'duel', 0.8); summon(pair.b.d, spot, 'duel', 0.8);
          scrapWait = 12;
        }
      }
      // and out of everybody's sight, one now and then beats another
      if ((thinned -= dt) < 0 && left > R.wantedAlive(total(), m.t)) {
        thinned = 4 + Math.random() * 5;
        const free = drivers.map((d, k) => ({ i: humans + k, d })).filter(o => alive(o.i) && !duelOf(o.i) && !scrapOf(o.i) && toPlayers(o.d.x, o.d.z) > UNSEEN);
        const pair = free.flatMap((a, n) => free.slice(n + 1).map(b => ({ a: a.i, b: b.i, far: Math.hypot(a.d.x - b.d.x, a.d.z - b.d.z) }))).sort((x, y) => x.far - y.far)[0];
        if (pair) {
          const strong = Math.random() < 0.5 + (R.levelOf(m.v[pair.a]) - R.levelOf(m.v[pair.b])) * 0.12;
          knockOut(strong ? pair.b : pair.a, strong ? pair.a : pair.b);
        }
      }
      // and one that meets a player may call them out
      if ((botCalm -= dt) < 0) {
        botCalm = 1;
        for (let i = 0; i < humans; i++) {
          if (!alive(i) || duelOf(i) || calm[i] > 0) continue;
          const p = where(i), foe = p && drivers.map((d, k) => ({ i: humans + k, far: Math.hypot(d.x - p.x, d.z - p.z) })).filter(o => alive(o.i) && !duelOf(o.i) && o.far < CALL && (!botLevel() || R.levelOf(m.v[o.i]) >= R.levelOf(m.v[i]))).sort((a, b) => a.far - b.far)[0];
          if (foe && Math.random() < [0.05, 0.12, 0.2, 0.3][botLevel()]) { calm[i] = 45; challenge(foe.i, i); botCalm = 6; }
        }
      }
      // the last race: across the map to one point
      if (m.t > 60 && !m.d.length && left <= R.FEW && left > 1 || m.t > R.LAST && (!m.d.length || m.t > R.LAST + 60)) openLast();
    } else {
      const racing = Array.from({ length: total() }, (_, i) => i).filter(alive).map(i => { const p = where(i); return { i, far: p ? Math.hypot(p.x - m.f![0], p.z - m.f![1]) : 1e9 }; }).sort((a, b) => a.far - b.far);
      // nobody has to wait for ever for someone who does not drive
      const here = (racing.find(o => o.far < (o.i < humans ? R.GOAL : R.GOAL * 0.6)) ?? (m.t - lastAt > 240 ? racing[0] : undefined))?.i;
      if (here !== undefined) {
        // the others in the order of what was left to them
        const rest = racing.map(o => o.i).filter(i => i !== here).reverse();
        m.o.push(...rest);
        m.w = here;
      }
    }
    const left = Array.from({ length: total() }, (_, i) => i).filter(alive);
    // one left, or no player at all: watching bots alone is no fun
    if (m.w === undefined && (left.length <= 1 || !left.some(i => i < humans))) m.w = left[0] ?? m.o[m.o.length - 1];
  }

  // ------------------------------------------------------------- results
  function result() {
    const m = match!, gone = m.o.indexOf(mine), place = m.w === mine ? 1 : Math.max(2, total() - gone), won = m.k[mine], sum = R.purse(place, total(), won);
    if (!net) againUntil = performance.now() + 9000;       // as long as it is written on the screen
    const profile = loadProfile();
    if (!profile.cheat) profile.money += sum;
    profile.xp += 200 + Math.max(0, 4 - place) * 150 + won * 60;
    profile.stats.races++;
    if (place === 1) profile.stats.wins++;
    saveProfile(profile);
    options.sound(place === 1 ? 'win' : 'out');
    say(`${place === 1 ? '🏆 ПОБЕДА!' : `Вы выбыли · место ${place} из ${total()}`}<br><small>${m.w !== undefined && m.w !== mine && m.u.length > 1 ? `победитель: ${nameOf(m.w)} · ` : ''}дуэлей выиграно: ${won} · +${money(sum)}${net ? '' : matchMedia('(pointer: coarse)').matches ? ' · ещё раз — в меню ☰' : ' · Enter — ещё раз'}</small>`, 8, true);
  }

  // ------------------------------------------------------------- every frame
  let ticked = 0;
  function interrupted() {
    if (!match) return;
    const id = match.i;
    say('Матч прерван: создатель комнаты вышел', 4, true);
    end();
    net?.report({ y: { i: id, q: 1 } });
  }
  function update(dt: number, move: Move, busy: boolean) {
    if ((noteFor -= dt) <= 0) note.hidden = true;
    if (net && !net.host) {
      const told = net.peers().find(p => p.match), m = told?.match;
      const place = m ? m.u.indexOf(me) : -1;
      if (m && m.i !== seenMatch && m.w === undefined && (place < 0 || m.f || m.o.includes(place))) {
        // come into the room, or out of a race, too late for this one
        seenMatch = m.i;
        say('В комнате идёт вышибала<br><small>вы войдёте в следующую</small>', 5, true);
      } else if (m && m.i !== seenMatch && m.w === undefined && !busy) { enter({ ...m }); boss = told!.nonce; }
      else if (match && m && m.i === match.i) {
        const before = match;
        match = m;
        heard = told!.at;
        if (before.b !== m.b) R.unpack(m.b).forEach((s, k) => {
          const d = drivers[k];
          if (!d) return;
          // the heading comes in steps of ten degrees: the way really covered says it better
          const dx = s.x - d.told[0], dz = s.z - d.told[1], far = Math.hypot(dx, dz), way = Math.atan2(dx, dz);
          if (far > 0.6) {
            d.yaw = far < 30 && Math.cos(way - s.yaw) > 0.9 ? way : s.yaw;
            d.told = [s.x, s.z];
          } else if (s.speed < 2) d.yaw = s.yaw;
          Object.assign(d, { x: s.x, z: s.z, speed: s.speed });
        });
        // a maker who has fallen silent must not send the bots driving off for ever
        else if (performance.now() - told!.at < 600) for (const d of drivers) { d.x += Math.sin(d.yaw) * d.speed * dt; d.z += Math.cos(d.yaw) * d.speed * dt; }
        const k = R.zoneAt(circles, Math.max(0, m.t)).stage;
        if (!m.f && k !== stage) layDrops(k);
        boss = told!.nonce;
        if (match.w === undefined && performance.now() - heard > 30_000) interrupted();
      } else if (match && match.w === undefined && performance.now() - heard > (told || net.peers().some(p => p.nonce === boss) ? 1500 : LOST * 1000)) {
        // the maker has closed the match, or has not been heard for long
        interrupted();
      }
    }
    if (!match) return;
    if (authority()) judge(dt);
    const m = match, p = car.body.translation(), zone = R.zoneAt(circles, Math.max(0, m.t));

    // --- to the chosen place, then the count
    if (!placed && m.t >= -R.READY) {
      placed = true;
      chart.hidden = true;
      const [x, z] = spawn!, near = spots.filter(s => s !== spawn).reduce((a, b) => (Math.hypot(a[0] - x, a[1] - z) < Math.hypot(b[0] - x, b[1] - z) ? a : b));
      wearing = m.v[mine];
      wear(R.ROSTER[wearing]);
      // friends who chose the same place stand one behind the other
      const yaw = Math.atan2(near[0] - x, near[1] - z);
      move(x + Math.sin(yaw) * mine * 8, z + Math.cos(yaw) * mine * 8, yaw);
      say('ВЫШИБАЛА<br><small>ищи фиолетовый дым — там машины лучше · F пересесть, X остаться · догони соперника и посигналь (E) — это вызов на дуэль</small>', 5, true);
    }
    if (m.t < 0 && Math.ceil(-m.t) !== ticked) { ticked = Math.ceil(-m.t); if (ticked <= 3) { options.sound('tick'); say(String(ticked), 1, true); } }
    if (m.t >= 0 && ticked) { ticked = 0; say('ПОЕХАЛИ!', 1.2, true); }
    if (!chart.hidden && (chartIn -= dt) < 0) { chartIn = m.t < 0 ? 0.08 : 0.25; paintChart(); }

    // --- another car won or found
    if (placed && !out && m.v[mine] !== wearing) {
      wearing = m.v[mine];
      const spec = carById(R.ROSTER[wearing]), level = R.levelOf(wearing);
      flare(); options.sound('swap');
      wear(spec.id);
      say(`${spec.name}<br><small style="color:${colourOf(level)}">уровень ${level}</small>`, 2.6, true);
    }

    // --- the wall, the smoke
    wall.visible = !m.f && m.t > -R.READY;
    if (wall.visible) {
      wall.position.set(zone.now.x, terrain.height(p.x, p.z) + 60, zone.now.z);
      wall.scale.set(zone.now.r, 200, zone.now.r);
      wallPicture.repeat.x = Math.round(zone.now.r / 5);
      wallPicture.offset.x = performance.now() / 9000 % 1;
    }
    smokes.forEach((s, k) => {
      const far = Math.hypot(s.position.x - p.x, s.position.z - p.z);
      if (far > 40) refused.delete(k);
      s.visible = !m.f && !(m.p & (1 << k)) && m.t > -R.READY && far < SEE;
      if (!s.visible) return;
      s.children[1].visible = far < CLOSE;
      s.children[0].rotation.y = Math.atan2(p.x - s.position.x, p.z - s.position.z);
      s.children[0].scale.set(1, 1 + Math.sin(performance.now() / 700 + k) * 0.03, 1);
    });

    // --- the bots near by
    const near = drivers.map((d, k) => ({ i: m.u.length + k, d, far: Math.hypot(d.x - p.x, d.z - p.z) })).filter(o => alive(o.i)).sort((a, b) => a.far - b.far);
    const foe = duelOf(mine);
    const farOf = (i: number) => near.find(o => o.i === i)?.far ?? 1e9;
    for (const [i, s] of seen)
      if (!alive(i) && m.w === undefined && (s.gone += dt) > 2.5 || alive(i) && farOf(i) > NEAR * 1.35) hide(i);
    if (!loadingSeen && placed && performance.now() > showAgain) {
      const next = near.slice(0, MOST_SEEN).find(o => o.far < NEAR && seen.get(o.i)?.car !== m.v[o.i]);
      // a place is made only for one clearly nearer, or two would keep changing with each other
      const last = next && !seen.has(next.i) && seen.size >= MOST_SEEN ? [...seen.keys()].sort((a, b) => farOf(b) - farOf(a))[0] : -1;
      if (next && (last < 0 || farOf(last) > next.far + 50)) {
        if (last >= 0) hide(last);
        void show(next.i);
      }
    }
    for (const [i, s] of seen) {
      pose(s, drivers[i - m.u.length], dt);
      const level = R.levelOf(m.v[i]), text = nameOf(i), far = Math.hypot(s.position.x - p.x, s.position.z - p.z);
      if (text + level !== s.tagText) { s.tagText = text + level; s.tag.material.map?.dispose(); s.tag.material.map = tagOf(text, level); s.tag.material.needsUpdate = true; }
      const big = 3.2;
      s.state.h = s.gone ? 1 : 0;
      s.model.root.visible = !s.gone || Math.floor(performance.now() / 110) % 3 > 0;
      s.tag.visible = far < CLOSE * 1.6 && !s.gone;
      s.tag.position.copy(s.model.root.position).y += 1.9 + big * 0.16;
      s.tag.scale.set(big, big / 4, 1);
    }

    // --- news of others
    while (shownOut < m.o.length) {
      const i = m.o[shownOut++];
      if (i !== mine && !out && m.w === undefined) announce(`${nameOf(i)} выбывает · осталось ${total() - m.o.length}`);
    }

    // --- a duel or the last race: where to
    const key = m.f ? `f${m.f}` : foe ? `d${foe}` : '';
    if (key !== duelKey) {
      const was = duelKey;
      duelKey = key; route = null; routeIn = 0;
      if (m.f && !out) { flare(); options.sound('call'); say(`ФИНАЛ<br><small>осталось ${total() - m.o.length} · первый у жёлтого столба побеждает</small>`, 4, true); }
      else if (foe) {
        options.sound('call');
        const them = foe[0] === mine ? foe[1] : foe[0];
        say(`ДУЭЛЬ<br><small>${foe[0] === mine ? 'вы вызвали' : 'вас вызвал'} ${nameOf(them)} · уровень ${R.levelOf(m.v[them])} · первый у столба остаётся</small>`, 3.5, true);
      } else if (was && !out && alive(mine) && m.w === undefined) { options.sound('win'); }
    }
    const goal: Point | null = m.f ? [m.f[0], m.f[1]] : foe ? [foe[2], foe[3]] : null;
    flag.visible = !!goal && !out;
    if (goal) {
      flag.position.set(goal[0], terrain.roadHeight(goal[0], goal[1]) - 1, goal[1]);
      if ((routeIn -= dt) < 0) {
        routeIn = 0.5;
        if (route) { const [k, off] = closest(route, p.x, p.z, 0, 80); if (off < 35) route = route.slice(Math.min(k, route.length - 2)); else route = null; }
        route ??= router!.path(p.x, p.z, goal[0], goal[1]);
      }
    }

    // --- whom one may call out
    const callable = !out && !foe && !m.f && m.t > 5 && m.w === undefined
      ? others().filter(i => !duelOf(i)).map(i => { const o = where(i); return { i, far: o ? Math.hypot(o.x - p.x, o.z - p.z) : 1e9 }; }).filter(o => o.far < CALL).sort((a, b) => a.far - b.far)[0] : undefined;
    callTo = callable?.i ?? -1;
    call.hidden = !callable;
    if (callable) {
      const theirs = R.levelOf(m.v[callable.i]), ours = R.levelOf(m.v[mine]);
      const html = `<kbd>E</kbd> вызвать на дуэль: ${nameOf(callable.i)} · ур. ${theirs} <span style="color:${theirs > ours + 1 ? '#ff6b6b' : theirs > ours ? '#ffd23f' : '#6dea7a'}">${theirs > ours + 1 ? 'опасно' : theirs > ours ? 'сильнее' : 'по силам'}</span>`;
      if (html !== callHtml) call.innerHTML = callHtml = html;
    }

    // --- change cars or stay
    const prize = m.g?.[mine];
    const smoke = prize === undefined && !m.f ? drops.findIndex((d, k) => !(m.p & (1 << k)) && !refused.has(k) && Math.hypot(d.x - p.x, d.z - p.z) < R.SMOKE * 1.8) : -1;
    const car2 = prize ?? (smoke >= 0 ? drops[smoke].car : undefined);
    swap.hidden = out || m.t < 0 || car2 === undefined;
    const key2 = swap.hidden ? '' : `${prize === undefined ? smoke : 'prize'}:${car2}`;
    if (key2 !== offered) {
      offered = key2;
      if (key2) {
        const level2 = R.levelOf(car2!);
        swap.querySelector('span')!.innerHTML = `${prize === undefined ? 'В дыму' : 'Трофей'}: ${carById(R.ROSTER[car2!]).name} <span style="color:${colourOf(level2)}">ур. ${level2}</span> · у вас ур. ${R.levelOf(m.v[mine])}`;
      }
    }

    // --- the figures
    const lost = !out && m.t > 0 && !foe && !m.f && Math.hypot(p.x - zone.now.x, p.z - zone.now.z) > zone.now.r;
    hurt.style.opacity = lost ? '1' : '0';
    const patient = m.h[mine] ?? 0;
    patience.hidden = out || patient >= 99.5;
    (patience.firstChild as HTMLElement).style.width = `${patient}%`;
    const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const level = R.levelOf(m.v[mine]);
    let clock = m.t < 0 ? 'приготовьтесь' : zone.closing ? `круг сжимается · ${mmss(zone.left)}` : zone.next.r < zone.now.r ? `круг сожмётся через ${mmss(zone.left)}` : `финал через ${mmss(zone.left)}`;
    if (goal && !out) {
      const mineFar = Math.round(Math.hypot(goal[0] - p.x, goal[1] - p.z) / 10) * 10;
      const rivals = (m.f ? others() : foe!.slice(0, 2).filter(i => i !== mine)).map(i => where(i)).filter(Boolean).map(o => Math.hypot(goal[0] - o!.x, goal[1] - o!.z));
      const theirs = Math.round(Math.min(...rivals, 9990) / 10) * 10;
      clock = `<span style="color:${mineFar <= theirs ? '#6dea7a' : '#ff6b6b'}">вам ${mineFar} м · сопернику ${theirs} м</span>`;
    }
    const html = (out ? '<span>Вы наблюдаете</span>' : `<span class="lv" style="background:${colourOf(level)}">УР. ${level}</span>`)
      + `<span>в игре <b>${total() - m.o.length}</b></span><span>дуэли ${m.k[mine]}</span><span>${lost ? '<b style="color:#ff5277">ВЕРНИТЕСЬ В КРУГ</b>' : clock}</span>`;
    panel.hidden = m.t < -R.READY;
    if (html !== panelHtml) panel.innerHTML = panelHtml = html;

    // --- our end of it
    const watching = out;
    if (!out && (!alive(mine) || m.w !== undefined)) {
      out = true;
      car.ghost = 1e9;
      if (!paid) { paid = true; result(); }
    }
    if (m.w !== undefined) {
      if (!over && watching && m.w !== mine && m.u.length > 1) say(`Победитель: ${nameOf(m.w)}`, 5, true);
      over += dt;
      if (over > (m.w === mine || !net ? 7 : 6)) return end();
    }
    if (net) {
      if (net.host) net.report({ m: R.told(m, drivers), y: undefined });
      else net.report({ y: asked });
      if (!net.host && asked.c !== undefined && duelOf(mine)) asked = { i: m.i };
    }
  }

  /** Yes or no to the car now on offer. */
  function answer(yes: boolean) {
    if (!match || out || !offered) return;
    const [from] = offered.split(':');
    if (from === 'prize') asked = { i: match.i, g: yes ? 1 : 0 };
    else if (yes) asked = { i: match.i, t: Number(from) };
    else { refused.add(Number(from)); return; }
    if (!authority()) setTimeout(() => { if (match) asked = { i: match.i }; }, 1200);
  }
  const callOut = () => {
    if (!match || callTo < 0 || out) return;
    asked = { i: match.i, c: callTo };
    // a guest's wish is repeated until the maker has heard it, but not for ever
    if (!authority()) setTimeout(() => { if (match) asked = { i: match.i }; }, 1200);
  };
  call.onclick = () => { call.blur(); callOut(); };

  return {
    start, update, callOut, answer,
    set wearer(f: typeof wear) { wear = f; },
    get active() { return !!match; },
    /** A single-player match has just been decided: Enter plays another. */
    get again() { return (!match || out) && performance.now() < againUntil; },
    get holding() { return !!match && match.t < 0; },
    /** The way to the end of a duel or of the last race. */
    get route() { return out ? null : route; },
    toggleMap() { if (match && match.t >= -R.READY) { chart.hidden = !chart.hidden; chartIn = 0; } },
    closeMap() { const open = !!match && match.t >= -R.READY && !chart.hidden; if (open) chart.hidden = true; return open; },
    /** Leaving by one's own will: the others are told. */
    quit() {
      if (!match) return;
      const guest = net && !net.host, id = match.i;
      end();
      note.hidden = true;
      againUntil = 0;
      if (guest) net!.report({ y: { i: id, q: 1 } });
    },
    /** Back onto the nearest road. */
    reset(move: Move) {
      if (!match || match.t < 0) return;
      const p = car.body.translation();
      const near = [...spots].sort((a, b) => Math.hypot(a[0] - p.x, a[1] - p.z) - Math.hypot(b[0] - p.x, b[1] - p.z));
      const [x, z] = near[0], to = route?.[Math.min(4, route.length - 1)] ?? near[1];
      move(x, z, Math.atan2(to[0] - x, to[1] - z));
      if (out) car.ghost = 1e9;
    },
    /** For the little map: the circle, the next one, those near by and the cars in the smoke. */
    get map() {
      const m = match;
      if (!m || m.t < -R.READY) return null;
      const zone = R.zoneAt(circles, Math.max(0, m.t)), p = car.body.translation();
      return { zone: zone.now, next: zone.closing ? zone.next : null, off: !!m.f,
        foes: others().map(where).filter(o => o && Math.hypot(o.x - p.x, o.z - p.z) < 700).map(o => [o!.x, o!.z] as [number, number]),
        goods: [] };
    },
    /** For tests from the console. */
    get match() { return match; }, get drops() { return drops; }, get drivers() { return drivers; }, get seen() { return seen; },
  };
}
export type Royale = ReturnType<typeof createRoyale>;
