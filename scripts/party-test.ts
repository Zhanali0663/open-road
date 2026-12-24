// The rules of tag in a room, and the size of the room message. Run: node scripts/party-test.ts
import { openBook, judge, touching, ranking, LENGTH, type Guest, type Box, type Book } from '../src/party.ts';

let bad = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok ' : 'BAD', what); if (!ok) bad++; };
const box = (x: number, z: number): Box => ({ x, y: 0, z, fx: 0, fz: 1, hw: 1, hl: 2.2 });
const guest = (nonce: number, x: number): Guest => ({ nonce, fresh: true, quit: false, busy: false, x, z: 0, body: box(x, 0) });
const to = (g: Guest, x: number) => { g.x = x; g.body = box(x, 0); };
const run = (b: Book, g: Guest[], s: number, count = g.length) => { let ok = true; for (let i = 0; i < Math.round(s * 20); i++) ok = judge(b, g, count, 0.05, [0, 0], () => 0) && ok; return ok; };

check(touching(box(0, 0), box(2.5, 0)) && !touching(box(0, 0), box(3.2, 0)) && !touching(box(0, 0), box(0, 6)), 'touching');

const g = [guest(11, 0), guest(12, 20), guest(13, 40)], b = openBook(1, [0, 9]), p = b.party;
run(b, g, 7.1);
check(p.c === 0 && p.u.length === 3, 'three seats, «вода» drawn');
to(g[1], 2); run(b, g, 3);
check(p.c === 0, 'nobody is caught during the head start');
run(b, g, 4);
check(p.c === 1, 'a touch passes it on');
run(b, g, 2);
check(p.c === 1, 'protected after a catch');
to(g[1], 20); run(b, g, 4);
check(p.c === 1, 'no touch, no change');
to(g[2], 600); run(b, g, 6);
check(p.c === 2, 'outside the circle for too long');
to(g[2], 40);
g.push(guest(14, 60)); run(b, g, 0.1);
check(p.u[3] === 14 && p.v[3] >= Math.max(...p.v.slice(0, 3)) - 0.2, 'a late one begins with the longest time');
g[2].quit = true; run(b, g, 0.1);
check(p.u[2] === 0 && p.c === 0, 'the leaver is replaced by the one with the shortest time');
g[2].quit = false; run(b, g, 0.1);
check(p.u.includes(13), 'and may come back');
run(b, g, 6, 3);
check(!p.u.includes(14), 'a silent one loses the seat');
run(b, g, LENGTH, 3);
check(p.e === 1, 'decided after three minutes');
const total = p.v.filter((_, k) => p.u[k]).reduce((a, c) => a + c, 0), won = ranking(p)[0];
check(total > 0 && p.v[won] === Math.min(...p.v.filter((_, k) => p.u[k])), 'the shortest time wins');
check(!run(openBook(2, [0, 9]), [guest(1, 0)], 0.1), 'alone there is no game');

// the longest message there can be, with what may still be left in it from a race and a battle royale
const n = 9999, message = { g: 'race-with-a-long-name', r: 'race-with-a-long-name', n: 99, d: 9999, f: 999.123456789012, u: n, x: { o: Array(7).fill(n), e: 99.9 }, y: { i: 1e6, q: 1 },
  a: { i: 99999, t: 179.9, u: Array(8).fill(n), v: Array(8).fill(179.9), o: [99, 9999], c: 7, e: 1 },
  h: 1, k: 16777215, i: 9999999, c: 'granturismo', p: [-2999.99, -99.99, -2999.99], q: [-0.123, -0.123, -0.123, -0.123], v: [-99.99, -99.99, -99.99], s: -0.99 };
const length = JSON.stringify(message).length;
check(length < 600, `the longest message: ${length} of 600`);
if (bad) process.exit(1);
