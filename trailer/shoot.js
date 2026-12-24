// Films the trailer from the running game: every frame is drawn by the game itself, then titled.
const G = window.game, { car, camera, pipeline, renderer, terrain } = G;
const W = 1280, H = 720, FPS = 30;
const V = camera.position.constructor;
const { PAD } = await import('/src/terrain.ts');
G.game.profile.paint ??= {};
Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
renderer.setAnimationLoop(null);
renderer.setPixelRatio(W / innerWidth); pipeline.resize();
const draw = pipeline.render;
pipeline.render = () => {};
let clock = performance.now();
const held = new Set();
const keys = (...want) => {
  for (const k of [...held]) if (!want.includes(k)) { dispatchEvent(new KeyboardEvent('keyup', { code: k })); held.delete(k); }
  for (const k of want) if (!held.has(k)) { dispatchEvent(new KeyboardEvent('keydown', { code: k })); held.add(k); }
};
const step = dt => { clock += dt * 1000; G.frame(clock); };
const at = () => { const p = car.body.translation(); return new V(p.x, p.y, p.z); };
const nose = () => new V(0, 0, 1).applyQuaternion(car.body.rotation());
function place(x, z, yaw, speed = 0) {
  keys();
  car.reset(new V(x, terrain.roadHeight(x, z) + 0.7, z), yaw);
  for (let i = 0; i < 20; i++) step(1 / 60);
  car.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
  step(1 / 60);
}
// keeps the car on a line of points by tapping the steering keys, as a player would
const follow = path => {
  let i = 0;
  return () => {
    const p = at(), f = nose();
    while (i < path.length - 8 && Math.hypot(path[i][0] - p.x, path[i][1] - p.z) > Math.hypot(path[i + 1][0] - p.x, path[i + 1][1] - p.z)) i++;
    const [tx, tz] = path[Math.min(path.length - 1, i + 6)];
    const turn = Math.atan2(f.z * (tx - p.x) - f.x * (tz - p.z), f.x * (tx - p.x) + f.z * (tz - p.z));
    keys('KeyW', ...(turn > 0.06 ? ['KeyA'] : turn < -0.06 ? ['KeyD'] : []));
  };
};

// timers and toBlob crawl in a background page; a message to ourselves does not
const nap = (ms = 0) => new Promise(done => {
  const until = performance.now() + ms, ch = new MessageChannel();
  ch.port1.onmessage = () => performance.now() < until ? ch.port2.postMessage(0) : done();
  ch.port2.postMessage(0);
});
const out = document.createElement('canvas');
out.width = W; out.height = H;
const c = out.getContext('2d');
const frames = [];
const ease = t => t * t * (3 - 2 * t);
function title(text, t, size = 110, y = H / 2, sub = '') {
  const k = Math.min(1, t * 5), gone = Math.max(0, (t - 0.85) / 0.15);
  c.save();
  c.globalAlpha = k * (1 - gone);
  c.translate(W / 2, y);
  c.scale(1 + (1 - ease(k)) * 0.7 + t * 0.06, 1 + (1 - ease(k)) * 0.7 + t * 0.06);
  c.transform(1, 0, -0.16, 1, 0, 0);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `900 italic ${size}px "Arial Black", system-ui`;
  c.fillStyle = '#ff2d6f'; c.fillText(text, 7, 5);
  c.fillStyle = '#fff'; c.fillText(text, 0, 0);
  if (sub) { c.font = '800 30px system-ui'; c.fillStyle = '#ffd23f'; c.fillText(sub, 0, size * 0.75); }
  c.restore();
}
async function grab(cam, i, n, overlay) {
  const t = i / n, car3 = at(), shot = cam(t, car3, nose());
  camera.position.copy(shot.from);
  camera.position.y = Math.max(camera.position.y, terrain.height(camera.position.x, camera.position.z) + 0.3);
  camera.lookAt(shot.to);
  if (shot.roll) camera.rotateZ(shot.roll);
  camera.fov = shot.fov ?? 55; camera.updateProjectionMatrix();
  draw(Math.abs(car.speed));
  // a punch in on every cut
  const punch = 1 + Math.max(0, 1 - i / 6) * 0.09;
  c.drawImage(renderer.domElement, -W * (punch - 1) / 2, -H * (punch - 1) / 2, W * punch, H * punch);
  // warm light, cool shadows and dark edges
  c.globalCompositeOperation = 'soft-light';
  const grade = c.createLinearGradient(0, 0, 0, H);
  grade.addColorStop(0, '#2a5bd7'); grade.addColorStop(1, '#ff7a2a');
  c.globalAlpha = 0.45; c.fillStyle = grade; c.fillRect(0, 0, W, H);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  const v = c.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 1.05);
  v.addColorStop(0, '#0000'); v.addColorStop(1, '#000b');
  c.fillStyle = v; c.fillRect(0, 0, W, H);
  overlay?.(t);
  if (i < 4) { c.fillStyle = `rgba(255,255,255,${0.8 - i * 0.2})`; c.fillRect(0, 0, W, H); }
  c.fillStyle = '#000'; c.fillRect(0, 0, W, 66); c.fillRect(0, H - 66, W, 66);
  const data = atob(out.toDataURL('image/jpeg', 0.9).split(',')[1]), bytes = new Uint8Array(data.length);
  for (let k = 0; k < data.length; k++) bytes[k] = data.charCodeAt(k);
  frames.push(new Blob([bytes], { type: 'image/jpeg' }));
  window.shot = frames.length;
}
async function scene(seconds, { drive, cam, slow = 1, overlay }) {
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) {
    drive?.(i, n);
    step(slow / FPS);
    await grab(cam, i, n, overlay);
    await nap();
  }
}
const side = f => new V(f.z, 0, -f.x);
const rig = (p, f, ahead, left, up) => p.clone().addScaledVector(f, ahead).addScaledVector(side(f), left).add(new V(0, up, 0));

export async function film() {
  // 1: the city, from above the start gate down to the car
  place(0, -70, 0);
  await scene(2, {
    cam: (t, p, f) => ({ from: rig(p, f, 34 - 26 * ease(t), 14 - 10 * ease(t), 24 - 22 * ease(t)), to: rig(p, f, 0, 0, 1 + 5 * (1 - t)), fov: 58 }),
    overlay: t => { c.fillStyle = `rgba(0,0,0,${Math.max(0, 1 - t * 3)})`; c.fillRect(0, 0, W, H); title('ГОРОД НЕ СПИТ', t, 86); },
  });
  // 2: flat out down the main street, camera by the front wheel
  place(0, -80, 0, 16);
  await scene(2.5, {
    drive: () => keys('KeyW'),
    cam: (t, p, f) => ({ from: rig(p, f, 3.6 - 6 * t, 2.1, 0.15), to: rig(p, f, 0.5, 0, 0.35), fov: 72 + 10 * t, roll: 0.07 }),
    overlay: t => title('ЖМИ НА ГАЗ', t, 92, H - 170),
  });
  // 3: drift in slow motion
  place(PAD.x, PAD.z - 30, 0, 24);
  keys('KeyW', 'KeyA', 'Space');
  for (let i = 0; i < 22; i++) step(1 / 60);
  await scene(2.5, {
    slow: 0.55,
    drive: i => keys('KeyW', 'KeyA', ...(i < 8 ? ['Space'] : [])),
    cam: (t, p) => { const a = 0.6 + t * 2.2; return { from: new V(p.x + Math.sin(a) * 7.5, p.y + 1.1 + t, p.z + Math.cos(a) * 7.5), to: p.clone().add(new V(0, 0.2, 0)), fov: 52, roll: -0.05 }; },
    overlay: t => title('ДРИФТ', t, 150, 190),
  });
  // 4: a real race off the line
  const race = G.game.races.find(r => r.id === 's-highway');
  keys();
  car.reset(new V(race.gates[0].x, terrain.roadHeight(race.gates[0].x, race.gates[0].z) + 0.7, race.gates[0].z), race.gates[0].yaw);
  for (let i = 0; i < 10; i++) step(1 / 60);
  G.game.key('Enter');
  // the throttle is held through the countdown; filming starts the moment the field moves off
  for (let i = 0; i < 2500 && !(i > 100 && Math.abs(car.speed) > 3); i++) { keys('KeyW'); step(1 / 60); await nap(10); }
  await scene(2.5, {
    drive: () => keys('KeyW'),
    cam: (t, p, f) => ({ from: rig(p, f, 12 - 3 * t, -5 + 2 * t, 2.6), to: rig(p, f, -3, 0, 0.5), fov: 66 }),
    overlay: t => title('ОБГОНИ ВСЕХ', t, 100, H - 170),
  });
  G.game.leave(); G.game.closeWindow();
  // 5: over the big ramp
  place(PAD.x - 50, PAD.z - 62, 0, 25);
  for (let i = 0; i < 40; i++) { keys('KeyW'); step(1 / 60); }
  await scene(2, {
    slow: 0.6,
    drive: () => keys('KeyW'),
    cam: (t, p) => ({ from: new V(PAD.x - 38, terrain.height(PAD.x - 50, PAD.z - 20) + 0.8, PAD.z - 12), to: p.clone(), fov: 48 }),
    overlay: t => title('ЛЕТИ', t, 150, 190),
  });
  // 6: straight through the crates
  place(PAD.x - 28, PAD.z - 24, 0, 21);
  for (let i = 0; i < 30; i++) { keys('KeyW'); step(1 / 60); }
  await scene(1, {
    slow: 0.45,
    drive: () => keys('KeyW'),
    cam: (t, p) => ({ from: new V(PAD.x - 21, terrain.height(PAD.x - 28, PAD.z) + 1, PAD.z + 9), to: new V(PAD.x - 28, p.y + 0.4, PAD.z - 1), fov: 56, roll: 0.09 }),
    overlay: t => title('ЛОМАЙ', t, 130, 180),
  });
  // 7: the name, around a car spinning its wheels
  place(PAD.x, PAD.z + 40, 2.4, 9);
  await scene(2.5, {
    slow: 0.7,
    drive: () => keys('KeyW', 'KeyA'),
    cam: (t, p) => { const a = 2 + t * 1.1; return { from: new V(p.x + Math.sin(a) * (8 + 3 * t), p.y + 1.3 + 2 * t, p.z + Math.cos(a) * (8 + 3 * t)), to: p.clone().add(new V(0, 1.4, 0)), fov: 52 }; },
    overlay: t => {
      c.fillStyle = `rgba(0,0,0,${Math.min(0.45, t)})`; c.fillRect(0, 0, W, H);
      title('OPEN ROAD', Math.min(t * 0.8, 0.8), 160, H / 2 - 30, '36 ГОНОК · ОТКРЫТЫЙ МИР · ИГРА С ДРУЗЬЯМИ');
      c.fillStyle = `rgba(0,0,0,${Math.max(0, (t - 0.9) * 10)})`; c.fillRect(0, 0, W, H);
    },
  });
  keys();
  return frames.length;
}

/** 15 s of music made here: nothing borrowed from anybody. */
async function music() {
  const a = new OfflineAudioContext(2, 44100 * 15, 44100);
  const master = a.createDynamicsCompressor();
  master.threshold.value = -12; master.ratio.value = 6; master.connect(a.destination);
  const tone = (type, from, to, t, len, vol, cut) => {
    const o = a.createOscillator(), g = a.createGain(), f = a.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    f.type = 'lowpass'; f.frequency.value = cut ?? 12000;
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + len + 0.05);
  };
  const noise = a.createBuffer(1, 44100 * 2, 44100);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
  const hiss = (t, len, vol, type, from, to = from, rise = false) => {
    const s = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
    s.buffer = noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(rise ? 0.001 : vol, t); g.gain.exponentialRampToValueAtTime(rise ? vol : 0.001, t + len);
    s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + len);
  };
  const boom = t => { tone('sine', 110, 30, t, 1.3, 0.9); hiss(t, 0.9, 0.35, 'lowpass', 4000, 200); };
  const BEAT = 60 / 140;
  tone('sawtooth', 41, 41.5, 0, 2, 0.25, 300);
  hiss(0.4, 1.6, 0.4, 'bandpass', 300, 6000, true);
  const notes = [41.2, 41.2, 49, 55, 41.2, 41.2, 61.7, 55];
  for (let i = 0, t = 2; t < 12.5; i++, t = 2 + i * BEAT / 2) {
    if (i % 2 === 0) tone('sine', 160, 45, t, 0.25, 0.95);
    if (i % 4 === 2) { hiss(t, 0.18, 0.5, 'highpass', 1500); tone('triangle', 220, 150, t, 0.12, 0.35); }
    hiss(t + BEAT / 4, 0.05, 0.18, 'highpass', 8000);
    const n = notes[Math.floor(i / 2) % 8];
    tone('sawtooth', n * 2, n * 2, t, BEAT / 2 * 0.9, 0.28, 900);
    if (i % 8 === 0) for (const m of [4, 6, 8]) tone('sawtooth', n * m, n * m * 1.005, t, BEAT * 1.5, 0.1, 3500);
  }
  // engine roar and a whoosh on the cuts
  for (const t of [2, 4.5, 7, 9.5, 11.5]) { hiss(t - 0.25, 0.3, 0.45, 'bandpass', 500, 5000, true); boom(t); }
  for (const [t, len] of [[2.2, 2], [7.1, 2.2]]) { tone('sawtooth', 55, 165, t, len, 0.2, 700); tone('square', 27.5, 82, t, len, 0.12, 500); }
  hiss(4.6, 2, 0.14, 'bandpass', 2200, 1400);
  hiss(11.6, 0.9, 0.5, 'bandpass', 300, 7000, true);
  boom(12.5);
  for (const n of [82.4, 123.5, 164.8, 246.9, 329.6]) tone('sawtooth', n, n, 12.5, 2.5, 0.16, 2500);
  return a.startRendering();
}

/** Plays the finished pictures with the music in real time and records both. */
export async function record() {
  const sound = await music();
  const audio = new AudioContext();
  await audio.resume();
  const dest = audio.createMediaStreamDestination(), source = audio.createBufferSource();
  source.buffer = sound; source.connect(dest);
  const screen = document.createElement('canvas');
  screen.width = W; screen.height = H;
  screen.style.cssText = 'position:fixed;inset:0;width:100vw;height:auto;z-index:99999;background:#000';
  document.body.append(screen);
  const s = screen.getContext('2d');
  const ready = new Map();
  const load = i => { if (i < frames.length && !ready.has(i)) ready.set(i, createImageBitmap(frames[i]).then(b => (ready.set(i, b), b))); };
  for (let i = 0; i < 20; i++) load(i);
  await Promise.all([...ready.values()]);
  s.drawImage(ready.get(0), 0, 0);
  const type = ['video/mp4;codecs=avc1.4d401f,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const stream = new MediaStream([...screen.captureStream(FPS).getTracks(), ...dest.stream.getTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
  const parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start();
  source.start();
  const t0 = audio.currentTime;
  let shown = -1, drawn = 0;
  await new Promise(done => {
    const tick = () => {
      const i = Math.floor((audio.currentTime - t0) * FPS);
      if (i >= frames.length) return done();
      for (let k = i; k < i + 20; k++) load(k);
      const picture = ready.get(i);
      if (i !== shown && picture instanceof ImageBitmap) {
        s.drawImage(picture, 0, 0); shown = i; drawn++;
        for (const [k, v] of ready) if (k < i && v instanceof ImageBitmap) { v.close(); ready.delete(k); }
      }
      nap(4).then(tick);
    };
    tick();
  });
  rec.stop();
  await stopped;
  const blob = new Blob(parts, { type });
  await fetch(`/__trailer?${type.includes('mp4') ? 'mp4' : 'webm'}`, { method: 'POST', body: blob });
  screen.remove();
  return { type, mb: +(blob.size / 1e6).toFixed(1), frames: frames.length, drawn };
}

/** A few of the frames on one sheet, to look them over. */
export async function sheet() {
  const s = document.createElement('canvas');
  s.width = 960; s.height = 540;
  s.style.cssText = 'position:fixed;inset:0;width:100vw;height:auto;z-index:99999;background:#000';
  const g = s.getContext('2d');
  const picks = window.picks ?? [40, 100, 175, 225, 250, 265, 320, 375, 430];
  for (const [n, i] of picks.entries()) if (frames[i]) g.drawImage(await createImageBitmap(frames[i]), (n % 3) * 320, Math.floor(n / 3) * 180, 320, 180);
  s.id = 'sheet';
  document.body.append(s);
  return frames.length;
}

// run by itself: film, then record and send
export const all = () => film().then(record);
