// Takes the finished video from the browser and writes it here. Local only; stops after one file.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'POST') return res.end();
  const name = req.url.includes('webm') ? 'OpenRoad-trailer.webm' : 'OpenRoad-trailer.mp4';
  const parts = [];
  req.on('data', d => parts.push(d));
  req.on('end', () => {
    writeFileSync(new URL(`../${name}`, import.meta.url), Buffer.concat(parts));
    res.end('ok');
    console.log('saved', name);
    process.exit(0);
  });
}).listen(5199, '127.0.0.1');
