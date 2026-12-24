// Tag («Догонялки») for a room of friends. The rules come first, as plain figures; the screen part is below.
// The maker of the room keeps the score (Party); everybody else reads it from the maker's usual messages.
import * as THREE from 'three';
import type { Vehicle } from './vehicle.ts';
import type { createNet } from './net.ts';
import type { TagBots } from './partyBots.ts';
import type { Terrain } from './terrain.ts';
import type { Arena } from './minimap.ts';
import type { MapWorld } from './menus.ts';
import type { Point } from './races.ts';
import { carById } from './cars.ts';
import { saveProfile, type Profile } from './profile.ts';
import { closest, resample } from './route.ts';

// ================================================================= the rules

/** What the maker says about the game going on. Short names: it travels inside a room message. */
export interface Party {
  i: number;              // which game
  t: number;              // s since the start, below 0 before it; once decided (e) s since then
  u: number[];            // the seats: room numbers of the players, 0 = left
  v: number[];            // by seat: s of being «вода»
  o: number[];            // where everybody gathers: road, point of it
  c?: number;             // the seat that is «вода»
  e?: number;             // 1 when it is decided
}
/** What a player says: they have left game i. */
export interface News { i: number; q: number; }
/** The books of the maker: the exact figures behind the message, and what nobody else needs. */
export interface Book {
  party: Party; clock: number; exact: number[]; safe: number; outside: number[]; missing: number[];
  kept: Map<number, number>;                                // times of those who left, should they come back
}
/** A car as a flat box. */
export interface Box { x: number; y: number; z: number; fx: number; fz: number; hw: number; hl: number; }
/** One person of the room as the maker sees them now. */
export interface Guest { nonce: number; fresh: boolean; quit: boolean; busy: boolean; x: number; z: number; body: Box | null; }

const BOT = 10000;                                       // as in net.ts, which cannot be read without a page
/** A place to be set down on. */
export interface Spot { x: number; z: number; yaw: number; }
export const SEATS = 8, READY = 3, INTRO = 4, SHOW = 9;     // s: ready on the line, the message before, the result after
export const LENGTH = 180;
export const PROTECT = 4, HEAD_START = 6;                   // s nobody can be caught: after a catch, at the start
export const FIELD = 420, ASTRAY = 5;                       // m of the circle, s one may be outside it
const GONE = 5;                                             // s of silence before a seat is empty
const REACH = 0.8;                                          // m between two cars that still count as touching

const tenth = (n: number) => Math.round(n * 10) / 10;

export function openBook(id: number, origin: number[]): Book {
  return { party: { i: id, t: -(INTRO + READY), u: [], v: [], o: origin }, clock: -(INTRO + READY), exact: [], safe: HEAD_START, outside: [], missing: [], kept: new Map() };
}
function write(b: Book) {
  b.party.t = tenth(b.clock);
  for (let k = 0; k < b.exact.length; k++) b.party.v[k] = tenth(b.exact[k]);
}
export function seatsTaken(p: Party) { let n = 0; for (const u of p.u) if (u) n++; return n; }
/** The seats still taken, the shortest time first. */
export const ranking = (p: Party) => p.u.map((_, k) => k).filter(k => p.u[k]).sort((a, b) => p.v[a] - p.v[b] || a - b);

/** Gives a newcomer a seat; -1 when there is none. */
export function join(b: Book, nonce: number) {
  const p = b.party, k = p.u.length < SEATS ? p.u.length : p.u.indexOf(0);
  if (k < 0) return -1;
  // coming late must not be a way to win: one begins with the longest time of the others
  let late = b.kept.get(nonce) ?? 0;
  if (b.clock > 0) for (let i = 0; i < p.u.length; i++) if (p.u[i]) late = Math.max(late, b.exact[i]);
  p.u[k] = nonce;
  b.exact[k] = late;
  b.outside[k] = b.missing[k] = 0;
  return k;
}
/** Somebody has left; if they were «вода», the one who has been it least takes over. */
export function leave(b: Book, seat: number) {
  const p = b.party;
  b.kept.set(p.u[seat], b.exact[seat]);
  p.u[seat] = 0;
  if (p.c !== seat) return;
  p.c = undefined;
  const next = ranking(p)[0];
  if (next !== undefined) pass(b, next);
}
export function pass(b: Book, seat: number) {
  b.party.c = seat;
  b.safe = PROTECT;
  b.outside[seat] = 0;
}

/** Whether two cars touch, or nearly: what the maker sees of the others is a little late. */
export function touching(a: Box, b: Box, reach = REACH) {
  if (Math.abs(a.y - b.y) > 1.6) return false;
  const dx = b.x - a.x, dz = b.z - a.z;
  for (let i = 0; i < 4; i++) {
    const o = i < 2 ? a : b, ax = i % 2 ? o.fz : o.fx, az = i % 2 ? -o.fx : o.fz;
    const ra = a.hl * Math.abs(a.fx * ax + a.fz * az) + a.hw * Math.abs(a.fz * ax - a.fx * az);
    const rb = b.hl * Math.abs(b.fx * ax + b.fz * az) + b.hw * Math.abs(b.fz * ax - b.fx * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb + reach) return false;
  }
  return true;
}

function guestOf(guests: Guest[], count: number, nonce: number) {
  for (let i = 0; i < count; i++) if (guests[i].nonce === nonce) return guests[i];
  return null;
}
/** One step of the maker's books; `centre` is the middle of the circle. False when nobody is left to play with. */
export function judge(b: Book, guests: Guest[], count: number, dt: number, centre: Point | null, random = Math.random) {
  const p = b.party;
  b.clock += dt;
  if (p.e) { p.t = tenth(b.clock); return true; }        // the result stays as it was, whoever goes
  for (let k = 0; k < p.u.length; k++) {
    if (!p.u[k]) continue;
    const g = guestOf(guests, count, p.u[k]);
    if (g && (g.quit || g.busy)) leave(b, k);
    else if (g?.fresh) b.missing[k] = 0;
    else if ((b.missing[k] += dt) > GONE) leave(b, k);
  }
  for (let i = 0; i < count; i++) {
    const g = guests[i];
    if (g.fresh && !g.quit && !g.busy && !p.u.includes(g.nonce)) join(b, g.nonce);
  }
  write(b);
  if (seatsTaken(p) < 2) return false;
  if (b.clock < 0) return true;
  if (p.c === undefined) {
    let nth = Math.floor(random() * seatsTaken(p));
    p.c = p.u.findIndex(u => u && nth-- === 0);
  }
  b.exact[p.c] += Math.min(dt, b.clock);
  b.safe -= dt;
  const it = guestOf(guests, count, p.u[p.c]);
  for (let k = 0; k < p.u.length; k++) {
    const g = p.u[k] && k !== p.c ? guestOf(guests, count, p.u[k]) : null;
    if (!g) continue;
    // whoever runs away from the circle is «вода» themselves
    b.outside[k] = centre && Math.hypot(g.x - centre[0], g.z - centre[1]) > FIELD ? b.outside[k] + dt : 0;
    if (b.outside[k] > ASTRAY || b.safe <= 0 && it?.body && g.body && touching(it.body, g.body)) { pass(b, k); break; }
  }
  write(b);
  if (b.clock >= LENGTH) { p.e = 1; b.clock = p.t = 0; }
  return true;
}

// ================================================================= the screen

const SILENCE = 5000;            // ms without a word from the maker

export function createParty(scene: THREE.Scene, car: Vehicle, net: ReturnType<typeof createNet>, roads: MapWorld['roads'],
  options: { profile(): Profile; close(): void; move(x: number, z: number, yaw: number): void; sound(what: 'swap' | 'call' | 'win' | 'out' | 'tick'): void },
  bots: TagBots) {
  const me = net.nonce;
  let book: Book | null = null;                             // the maker's
  let told: Party | null = null, clock = 0, seat = -1;      // what everybody plays by
  let left = 0, offered = 0, heard = 0, speaker: object | null = null, racing = false;
  let game = 0, placed = false, paid = false, went = false, ticked = 99, it = -1, spent = 0;
  const guests: Guest[] = Array.from({ length: SEATS }, () => ({ nonce: 0, fresh: false, quit: false, busy: false, x: 0, z: 0, body: null }));

  // --- places on roads: the same on every computer, as the roads of the map are ---
  let lines: Point[][] | null = null;
  const ROWS = SEATS / 2 + 1;
  const roadLines = () => lines ??= roads.filter(r => r.color !== '#4aa8ff').map(r => resample(r.points as Point[], 12, 1e6)).filter(l => l.length > ROWS * 2 + 2);
  function originNear(x: number, z: number): number[] {
    let best = [0, ROWS], far = Infinity;
    roadLines().forEach((l, r) => {
      const [i, off] = closest(l, x, z, ROWS, l.length - ROWS);
      if (off < far) { far = off; best = [r, i]; }
    });
    return best;
  }
  const centreOf = (o: number[]): Point | null => roadLines()[o[0]]?.[o[1]] ?? null;
  /** Two abreast on the road, those with later seats behind. */
  function spotOf(o: number[], k: number): Spot {
    const line = roadLines()[o[0]], at = Math.max(0, o[1] - (k >> 1));
    const [x, z] = line[at], [nx, nz] = line[at + 1], yaw = Math.atan2(nx - x, nz - z), side = k % 2 ? -2.2 : 2.2;
    return { x: x + Math.cos(yaw) * side, z: z - Math.sin(yaw) * side, yaw };
  }
  function place(o: number[], k: number) {
    const s = spotOf(o, k);
    options.move(s.x, s.z, s.yaw);
    car.ghost = 2;
  }

  // --- what is written on the screen ---
  const style = document.createElement('style');
  style.textContent = `#party{display:flex;flex-direction:column;align-items:center;gap:4px;max-width:100%;padding:5px 14px;background:#07131bd9;border-bottom:3px solid #ff9d1c;font:italic 800 14px system-ui;font-variant-numeric:tabular-nums}
#party[hidden],#party-note[hidden]{display:none}#party>div{display:flex;flex-wrap:wrap;justify-content:center;align-items:baseline;gap:4px 12px}
#party b{font-size:21px}#party i{padding:1px 8px;border-radius:5px;background:#ffffff1c;white-space:nowrap}#party i.me{background:#1b6fd1}#party i.it{background:#e06a00}
#party-note{font:italic 900 34px system-ui;color:#ffd23f;text-shadow:0 2px 10px #000,0 0 3px #000;pointer-events:none}#party-note small{display:block;font-size:16px;color:#fff}
@media (pointer:coarse){#party{font-size:11px;padding:3px 10px}#party b{font-size:15px}#party-note{font-size:21px}#party-note small{font-size:12px}}`;
  document.head.append(style);
  const panel = document.createElement('div'), note = document.createElement('div');
  panel.id = 'party'; note.id = 'party-note'; panel.hidden = note.hidden = true;
  document.getElementById('top')!.append(panel, note);
  let noteFor = 0, panelHtml = '', panelIn = 0;
  const say = (text: string, seconds: number) => { note.innerHTML = text; note.hidden = false; noteFor = seconds; };
  const nameOf = (k: number) => {
    const u = told?.u[k] ?? 0;
    return k === seat ? 'Вы' : u >= BOT ? `Бот ${u - BOT + 1}` : `Игрок ${k + 1}`;
  };
  const peerIn = (k: number) => {
    const nonce = told?.u[k];
    if (nonce) for (const o of net.everyone.values()) if (o.state.u === nonce) return o;
    return null;
  };

  // --- the buttons of the pause menu ---
  const button = (text: string, act: () => void) => {
    const b = document.createElement('button');
    b.textContent = text; b.hidden = true;
    b.onclick = () => { document.getElementById('btn-resume')!.click(); act(); };
    return b;
  };
  const tagButton = button('Догонялки с друзьями (3 минуты)', () => start());
  const goButton = button('', () => { if (book) stop('Игра закончена'); else if (told) quit(); else comeBack(); });
  document.getElementById('btn-royale')!.after(tagButton, goButton);
  function paintButtons() {
    tagButton.hidden = !net.host || !!book;
    const text = book ? 'Закончить догонялки для всех' : told ? 'Выйти из догонялок' : offered && offered === left ? 'Вернуться в догонялки' : '';
    goButton.hidden = !text;
    if (text && goButton.textContent !== text) goButton.textContent = text;
  }

  // --- the sign over whoever is «вода», made when first needed ---
  let badge: THREE.Sprite | null = null;
  function sign() {
    if (badge) return badge;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 128;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#e06a00'; g.strokeStyle = '#fff'; g.lineWidth = 6;
    g.beginPath(); g.roundRect(16, 8, 224, 74, 18); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(104, 84); g.lineTo(152, 84); g.lineTo(128, 122); g.closePath(); g.fill();
    g.fillStyle = '#fff'; g.font = 'italic 900 50px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ВОДА', 126, 48);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    badge = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
    badge.renderOrder = 6;
    scene.add(badge);
    return badge;
  }

  // --- begin and end ---
  function start() {
    if (book || !net.host) return;
    if (racing) return say('Сначала закончите гонку', 3);
    if (!net.friends) return say('В комнате пока никого<small>дайте друзьям код комнаты — он в меню</small>', 4);
    const p = car.body.translation();
    book = openBook(1 + Math.floor(Math.random() * 99999), originNear(p.x, p.z));
    net.report({ a: book.party });
    spent = 0;
    // bots make up the company: a few, and never more than there are seats
    const humans = net.friends + 1, origin = book.party.o;
    void bots.make(Math.max(0, Math.min(SEATS - humans, Math.max(2, 6 - humans))), options.profile().car, i => spotOf(origin, humans + i));
  }
  function clear(text = '') {
    told = null; seat = -1; game = 0;
    panel.hidden = note.hidden = true;
    if (badge) badge.visible = false;
    if (text) say(text, 4);
  }
  /** The maker ends the game for everybody. */
  function stop(text = '') {
    book = null;
    bots.clear();
    net.report({ a: undefined });
    clear(text);
    paintButtons();
  }
  function quit() {
    left = offered = told!.i;
    net.report({ b: { i: left, q: 1 } });
    clear('Вы вышли из игры<small>вернуться можно через меню</small>');
    paintButtons();
  }
  function comeBack() { left = 0; net.report({ b: undefined }); }

  /** The maker: who is here now. */
  function gather() {
    const now = performance.now(), mine = guests[0], p = car.body.translation();
    mine.nonce = me; mine.fresh = true; mine.x = p.x; mine.z = p.z;
    mine.body = car.solid.read() && !car.ghost ? car.solid : null;
    let count = 1;
    for (const o of net.everyone.values()) {
      const s = o.state;
      if (s.u === undefined || count === guests.length) continue;
      const g = guests[count++], at = o.model?.root.position;
      g.nonce = s.u;
      g.fresh = now - o.at < 1000;
      g.quit = s.b?.i === book!.party.i;
      g.busy = !!s.r && !s.f;                              // still in a race
      g.x = at?.x ?? s.p[0]; g.z = at?.z ?? s.p[2];
      g.body = g.fresh && o.solid.read() ? o.solid : null;
    }
    return count;
  }
  /** A guest: what the maker says now. */
  function listen(busy: boolean) {
    const now = performance.now();
    for (const o of net.everyone.values()) {
      const a = o.state.a;
      if (!a || now - o.at > SILENCE) continue;
      offered = a.i;
      if (busy) { if (told) clear(); return; }
      if (a.i === left) return;
      told = a; heard = now; speaker = o;
      clock = a.t + Math.min(0.5, (now - o.at) / 1000);
      return;
    }
    offered = 0;
    if (!told) { if (left) comeBack(); return; }
    // still in the room but silent about the game: ended on purpose
    for (const o of net.everyone.values()) if (o === speaker && now - o.at < 1000) return clear(told.e ? '' : 'Создатель комнаты закончил игру');
    if (now - heard > SILENCE) clear('Игра прервана: создатель комнаты вышел');
  }

  function play() {
    const p = told!;
    seat = p.u.indexOf(me);
    if (p.i !== game) {
      game = p.i;
      placed = paid = went = false; ticked = 99; it = -1;
      options.sound('call');
      if (!p.e) say(`ДОГОНЯЛКИ<small>вода касается машиной — водит другой · меньше всех водил — победил</small><small>сейчас все соберутся вместе${book ? '' : ' · не хотите играть — выход в меню'}</small>`, 4);
    }
    if (p.e) { if (!paid) { paid = true; result(p); } return; }
    if (seat < 0) return;
    if (!placed && clock >= -READY) { placed = true; options.close(); place(p.o, seat); }
    const count = Math.ceil(-clock);
    if (count > 0 && count <= READY && count !== ticked) { ticked = count; options.sound('tick'); say(String(count), 1); }
    if (clock >= 0 && !went) { went = true; say('ПОЕХАЛИ!', 1.2); }
    if (p.c !== undefined && p.c !== it) {
      it = p.c;
      options.sound('swap');
      if (it === seat) say('ВЫ — ВОДА!<small>догоните кого-нибудь и коснитесь</small>', 3);
      else say(`<small>Вода — ${nameOf(it)}. Уезжайте!</small>`, 2.5);
    }
  }
  function result(p: Party) {
    const first = ranking(p)[0], won = first === seat;
    if (seat >= 0) {
      const profile = options.profile();
      profile.xp += won ? 150 : 60;                          // a little experience and no money: this is for fun
      saveProfile(profile);
    }
    options.sound(won ? 'win' : 'out');
    say(`🏆 ${won ? 'ВЫ ПОБЕДИЛИ!' : `ПОБЕДИТЕЛЬ — ${nameOf(first).toUpperCase()}`}<small>водил меньше всех: ${Math.round(p.v[first])} с</small>`, SHOW - 1);
  }
  function paintPanel(x: number, z: number) {
    const p = told!, rest = Math.max(0, Math.ceil(clock < 0 ? -clock : LENGTH - clock));
    let head = `<b>${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')}</b>`;
    if (p.e) head = '<span>Догонялки: итог</span>';
    else if (clock < 0) head = `<span>Догонялки · старт через ${rest}</span>`;
    else if (p.c !== undefined) {
      const centre = centreOf(p.o), them = peerIn(p.c);
      if (p.c === seat) head += '<i class="it">ВЫ ВОДА — догоняйте!</i>';
      else if (centre && Math.hypot(x - centre[0], z - centre[1]) > FIELD) head += '<span style="color:#ff5277">ВЕРНИТЕСЬ В КРУГ, иначе станете водой</span>';
      else head += `<span>вода: ${nameOf(p.c)}${them ? ` (${carById(them.state.c).name})` : ''}</span>`;
    }
    const table = ranking(p).map((k, n) => `<i class="${k === p.c && !p.e ? 'it' : k === seat ? 'me' : ''}">${n + 1}. ${nameOf(k)} ${Math.round(p.v[k])} с</i>`).join('');
    const html = `<div>${head}</div><div>${table}</div>`;
    panel.hidden = false;
    if (html !== panelHtml) panel.innerHTML = panelHtml = html;
  }

  // --- for the little map: filled anew in place, never built again ---
  const zone = { x: 0, z: 0, r: FIELD }, itSpot = { x: 0, z: 0, colour: '#ff9d1c' };
  const spots: [number, number][] = Array.from({ length: SEATS }, () => [0, 0]);
  const arena: Arena = { zone, next: zone, off: false, foes: [], goods: [] };
  function paintArena() {
    const p = told!, centre = centreOf(p.o);
    if (centre) { zone.x = centre[0]; zone.z = centre[1]; }
    let n = 0;
    arena.goods.length = 0;
    for (const o of net.everyone.values()) {
      const s = p.u.indexOf(o.state.u ?? -1), at = o.model?.root.position;
      if (s < 0 || n === spots.length) continue;
      const px = at?.x ?? o.state.p[0], pz = at?.z ?? o.state.p[2];
      if (s === p.c) { itSpot.x = px; itSpot.z = pz; arena.goods[0] = itSpot; continue; }
      spots[n][0] = px; spots[n][1] = pz;
      arena.foes[n] = spots[n++];
    }
    arena.foes.length = n;
  }

  return {
    /** Once a frame; `busy` during a race or the battle royale. The books are kept 20 times a second. */
    update(dt: number, x: number, z: number, busy: boolean) {
      if (noteFor > 0 && (noteFor -= dt) <= 0) note.hidden = true;
      spent += dt;
      // the maker drives the bots; a seat's place is that of whoever sits in it
      if (book) bots.update(dt, book.party, book.clock, centreOf(book.party.o), k => {
        const u = book!.party.u[k];
        if (u === me) return car.body.translation();
        for (const o of net.everyone.values()) if (o.state.u === u) return o.model?.root.position ?? { x: o.state.p[0], z: o.state.p[2] };
        return null;
      });
      if (told) {
        clock += dt;
        const c = told.e ? undefined : told.c;
        const at = c === undefined ? null : c === seat ? car.body.translation() : peerIn(c)?.model?.root.position;
        if (at) {
          const s = sign(), big = Math.max(2.4, Math.min(20, Math.hypot(at.x - x, at.z - z) * 0.08));
          s.scale.set(big, big / 2, 1);
          s.position.set(at.x, at.y + 1.7 + big * 0.25, at.z);
          s.visible = true;
        } else if (badge) badge.visible = false;
      }
      if (spent < (told || book ? 0.05 : 0.4)) return;
      const step = spent;
      spent = 0;
      racing = busy;
      if (book) {
        if (busy) return stop();                             // the maker has begun a race or the battle royale
        if (!judge(book, guests, gather(), step, centreOf(book.party.o))) return stop('Играть больше не с кем');
        if (book.party.e && book.clock > SHOW) return stop();
        told = book.party; clock = book.clock;
      } else listen(busy);
      paintButtons();
      if (!told) return;
      play();
      paintArena();
      if ((panelIn -= step) <= 0) { panelIn = 0.2; paintPanel(x, z); }
    },
    get active() { return !!told; },
    /** Everybody stands still while the start is counted. */
    get holding() { return !!told && !told.e && seat >= 0 && clock < 0 && clock >= -READY; },
    get map() { return told ? arena : null; },
    /** Back onto the nearest road instead of the far main one; false when no game is on. */
    reset() {
      if (!told || told.e || seat < 0) return false;
      const p = car.body.translation();
      place(originNear(p.x, p.z), 0);
      return true;
    },
    /** For tests from the console. */
    start, stop, quit, comeBack, get told() { return told; }, get seat() { return seat; }, get book() { return book; },
  };
}
