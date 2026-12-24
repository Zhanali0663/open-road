// Engine and tyres are recordings (public/assets/sounds, CC0, see CREDITS.md there); wind, horn, turbo, gears
// and crashes are synthesised in the browser. No two cars share a voice: each mixes its own recordings through
// its own exhaust (see voiceOf).
import type { Vehicle } from './vehicle.ts';
import { createRadio, STATIONS } from './radio.ts';

/** Recorded loops, each with the engine speed it was recorded at. */
const REV: Record<string, number> = { i4s_idle: 877, i6_idle: 757, i4_rev: 2274, f4_rev: 5472, i6t_rev: 3530, v6_rev: 4111,
  f1_v6_a: 3768, f1_v6_b: 5715, f1_v6_c: 7037, f1_v8_a: 7141, f1_v8_b: 8048 };

/** The voice of one car. */
export interface Voice {
  loops: string[];       // slowest first
  rate: number;          // lower or higher than recorded
  bright: number;        // how open the exhaust is
  body: [number, number];// the note the exhaust pipe rings at, Hz, and how strongly, dB
  bass: number;          // dB below 160 Hz
  deep: number;          // the same engine an octave lower underneath, 0 … 1: more cylinders, slower beat
  drive: number;         // roughness, 0 … 1
  lope: number;          // uneven idle, 0 … 1
  turbo: number;         // whistle and blow-off, 0 … 1
  whine: number;         // straight-cut gears or a compressor, 0 … 1
  pops: number;          // cracks on lifting off, 0 … 1
  horn: [number, number];
  level: number;         // makes all engines about equally loud
}
type Row = [loops: string, rate: number, bright: number, ring: number, ringDb: number, bass: number, deep: number, drive: number, lope: number, turbo: number, whine: number, pops: number, horn: number];
const S = { four: 'i4s_idle i4_rev f4_rev', old: 'i4s_idle i4_rev', six: 'i6_idle i6t_rev f4_rev', big: 'i6_idle i4_rev', eight: 'i6_idle v6_rev f1_v6_b',
  rasp: 'i4s_idle i6t_rev f1_v6_b', race6: 'i6_idle f1_v6_a f1_v6_c', race8: 'i6_idle v6_rev f1_v8_a', scream: 'i6_idle f1_v6_a f1_v6_b f1_v8_b', hot: 'i4s_idle i4_rev f1_v6_b' };
const VOICES: Record<string, Row> = {
  //                 loops   rate  brt  ring  dB bass deep drive lope turbo whine pops horn
  compact:          [S.four, 1.16, 0.95, 620, 5, -3, 0,    0,    0.1, 0,    0,    0,    520],
  hatchback:        [S.four, 1.04, 1.15, 880, 6, 0,  0,    0.15, 0,   0.25, 0,    0.2,  440],
  minivan:          [S.old,  0.92, 0.7,  340, 4, 2,  0.1,  0,    0,   0,    0.1,  0,    350],
  postvan:          [S.old,  0.78, 0.62, 260, 7, 4,  0.25, 0.1,  0.3, 0.15, 0,    0,    330],
  saloon:           [S.four, 0.86, 0.8,  480, 7, 1,  0.15, 0.25, 0.4, 0,    0,    0.1,  392],
  ute:              [S.eight,0.7,  0.72, 230, 6, 5,  0.4,  0.3,  0.5, 0,    0,    0.1,  247],
  minibus:          [S.old,  0.72, 0.6,  410, 5, 3,  0.3,  0.15, 0.2, 0.3,  0,    0,    311],
  roadservice:      [S.big,  0.74, 0.58, 300, 6, 5,  0.35, 0.2,  0.3, 0.45, 0,    0,    277],
  ambulance:        [S.big,  0.82, 0.7,  520, 5, 3,  0.3,  0.15, 0.1, 0.6,  0,    0,    466],
  towtruck:         [S.big,  0.66, 0.62, 190, 8, 6,  0.5,  0.35, 0.5, 0.3,  0,    0.1,  233],
  schoolbus:        [S.big,  0.58, 0.48, 240, 6, 6,  0.45, 0.2,  0.4, 0.35, 0.1,  0,    196],
  citybus:          [S.big,  0.54, 0.42, 160, 7, 7,  0.5,  0.1,  0.2, 0.5,  0.35, 0,    208],
  garbage:          [S.big,  0.5,  0.5,  210, 9, 8,  0.6,  0.4,  0.5, 0.4,  0,    0,    175],
  firetruck:        [S.big,  0.56, 0.6,  290, 8, 7,  0.55, 0.35, 0.3, 0.8,  0,    0,    185],
  sedan:            [S.six,  0.88, 0.85, 440, 4, 2,  0.1,  0,    0,   0,    0,    0,    370],
  taxi:             [S.six,  0.8,  0.6,  980, 8, 0,  0.2,  0.3,  0.5, 0,    0.15, 0,    415],
  wagon:            [S.six,  0.95, 0.92, 560, 4, 1,  0,    0.1,  0,   0.4,  0,    0.1,  349],
  pickup:           [S.eight,0.78, 0.8,  200, 8, 6,  0.45, 0.35, 0.6, 0,    0,    0.25, 220],
  milano:           [S.hot,  1.12, 1.35, 1050,7, -1, 0,    0.4,  0.2, 0.2,  0.3,  0.7,  587],
  offroad:          [S.eight,0.72, 0.75, 270, 6, 5,  0.3,  0.25, 0.4, 0,    0.2,  0,    262],
  suv:              [S.eight,0.84, 0.82, 320, 5, 5,  0.35, 0.1,  0.2, 0,    0.3,  0.1,  294],
  police:           [S.eight,0.92, 1,    390, 6, 4,  0.3,  0.25, 0.3, 0,    0,    0.3,  494],
  coupe:            [S.rasp, 1,    1.15, 720, 6, 2,  0.1,  0.3,  0.1, 0.5,  0,    0.5,  415],
  azura:            [S.rasp, 1.1,  1.25, 940, 6, 0,  0,    0.35, 0,   0.9,  0,    0.8,  523],
  granturismo:      [S.eight,0.98, 1.2,  310, 8, 6,  0.35, 0.45, 0.5, 0,    0,    0.6,  330],
  sport:            [S.race8,1,    1.4,  680, 6, 3,  0.15, 0.3,  0.2, 0,    0.1,  0.7,  494],
  veloce:           [S.race6,1.06, 1.5,  1150,6, 0,  0,    0.25, 0.1, 0.3,  0.15, 0.6,  554],
  jaguar:           [S.race6,0.92, 1.3,  530, 7, 3,  0.2,  0.35, 0.3, 1,    0,    0.6,  440],
  aero:             [S.scream,1.08,1.6,  1300,5, -1, 0,    0.2,  0,   0,    0.45, 0.4,  622],
  concept:          [S.scream,0.94,1.45, 860, 7, 2,  0.1,  0.15, 0,   0.5,  0.7,  0.2,  698],
};
/** Measured with every car at 3500 rpm. */
const LEVEL: Record<string, number> = {
  compact: 1.21, minibus: 0.79, postvan: 0.59, minivan: 1.02, schoolbus: 0.62, garbage: 0.39, citybus: 0.60, hatchback: 0.77,
  taxi: 0.55, pickup: 0.32, ute: 0.49, saloon: 0.51, roadservice: 0.56, firetruck: 0.48, sedan: 1.31, wagon: 0.97,
  offroad: 0.53, suv: 0.69, towtruck: 0.32, ambulance: 0.77, police: 0.52, milano: 0.54, coupe: 0.56, azura: 0.53,
  granturismo: 0.32, sport: 0.57, jaguar: 0.61, aero: 0.89, veloce: 0.78, concept: 0.95,
};
/** Cars without a row of their own sound like the nearest of these, each a little higher or lower. */
const LIKE: Record<string, string> = {
  olympic95: 'hatchback', compact07: 'compact', tiara83: 'hatchback', lolita91: 'hatchback', kiri86: 'saloon', murphy92: 'sedan', illinois90: 'taxi',
  ace: 'hatchback', kiri94: 'sedan', conquer89: 'pickup', phoenix93: 'coupe', trinity03: 'coupe', kiri10: 'wagon', urban: 'suv',
  libeccio: 'milano', asti: 'milano', sigil: 'coupe', tozzo: 'coupe', thunderbolt: 'milano', phoenix: 'police', exterminator00: 'granturismo',
  apx: 'granturismo', nfr: 'veloce', jdm99: 'jaguar', saba: 'aero', stinger: 'jaguar',
};
/** A number 0 … 1 of its own for every name. */
const chance = (id: string, n: number) => {
  let h = 2166136261 ^ Math.imul(n + 1, 2654435761);
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
/** The voice of a car. One that is not in the table still gets a voice of its own, made from its name. */
export function voiceOf(id: string): Voice {
  const c = (n: number) => chance(id, n), sets = Object.values(S), like = LIKE[id], base = VOICES[like];
  const row: Row = VOICES[id] ?? (base ? [base[0], base[1] * (0.93 + c(1) * 0.14), ...base.slice(2, 12), Math.round(base[12] * (0.9 + c(14) * 0.2))] as Row : [sets[Math.floor(c(0) * sets.length)], 0.75 + c(1) * 0.4, 0.7 + c(2) * 0.7, 180 + c(3) * 1000, 4 + c(4) * 5, c(5) * 6,
    c(6) * 0.5, c(7) * 0.45, c(8) * 0.5, c(9) > 0.5 ? c(10) : 0, c(11) > 0.7 ? c(12) * 0.6 : 0, c(13) * 0.7, 200 + c(14) * 400]);
  const [loops, rate, bright, ring, ringDb, bass, deep, drive, lope, turbo, whine, pops, horn] = row;
  return { loops: loops.split(' '), rate, bright, body: [ring, ringDb], bass, deep, drive, lope, turbo, whine, pops, horn: [horn, horn * 1.26], level: LEVEL[id] ?? LEVEL[like] ?? 1 };
}

/** The volumes the player sets, 0 … 1. */
export const MIX = { all: 0.7, engine: 0.8, tyres: 0.7, wind: 0.5, effects: 0.8, music: 0.6 };
export type Channel = keyof typeof MIX;
try { Object.assign(MIX, JSON.parse(localStorage.getItem('openroad.mix') ?? '{}')); } catch { /* as made */ }

export function createAudio() {
  let ctx: AudioContext | null = null;
  let update: ((car: Vehicle, throttle: number) => void) | null = null;
  let muted = false;
  let bang: ((strength: number) => void) | null = null;
  let honk: (() => void) | null = null;
  let fit: (() => void) | null = null;
  let chime: ((what: 'swap' | 'call' | 'win' | 'out' | 'tick') => void) | null = null;
  let level = () => {};
  let radio: ReturnType<typeof createRadio> | null = null;
  const saved = Number(localStorage.getItem('openroad.radio') ?? 0);
  let station = saved < STATIONS.length ? saved : 0;
  let voice = voiceOf('compact');

  function build() {
    ctx = new AudioContext();
    const ac = ctx;
    const master = ac.createGain(), guard = ac.createDynamicsCompressor();
    // nothing is ever louder than this, whatever comes together
    guard.threshold.value = -14; guard.ratio.value = 5; guard.attack.value = 0.004; guard.release.value = 0.2;
    master.connect(guard).connect(ac.destination);
    const bus = () => { const g = ac.createGain(); g.connect(master); return g; };
    const engine = bus(), tyres = bus(), air = bus(), effects = bus(), music = bus();
    level = () => {
      master.gain.value = muted ? 0 : MIX.all * 0.75;
      engine.gain.value = MIX.engine * 1.25; tyres.gain.value = MIX.tyres * 1.4; air.gain.value = MIX.wind * 2;
      effects.gain.value = MIX.effects * 1.25; music.gain.value = MIX.music * 1.65;
    };
    level();
    radio = createRadio(ac, music);
    radio.tune(station);

    // --- the engine: recordings -> roughness -> the ring of the pipe -> bass -> how open it is
    const curve = (amount: number) => {
      const k = 1 + amount * 7, data = new Float32Array(1025);
      for (let i = 0; i < 1025; i++) { const x = i / 512 - 1; data[i] = Math.tanh(x * k) / Math.tanh(k); }
      return data;
    };
    const rough = ac.createWaveShaper(), ring = ac.createBiquadFilter(), bass = ac.createBiquadFilter(), open = ac.createBiquadFilter(), motor = ac.createGain();
    ring.type = 'peaking'; ring.Q.value = 1.1;
    bass.type = 'lowshelf'; bass.frequency.value = 160;
    open.type = 'lowpass'; open.Q.value = 0.4;
    motor.gain.value = 0;
    rough.connect(ring).connect(bass).connect(open).connect(motor).connect(engine);

    // the recordings were made at very different strengths: each is brought to the same one
    const evened = new Map<string, number>();
    const even = (name: string, buffer: AudioBuffer) => {
      const d = buffer.getChannelData(0);
      let sum = 0, n = 0;
      for (let i = 0; i < d.length; i += 7) { sum += d[i] * d[i]; n++; }
      evened.set(name, Math.min(4, 0.22 / (Math.sqrt(sum / n) + 0.01)));
      return buffer;
    };
    // decoded once, when first needed
    const buffers = new Map<string, Promise<AudioBuffer>>();
    const sample = (name: string) => {
      let found = buffers.get(name);
      if (!found) buffers.set(name, found = fetch(`${import.meta.env.BASE_URL}assets/sounds/${name}.mp3`)
        .then(r => r.arrayBuffer()).then(data => ac.decodeAudioData(data)).then(buffer => even(name, buffer)));
      return found;
    };
    const loop = (name: string, out: AudioNode, from = 0, to = 0) => {
      const gain = ac.createGain(), source = ac.createBufferSource();
      gain.gain.value = 0;
      gain.connect(out);
      source.loop = true;
      source.loopStart = from;
      source.loopEnd = to;
      let gone = false;
      void sample(name).then(buffer => { if (gone) return; source.buffer = buffer; source.connect(gain); source.start(0, from); })
        .catch(() => {});   // no sound is better than no game
      return { source, gain, stop() { gone = true; gain.disconnect(); try { source.stop(); } catch { /* had not begun */ } } };
    };
    let voices: (ReturnType<typeof loop> & { rpm: number; low: boolean; name: string })[] = [];
    fit = () => {
      for (const v of voices) v.stop();
      voices = voice.loops.map(name => ({ ...loop(name, rough), rpm: REV[name], low: false, name }));
      // the same engine an octave down, as if with more and lazier cylinders
      if (voice.deep) voices.push({ ...loop(voice.loops[1], rough), rpm: REV[voice.loops[1]], low: true, name: voice.loops[1] });
      rough.curve = curve(voice.drive);
      ring.frequency.value = voice.body[0]; ring.gain.value = voice.body[1];
      bass.gain.value = voice.bass;
    };
    fit();

    const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    noise.getChannelData(0).forEach((_, i, data) => { data[i] = Math.random() * 2 - 1; });
    const layer = (type: BiquadFilterType, frequency: number, q: number, out: AudioNode) => {
      const source = ac.createBufferSource(), f = ac.createBiquadFilter(), gain = ac.createGain();
      source.buffer = noise;
      source.loop = true;
      f.type = type; f.frequency.value = frequency; f.Q.value = q;
      gain.gain.value = 0;
      source.connect(f).connect(gain).connect(out);
      source.start();
      return { gain, f };
    };
    const squeal = loop('tyre_squeal', tyres, 0.25, 3.8);
    const gravel = layer('bandpass', 700, 0.6, tyres);
    const wind = layer('lowpass', 500, 0.7, air);
    const spool = layer('bandpass', 5000, 14, engine);          // the turbo: a breath of air, never a pure tone
    const teeth = ac.createOscillator(), teethGain = ac.createGain(), teethSoft = ac.createBiquadFilter();
    teeth.type = 'triangle'; teethGain.gain.value = 0; teethSoft.type = 'lowpass'; teethSoft.frequency.value = 1600;
    teeth.connect(teethSoft).connect(teethGain).connect(engine);
    teeth.start();

    const burst = (strength: number, frequency: number, length: number, delay = 0, type: BiquadFilterType = 'lowpass', out: AudioNode = effects) => {
      const t = ac.currentTime + delay;
      const source = ac.createBufferSource(), f = ac.createBiquadFilter(), gain = ac.createGain();
      source.buffer = noise;
      f.type = type;
      f.frequency.value = frequency;
      gain.gain.setValueAtTime(strength, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + length);
      source.connect(f).connect(gain).connect(out);
      source.start(t, Math.random());
      source.stop(t + length + 0.05);
    };
    const note = (frequency: number, at: number, length: number, strength: number, type: OscillatorType = 'triangle', to = frequency) => {
      const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
      o.type = type;
      o.frequency.setValueAtTime(frequency, t);
      o.frequency.exponentialRampToValueAtTime(to, t + length);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(strength, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g).connect(effects);
      o.start(t); o.stop(t + length + 0.05);
    };
    bang = strength => burst(Math.min(0.9, 0.12 + strength * 0.08), 400 + Math.min(strength, 12) * 260, 0.35);
    honk = () => { for (const f of voice.horn) note(f, 0, 0.45, 0.12, 'sawtooth'); };
    chime = what => {
      if (what === 'tick') note(520, 0, 0.09, 0.14);
      else if (what === 'swap') { burst(0.35, 900, 0.5, 0, 'bandpass'); [330, 440, 660, 880].forEach((f, i) => note(f, i * 0.06, 0.35, 0.14)); }
      else if (what === 'call') [0, 0.22].forEach(at => { note(294, at, 0.2, 0.16, 'square'); note(440, at, 0.2, 0.1, 'square'); });
      else if (what === 'win') [392, 523, 659, 784].forEach((f, i) => note(f, i * 0.11, i === 3 ? 0.9 : 0.3, 0.17));
      else [330, 262, 196].forEach((f, i) => note(f, i * 0.2, 0.5, 0.15));
    };

    let was = 0, boost = 0, turning = 0, last = ac.currentTime;
    update = (car, throttle) => {
      const t = ac.currentTime, dt = Math.min(0.1, t - last);
      if (dt < 0.024) return;                    // forty times a second is as smooth as the ear can tell
      last = t;
      const load = car.shifting ? 0.2 : throttle, revs = Math.min(1, car.rpm / 7500);
      // the two loops recorded nearest to this engine speed share the sound between them
      const main = voices.filter(v => !v.low), rpm = car.rpm / voice.rate;
      let low = 0;
      while (low < main.length - 2 && rpm > main[low + 1].rpm) low++;
      const mix = Math.min(1, Math.max(0, Math.log(rpm / main[low].rpm) / Math.log(main[low + 1].rpm / main[low].rpm)));
      // an engine is never perfectly even, least of all when idling
      turning += dt * car.rpm / 60 * Math.PI;
      const idle = Math.max(0, 1 - (car.rpm - 850) / 1700), beat = 1 + voice.lope * idle * (Math.sin(turning) * 0.05 + Math.sin(turning * 0.37) * 0.04);
      voices.forEach(v => {
        const i = main.indexOf(v), share = v.low ? voice.deep * 0.8 : i === low ? Math.cos(mix * Math.PI / 2) : i === low + 1 ? Math.sin(mix * Math.PI / 2) : 0;
        v.gain.gain.setTargetAtTime(share * (evened.get(v.name) ?? 1) * (1 + (beat - 1) * 4), t, 0.05);
        v.source.playbackRate.setTargetAtTime(Math.min(2.2, Math.max(0.3, car.rpm / v.rpm * voice.rate * beat * (v.low ? 0.5 : 1))), t, 0.04);
      });
      open.frequency.setTargetAtTime(Math.min(15000, (750 + load * 3000 + car.rpm * 0.4) * voice.bright), t, 0.05);
      motor.gain.setTargetAtTime((0.26 + load * 0.32) * voice.level, t, 0.07);
      // the turbo spins up behind the pedal and sighs when it is let go
      boost += ((throttle > 0.3 ? throttle * revs : 0) - boost) * Math.min(1, dt * (throttle > 0.3 ? 1.6 : 6));
      spool.f.frequency.setTargetAtTime(1800 + boost * 5200, t, 0.05);
      spool.gain.gain.setTargetAtTime(voice.turbo * boost * boost * 0.5, t, 0.06);
      if (voice.turbo && was > 0.5 && throttle < 0.2 && boost > 0.35) burst(voice.turbo * boost * 0.3, 2600, 0.32, 0, 'bandpass', engine);
      teeth.frequency.setTargetAtTime(90 + car.rpm * 0.16 * (0.85 + (car.gear || 1) * 0.05), t, 0.04);
      teethGain.gain.setTargetAtTime(voice.whine * (0.012 + load * 0.045) * revs, t, 0.06);
      // lifting off at high revs: unburnt fuel cracks in the exhaust
      if (was > 0.5 && throttle < 0.2 && car.rpm > 4200 && Math.random() < voice.pops)
        for (let i = 0, n = 2 + Math.floor(Math.random() * 4); i < n; i++) burst(0.34 - i * 0.05, 700 + voice.body[0] * 0.8 + Math.random() * 700, 0.07, 0.05 + i * 0.09 + Math.random() * 0.05, 'lowpass', engine);
      was = throttle;
      const speed = Math.abs(car.speed), slip = Math.max(0, ...car.wheels.map(w => (w.grounded ? w.slip : 0)));
      squeal.gain.gain.setTargetAtTime(Math.min(0.3, Math.max(0, slip - 0.2) * 0.35), t, 0.08);
      squeal.source.playbackRate.setTargetAtTime(0.85 + Math.min(0.3, speed / 160), t, 0.1);
      gravel.gain.gain.setTargetAtTime(car.wheels.some(w => w.grounded) ? Math.min(0.09, speed / 400) : 0, t, 0.1);
      wind.gain.gain.setTargetAtTime(Math.min(0.35, (speed / 80) ** 2 * 0.35), t, 0.1);
      wind.f.frequency.setTargetAtTime(300 + speed * 12, t, 0.1);
    };
  }

  // browsers only allow sound after the player has touched or pressed something
  const unlock = () => { if (!ctx) build(); void ctx!.resume(); };
  addEventListener('keydown', unlock);
  addEventListener('pointerdown', unlock);
  document.addEventListener('visibilitychange', () => {
    if (ctx) void (document.hidden ? ctx.suspend() : ctx.resume());
  });

  return {
    update: (car: Vehicle, throttle: number) => update?.(car, throttle),
    crash: (strength: number) => bang?.(strength),
    horn: () => honk?.(),
    /** Short signals of the game itself. */
    cue: (what: 'swap' | 'call' | 'win' | 'out' | 'tick') => chime?.(what),
    toggle: () => { muted = !muted; level(); dispatchEvent(new CustomEvent('soundmuted', { detail: muted })); return muted; },
    volume(channel: Channel, value: number) {
      MIX[channel] = value;
      level();
      try { localStorage.setItem('openroad.mix', JSON.stringify(MIX)); } catch { /* for this visit only */ }
    },
    /** The engine of the car now being driven. */
    setCar(id: string) { voice = voiceOf(id); fit?.(); },
    /** Next station, then silence; returns its name. */
    radio() {
      station = station + 1 >= STATIONS.length ? -1 : station + 1;
      localStorage.setItem('openroad.radio', String(station));
      radio?.tune(station);
      return this.station;
    },
    get station(): string { return station < 0 ? 'выключено' : STATIONS[station].name; },
  };
}
