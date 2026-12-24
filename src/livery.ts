// What makes one car out of a body: its paint and, for rally cars, the wing, lamps and numbers.
import * as THREE from 'three';

/** Changes the painted panels of a body picture to another colour, keeping shading and black trim. */
export async function repaint(texture: THREE.Texture, color: number) {
  const image = texture.image as ImageBitmap;
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(image, 0, 0);
  const data = c.getImageData(0, 0, canvas.width, canvas.height), px = data.data;
  // the paint is the colour that covers the most of the picture (near-black corners aside)
  const counts = new Map<number, number[]>();
  for (let i = 0; i < px.length; i += 16) {
    if (px[i] + px[i + 1] + px[i + 2] < 45) continue;
    const key = (px[i] >> 4) * 256 + (px[i + 1] >> 4) * 16 + (px[i + 2] >> 4);
    const s = counts.get(key) ?? [0, 0, 0, 0];
    s[0]++; s[1] += px[i]; s[2] += px[i + 1]; s[3] += px[i + 2];
    counts.set(key, s);
  }
  // colourful areas count for more: black trim and grey underside must not pass for paint
  const chroma = (r: number, g: number, b: number) => (Math.max(r, g, b) - Math.min(r, g, b)) / (Math.max(r, g, b) || 1);
  const weight = (s: number[]) => s[0] * (0.08 + chroma(s[1], s[2], s[3]) ** 2);
  const top = [...counts.values()].sort((a, b) => weight(b) - weight(a))[0];
  if (!top) return;
  const [r, g, b] = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
  const norm = r * r + g * g + b * b, strong = Math.max(r, g, b);
  const hue = (r: number, g: number, b: number) => {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b) || 1;
    return (max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 % 360;
  };
  const colourful = chroma(r, g, b) > 0.35, own = hue(r, g, b);
  const to = [color >> 16 & 255, color >> 8 & 255, color & 255];
  for (let i = 0; i < px.length; i += 4) {
    let k: number;                                                 // how light this spot of paint is
    if (colourful) {
      // every shade of the paint's own hue
      const turn = Math.abs(hue(px[i], px[i + 1], px[i + 2]) - own);
      if (Math.min(turn, 360 - turn) > 22 || chroma(px[i], px[i + 1], px[i + 2]) < 0.3 || px[i] + px[i + 1] + px[i + 2] < 30) continue;
      k = Math.max(px[i], px[i + 1], px[i + 2]) / strong;
    } else {
      k = (px[i] * r + px[i + 1] * g + px[i + 2] * b) / norm;
      if (k < 0.3 || k > 2.6) continue;
      if (Math.hypot(px[i] - k * r, px[i + 1] - k * g, px[i + 2] - k * b) > 0.13 * k * strong + 6) continue;
    }
    const shade = Math.min(1.5, k);
    for (let n = 0; n < 3; n++) px[i + n] = Math.min(255, to[n] * shade + Math.max(0, k - 1.5) * 90);
  }
  c.putImageData(data, 0, 0);
  texture.image = await createImageBitmap(canvas);
  image.close();
  texture.needsUpdate = true;
}

/** Rear wing, roof scoop, extra lamps and door numbers, placed by feeling for the body's surface. */
export function rallyKit(body: THREE.Mesh[], number: number, plain: THREE.Material): THREE.Mesh[] {
  const probes = body.map(m => { const p = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); p.matrixAutoUpdate = false; p.matrixWorld.copy(m.matrixWorld); return p; });
  const size = new THREE.Box3();
  for (const m of body) { m.geometry.computeBoundingBox(); size.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld)); }
  const ray = new THREE.Raycaster();
  const touch = (from: THREE.Vector3, dir: THREE.Vector3) => { ray.set(from, dir); return ray.intersectObjects(probes, false)[0]?.point; };
  const height = (z: number, x = 0) => touch(new THREE.Vector3(x, 6, z), new THREE.Vector3(0, -1, 0))?.y ?? size.max.y * 0.6;

  const parts: THREE.Mesh[] = [];
  const add = (g: THREE.BufferGeometry, color: number, x: number, y: number, z: number, material = plain) => {
    g.translate(x, y, z);
    if (material === plain) {
      g.deleteAttribute('uv');
      const n = g.attributes.position.count, colors = new Float32Array(n * 3), c = new THREE.Color(color);
      for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    parts.push(new THREE.Mesh(g, material));
  };
  const black = 0x101114, lamp = 0xfff3c4;

  const tail = size.min.z + 0.28, deck = height(tail, 0.4), wide = size.max.x * 1.7, up = 0.28;
  add(new THREE.BoxGeometry(wide, 0.04, 0.32), black, 0, deck + up, tail - 0.05);
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.05, up, 0.1), black, side * 0.45, deck + up / 2, tail);
    add(new THREE.BoxGeometry(0.03, 0.14, 0.36), black, side * wide / 2, deck + up, tail - 0.05);
  }
  // the highest point along the middle is the roof
  let roofZ = 0, roof = 0;
  for (let z = size.min.z; z < size.max.z; z += 0.2) { const y = height(z); if (y > roof + 0.02) { roof = y; roofZ = z; } }
  add(new THREE.BoxGeometry(0.34, 0.1, 0.38), black, 0, roof + 0.04, roofZ + 0.1);

  const nose = touch(new THREE.Vector3(0.25, 0.55, 6), new THREE.Vector3(0, 0, -1))?.z ?? size.max.z - 0.1;
  for (const x of [-0.42, -0.15, 0.15, 0.42]) {
    add(new THREE.CylinderGeometry(0.1, 0.1, 0.09, 10).rotateX(Math.PI / 2), black, x, 0.6, nose + 0.04);
    add(new THREE.CircleGeometry(0.075, 10), lamp, x, 0.6, nose + 0.091);
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff'; c.fillRect(8, 8, 112, 112);
  c.fillStyle = '#111'; c.font = '900 76px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(number), 64, 68);
  const picture = new THREE.CanvasTexture(canvas);
  picture.colorSpace = THREE.SRGBColorSpace;
  const sticker = new THREE.MeshStandardMaterial({ map: picture, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4 });
  for (const side of [-1, 1]) {
    const x = touch(new THREE.Vector3(side * 6, 0.62, -0.05), new THREE.Vector3(-side, 0, 0))?.x ?? side * size.max.x;
    add(new THREE.PlaneGeometry(0.42, 0.42).rotateY(side * Math.PI / 2), 0, x + side * 0.015, 0.62, -0.05, sticker);
  }
  return parts;
}
