// `npm run host`: the built game plus multiplayer rooms for everybody on the same network.
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';
import { roomsApi, addresses } from './rooms.ts';

const root = resolve(import.meta.dirname, '../dist');
const port = Number(process.env.PORT ?? 8080);
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary' };

createServer((req, res) => {
  if (roomsApi(req, res)) return;
  try {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw new Error('not found');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, '0.0.0.0', () => {
  console.log(`\nOpen Road: http://localhost:${port}`);
  for (const a of addresses()) console.log(`Для друзей в вашей сети или хотспоте: http://${a}:${port}`);
  console.log('Окно не закрывайте, пока играете.');
});
