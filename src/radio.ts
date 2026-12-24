// The car radio. The first stations are composed by this file while they play; those with a `file` are recordings.
export const STATIONS = [
  { name: 'Закат FM', bpm: 104, wave: 'sawtooth', roots: [[57, 53, 48, 55], [50, 57, 53, 55]], drums: 'soft', minor: [true, false, false, false] },
  { name: 'Лаунж FM', bpm: 84, wave: 'triangle', roots: [[53, 52, 50, 48], [55, 52, 53, 48]], drums: 'lazy', minor: [false, true, true, false] },
  // "Beat Symphony" by Shane Ivers, https://www.silvermansound.com, CC BY 4.0
  { name: 'Трэп FM · Shane Ivers — Beat Symphony', file: 'beat-symphony', bpm: 120, wave: 'triangle', roots: [], drums: 'soft', minor: [] },
] as const;

export function createRadio(ctx: AudioContext, out: AudioNode) {
  const master = ctx.createGain();
  master.gain.value = 0.22;
  master.connect(out);
  // silent while the player's own tracks are on
  addEventListener('mytracks', e => { master.gain.value = (e as CustomEvent<boolean>).detail ? 0 : 0.22; });
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
  let station = -1, step = 0, next = 0, seed = 1;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
  let melody: (number | null)[] = [];

  function tone(note: number, at: number, length: number, level: number, type: OscillatorType, cutoff = 2500) {
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = type; o.frequency.value = hz(note);
    f.type = 'lowpass'; f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    o.connect(f).connect(g).connect(master);
    o.start(at); o.stop(at + length + 0.05);
  }
  function kick(at: number) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, at);
    o.frequency.exponentialRampToValueAtTime(42, at + 0.14);
    g.gain.setValueAtTime(0.9, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    o.connect(g).connect(master);
    o.start(at); o.stop(at + 0.25);
  }
  function hit(at: number, level: number, length: number, frequency: number) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; f.type = 'highpass'; f.frequency.value = frequency;
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + length);
    s.connect(f).connect(g).connect(master);
    s.start(at, random() * 0.5); s.stop(at + length + 0.02);
  }

  /** One sixteenth of the song. Eight bars make a part; every part gets a new tune. */
  function play(at: number) {
    const s = STATIONS[station], six = step % 16, bar = Math.floor(step / 16), part = Math.floor(bar / 8);
    const chords = s.roots[part % 2], chord = bar % 4, root = chords[chord];
    const third = s.minor[chord] ? 3 : 4, notes = [0, third, 7, 12, 12 + third, 19];
    const beat = 60 / s.bpm / 4;
    if (step % 128 === 0) melody = Array.from({ length: 32 }, () => (random() < 0.45 ? notes[Math.floor(random() * 6)] + 12 : null));
    const full = bar % 16 >= 4;                       // a quiet opening, then the drums join
    const kicks = s.drums === 'soft' ? six % 4 === 0 : [0, 9].includes(six);
    if (full && kicks) kick(at);
    if (full && (six === 4 || six === 12)) hit(at, 0.4, 0.14, 1500);
    if (full && six % 2 === 0) hit(at, six % 4 === 2 ? 0.16 : 0.08, 0.04, 7000);
    if (six === 0) for (const n of [0, third, 7]) tone(root + n, at, beat * 16, 0.07, s.wave, 1100);
    if (s.drums === 'lazy' ? six % 8 === 0 : six % 2 === 0) tone(root - 12 + (six === 14 ? 7 : 0), at, beat * 1.8, 0.3, 'triangle', 600);
    if (s.drums !== 'lazy') tone(root + 12 + notes[(step * 3) % 5], at, beat * 0.9, 0.045, 'square', 1800 + (bar % 8) * 300);
    const lead = melody[(step >> 1) % 32];
    if (bar % 8 >= 4 && six % 2 === 0 && lead !== null && lead !== undefined) tone(root + lead, at, beat * 3, 0.09, s.wave === 'sawtooth' ? 'square' : 'sine', 3200);
  }

  let record: HTMLAudioElement | null = null;
  const recordOf = (index: number) => (STATIONS[index] as { file?: string } | undefined)?.file;

  setInterval(() => {
    if (station < 0 || recordOf(station) || ctx.state !== 'running') return;
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
    while (next < ctx.currentTime + 0.25) {
      play(next);
      next += 60 / STATIONS[station].bpm / 4;
      step++;
    }
  }, 60);

  return {
    tune(index: number) {
      record?.pause();
      const file = recordOf(index);
      if (file) {
        if (!record) { record = new Audio(); record.loop = true; ctx.createMediaElementSource(record).connect(master); }
        record.src = `${import.meta.env.BASE_URL}assets/music/${file}.mp3`;
        void record.play().catch(() => {});
      }
      station = index; step = 0; seed = 1 + Math.floor(Math.random() * 100000); },
    level(v: number) { master.gain.value = v; },
  };
}

/** The player's own music files, picked from their disk and never sent anywhere. */
export function createMyTracks(panel: HTMLElement) {
  const audio = new Audio();
  let files: File[] = [], at = 0;
  const box = document.createElement('div');
  box.id = 'tracks';
  box.innerHTML = '<b>Мои треки</b><p>файлы не выбраны</p><input type="file" accept="audio/*" multiple hidden>'
    + '<div><button>Выбрать файлы</button><button>⏮</button><button>⏯</button><button>⏭</button></div>'
    + '<label>Громкость <input type="range" min="0" max="100"></label>';
  panel.append(box);
  const pick = box.querySelector<HTMLInputElement>('input[type=file]')!, name = box.querySelector('p')!;
  const volume = box.querySelector<HTMLInputElement>('input[type=range]')!;
  const [choose, back, toggle, next] = box.querySelectorAll('button');
  volume.value = localStorage.getItem('openroad.volume') ?? '70';
  audio.volume = Number(volume.value) / 100;
  const tell = () => dispatchEvent(new CustomEvent('mytracks', { detail: !audio.paused }));
  const play = (i: number) => {
    if (!files.length) return;
    at = (i + files.length) % files.length;
    URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(files[at]);
    name.textContent = `${at + 1}/${files.length}: ${files[at].name}`;
    void audio.play().catch(() => { name.textContent = 'Этот файл не играет'; });
  };
  choose.onclick = () => pick.click();
  pick.onchange = () => { files = [...pick.files ?? []]; play(0); pick.blur(); };
  back.onclick = () => play(at - 1);
  next.onclick = () => play(at + 1);
  toggle.onclick = () => { if (!files.length) return pick.click(); if (audio.paused) void audio.play(); else audio.pause(); };
  volume.oninput = () => { audio.volume = Number(volume.value) / 100; localStorage.setItem('openroad.volume', volume.value); };
  volume.onchange = () => volume.blur();
  box.addEventListener('click', e => (e.target as HTMLElement).blur());
  audio.onended = () => play(at + 1);
  audio.onplay = audio.onpause = tell;
  addEventListener('soundmuted', e => { audio.muted = (e as CustomEvent<boolean>).detail; });
}
