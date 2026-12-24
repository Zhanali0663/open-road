// Wall pictures drawn in code: colour, gloss (for window reflections) and relief.
import * as THREE from 'three';
import { random } from './terrain.ts';

import type { Style } from './town.ts';

export const TILE = 4;                   // windows across and up in one picture

interface Look { wall: string; frame: string; kind: 'brick' | 'plaster' | 'panel' | 'glass' | 'metal' | 'shop' | 'log' | 'stone' | 'barn'; }
const LOOKS: Record<Style, Look> = {
  brick: { wall: '#8d4b36', frame: '#e8e2d6', kind: 'brick' },
  sandbrick: { wall: '#b58d60', frame: '#4a3b2c', kind: 'brick' },
  cream: { wall: '#d9cbab', frame: '#f4f0e6', kind: 'plaster' },
  blue: { wall: '#8ea3ad', frame: '#f4f0e6', kind: 'plaster' },
  panel: { wall: '#a7a69f', frame: '#5c6066', kind: 'panel' },
  glass: { wall: '#3a4652', frame: '#b9c2ca', kind: 'glass' },
  metal: { wall: '#7d8a8f', frame: '#3c4448', kind: 'metal' },
  shop: { wall: '#4b4640', frame: '#22262a', kind: 'shop' },
  wood: { wall: '#8a5a32', frame: '#e9dcc0', kind: 'log' },
  stone: { wall: '#8f8a80', frame: '#3f4a3a', kind: 'stone' },
  white: { wall: '#eceae4', frame: '#2f3437', kind: 'plaster' },
  barn: { wall: '#9e2f25', frame: '#f0ece2', kind: 'barn' },
  yellow: { wall: '#d9a94a', frame: '#f7f2e4', kind: 'plaster' },
  green: { wall: '#7c9a78', frame: '#f4f0e6', kind: 'plaster' },
};

interface Pictures { color: HTMLCanvasElement; gloss: HTMLCanvasElement; height: HTMLCanvasElement; }

function draw(style: Style, size: number): Pictures {
  const look = LOOKS[style];
  const make = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const color = make(), gloss = make(), height = make();
  const C = color.getContext('2d')!, G = gloss.getContext('2d')!, H = height.getContext('2d')!;
  const rnd = random(style.length * 97 + style.charCodeAt(0));
  const u = size / 512;                       // drawing units of a 512 picture
  C.scale(u, u); G.scale(u, u); H.scale(u, u);
  // gloss map: green = roughness, blue = metalness
  const rough = (r: number, m: number) => `rgb(0,${r * 255 | 0},${m * 255 | 0})`;
  const grey = (v: number) => `rgb(${v},${v},${v})`;
  C.fillStyle = look.wall; C.fillRect(0, 0, 512, 512);
  G.fillStyle = rough(0.92, 0); G.fillRect(0, 0, 512, 512);
  H.fillStyle = grey(128); H.fillRect(0, 0, 512, 512);

  if (look.kind === 'brick') {
    for (let row = 0; row < 64; row++)
      for (let x = (row % 2) * -10; x < 512; x += 20) {
        C.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,230,200'},${rnd() * 0.22})`;
        C.fillRect(x + 1, row * 8 + 1, 18, 6);
        H.fillStyle = grey(150); H.fillRect(x + 1, row * 8 + 1, 18, 6);
      }
  } else if (look.kind === 'log') {
    for (let y = 0; y < 512; y += 26) {
      C.fillStyle = 'rgba(0,0,0,.4)'; C.fillRect(0, y, 512, 4);
      C.fillStyle = 'rgba(255,220,170,.16)'; C.fillRect(0, y + 8, 512, 7);
      H.fillStyle = grey(60); H.fillRect(0, y, 512, 6);
    }
  } else if (look.kind === 'stone') {
    for (let row = 0; row < 22; row++)
      for (let x = -rnd() * 30; x < 512;) {
        const w = 22 + rnd() * 30;
        C.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,240,220'},${rnd() * 0.3})`; C.fillRect(x + 2, row * 24 + 2, w - 3, 21);
        C.fillStyle = 'rgba(0,0,0,.3)'; C.fillRect(x, row * 24, w, 2); C.fillRect(x, row * 24, 2, 24);
        x += w;
      }
  } else if (look.kind === 'barn') {
    for (let x = 0; x < 512; x += 24) { C.fillStyle = 'rgba(0,0,0,.3)'; C.fillRect(x, 0, 3, 512); H.fillStyle = grey(70); H.fillRect(x, 0, 4, 512); }
  } else if (look.kind === 'metal') {
    for (let x = 0; x < 512; x += 16) {
      C.fillStyle = 'rgba(0,0,0,.22)'; C.fillRect(x, 0, 5, 512);
      H.fillStyle = grey(90); H.fillRect(x, 0, 6, 512);
    }
    G.fillStyle = rough(0.5, 0.5); G.fillRect(0, 0, 512, 512);
  }
  // grain and weather stains
  for (let i = 0; i < 2600; i++) {
    C.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${rnd() * 0.09})`;
    C.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 4, 1 + rnd() * 4);
  }
  for (let i = 0; i < 40; i++) {
    C.fillStyle = `rgba(30,25,20,${rnd() * 0.08})`;
    C.fillRect(rnd() * 512, rnd() * 512, 3 + rnd() * 9, 30 + rnd() * 110);
  }

  const cell = 512 / TILE;
  const glass = (x: number, y: number, w: number, h: number) => {
    const sky = C.createLinearGradient(x, y, x + w * 0.4, y + h);
    const lit = rnd();
    sky.addColorStop(0, lit < 0.12 ? '#d9b879' : '#5d7a93');
    sky.addColorStop(1, lit < 0.12 ? '#8a6a3c' : '#17222d');
    C.fillStyle = sky; C.fillRect(x, y, w, h);
    if (rnd() < 0.45) {                                        // curtain or blind
      C.fillStyle = `rgba(${200 + rnd() * 40 | 0},${190 + rnd() * 30 | 0},170,.55)`;
      C.fillRect(x, y, rnd() < 0.5 ? w * 0.35 : w, rnd() < 0.5 ? h : h * 0.3);
    }
    G.fillStyle = rough(0.07, 0.85); G.fillRect(x, y, w, h);
    H.fillStyle = grey(40); H.fillRect(x, y, w, h);
  };
  for (let i = 0; i < TILE; i++)
    for (let j = 0; j < TILE; j++) {
      const x = i * cell, y = j * cell;
      if (look.kind === 'glass') {
        glass(x + 3, y + 3, cell - 6, cell * 0.74);
        C.fillStyle = look.frame; C.fillRect(x, y, 3, cell); C.fillRect(x, y + cell * 0.77, cell, 3);
        continue;
      }
      if (look.kind === 'metal') {
        if (j === 1 && i % 2 === 0) glass(x + 20, y + 40, cell - 40, 34);
        continue;
      }
      if (look.kind === 'barn') {                             // braced doors instead of windows
        if (i % 2) continue;
        C.strokeStyle = look.frame; C.lineWidth = 6;
        C.strokeRect(x + 26, y + 30, cell - 52, cell - 32);
        C.beginPath(); C.moveTo(x + 26, y + 30); C.lineTo(x + cell - 26, y + cell - 2); C.moveTo(x + cell - 26, y + 30); C.lineTo(x + 26, y + cell - 2); C.stroke();
        continue;
      }
      if (look.kind === 'panel') {
        C.fillStyle = 'rgba(0,0,0,.35)'; C.fillRect(x, y, cell, 2); C.fillRect(x, y, 2, cell);
        H.fillStyle = grey(60); H.fillRect(x, y, cell, 4); H.fillRect(x, y, 4, cell);
      }
      const shop = look.kind === 'shop';
      const wx = x + (shop ? 8 : 34), wy = y + (shop ? 34 : 24);
      const ww = cell - (shop ? 16 : 68), wh = cell - (shop ? 42 : 52);
      C.fillStyle = look.frame; C.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
      H.fillStyle = grey(210); H.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
      glass(wx, wy, ww, wh);
      C.fillStyle = look.frame; C.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      if (!shop) { C.fillRect(wx, wy + wh * 0.35, ww, 3); C.fillStyle = 'rgba(0,0,0,.35)'; C.fillRect(wx - 6, wy + wh + 8, ww + 12, 5); }
      if (shop) {                                              // sign board
        C.fillStyle = ['#b8322a', '#1f6f54', '#224f8f', '#c98a14'][(i + j) % 4];
        C.fillRect(x + 4, y + 4, cell - 8, 24);
        C.fillStyle = '#fff'; C.font = 'bold 17px system-ui, sans-serif'; C.textAlign = 'center';
        C.fillText(['КОФЕ', 'АПТЕКА', 'ХЛЕБ', 'ЦВЕТЫ'][(i + j) % 4], x + cell / 2, y + 22);
      }
    }
  return { color, gloss, height };
}

function normalFrom(height: HTMLCanvasElement) {
  const S = height.width;
  const src = height.getContext('2d')!.getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas');
  out.width = out.height = S;
  const ctx = out.getContext('2d')!, img = ctx.createImageData(S, S);
  const h = (x: number, y: number) => src[(((y + S) % S) * S + (x + S) % S) * 4] / 255;
  const n = new THREE.Vector3();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      n.set((h(x - 1, y) - h(x + 1, y)) * 3, (h(x, y + 1) - h(x, y - 1)) * 3, 1).normalize();
      img.data.set([(n.x + 1) * 127.5, (n.y + 1) * 127.5, (n.z + 1) * 127.5, 255], (y * S + x) * 4);
    }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Weak devices get a small colour picture only; strong ones add reflections and relief. */
export function facadeMaterial(style: Style, simple: boolean, size: number, anisotropy: number) {
  const p = draw(style, size);
  const texture = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  if (simple) return new THREE.MeshLambertMaterial({ map: texture(p.color, true) });
  const gloss = texture(p.gloss, false);
  return new THREE.MeshStandardMaterial({
    map: texture(p.color, true), roughnessMap: gloss, metalnessMap: gloss, roughness: 1, metalness: 1,
    normalMap: texture(normalFrom(p.height), false), envMapIntensity: 1.25,
  });
}
