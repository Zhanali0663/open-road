// Multiplayer rooms: a tiny relay. It only passes each player's car position to the others in the same room.
// Updates arrive as POSTs and leave as server-sent events, so no extra library is needed.
import { randomBytes, randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface Player { id: number; key: string; host: boolean; out: ServerResponse; state: string | null; }
interface Room { players: Map<string, Player>; next: number; touched: number; host: string; used: boolean; }
const rooms = new Map<string, Room>();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';      // nothing that reads like something else
const MAX_PLAYERS = 8, MAX_ROOMS = 100, IDLE = 30 * 60_000;
const MAX_STATE = 2000;     // the maker of a match tells of every driver in one message

const send = (p: Player, data: string) => p.out.write(`data: ${data}\n\n`);
function reply(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Addresses under which others on the same Wi-Fi or hotspot can open the game. */
export const addresses = () => Object.values(networkInterfaces()).flatMap(list => list ?? [])
  .filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
  .map(a => a.address).sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));

const NEAR = /^(https:\/\/app\.local|http:\/\/(localhost|(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+)(:\d+)?)$/;

/** Asks every address of the networks this computer is on who has the room with this code. */
async function find(code: string): Promise<string | null> {
  if (!/^[A-Z0-9]{5}$/.test(code)) return null;
  const targets = addresses().flatMap(a => Array.from({ length: 254 }, (_, i) => a.replace(/\d+$/, String(i + 1))))
    .flatMap(ip => [`${ip}:8080`, `${ip}:5173`]);
  for (let from = 0; from < targets.length; from += 128) {
    const found = await Promise.any(targets.slice(from, from + 128).map(async at => {
      const answer = await fetch(`http://${at}/api/room?room=${code}`, { signal: AbortSignal.timeout(900) });
      if (!answer.ok || !('players' in await answer.json() as object)) throw new Error('no');
      return at;
    })).catch(() => null);
    if (found) return found;
  }
  return null;
}

/** Handles the /api/ requests; false for anything else. */
export function roomsApi(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/api/')) return false;
  const code = (url.searchParams.get('room') ?? '').toUpperCase(), room = rooms.get(code);
  // the phone app, and the game opened from another computer of this network, ask from another address
  const origin = req.headers.origin ?? '';
  if (NEAR.test(origin)) res.setHeader('access-control-allow-origin', origin);
  for (const [c, r] of rooms) if (!r.players.size && Date.now() - r.touched > (r.used ? IDLE : IDLE / 10)) rooms.delete(c);

  if (url.pathname === '/api/find') {
    find(code).then(host => reply(res, host ? 200 : 404, host ? { host } : {}), () => reply(res, 404, {}));
  } else if (url.pathname === '/api/info') {
    // the port is the one this request came in on
    reply(res, 200, { addresses: addresses().map(a => `${a}:${req.socket.localPort}`) });
  } else if (url.pathname === '/api/create' && req.method === 'POST') {
    if (rooms.size >= MAX_ROOMS) { reply(res, 503, { error: 'full' }); return true; }
    let fresh = '';
    do fresh = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(fresh));
    const host = randomBytes(12).toString('hex');       // only whoever made the room gets this
    rooms.set(fresh, { players: new Map(), next: 1, touched: Date.now(), host, used: false });
    reply(res, 200, { room: fresh, host });
  } else if (!room) reply(res, 404, { error: 'no room' });
  else if (url.pathname === '/api/room') reply(res, 200, { players: room.players.size });
  else if (url.pathname === '/api/events') {
    if (room.players.size >= MAX_PLAYERS) { reply(res, 503, { error: 'full' }); return true; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    const me: Player = { id: room.next++, key: randomBytes(12).toString('hex'),
      host: url.searchParams.get('host') === room.host, out: res, state: null };
    send(me, JSON.stringify({ key: me.key, host: me.host }));
    for (const p of room.players.values()) if (p.state) send(me, `{"id":${p.id},"state":${p.state}}`);
    room.players.set(me.key, me);
    room.used = true;
    const beat = setInterval(() => res.write(': \n\n'), 15_000);
    res.on('close', () => {
      clearInterval(beat);
      room.players.delete(me.key);
      room.touched = Date.now();
      for (const p of room.players.values()) send(p, `{"left":${me.id}}`);
    });
  } else if (url.pathname === '/api/state' && req.method === 'POST') {
    const me = room.players.get(url.searchParams.get('key') ?? '');
    let body = '';
    req.on('data', d => { body += d; if (body.length > MAX_STATE) req.destroy(); });
    req.on('end', () => {
      if (!me) return reply(res, 410, { error: 'gone' });
      try { me.state = JSON.stringify(JSON.parse(body)); } catch { return reply(res, 400, { error: 'bad' }); }
      for (const p of room.players.values()) if (p !== me) send(p, `{"id":${me.id},"state":${me.state}}`);
      res.writeHead(204).end();
    });
  } else if (url.pathname === '/api/start' && req.method === 'POST') {
    // a shared race: only the maker of the room, and only with everybody standing in its start ring
    const me = room.players.get(url.searchParams.get('key') ?? ''), race = url.searchParams.get('race') ?? '';
    const all = [...room.players.values()];
    if (!me?.host) reply(res, 403, { error: 'not host' });
    else if (!race || !all.every(p => p.state && JSON.parse(p.state).g === race)) reply(res, 409, { error: 'not ready' });
    else {
      const racers = all.map(p => p.id);
      all.forEach((p, slot) => send(p, JSON.stringify({ start: race, slot, racers })));
      res.writeHead(204).end();
    }
  } else reply(res, 404, { error: 'unknown' });
  return true;
}
