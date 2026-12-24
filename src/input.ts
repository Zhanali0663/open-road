// Keyboard, touch buttons and gamepad, all turned into the same controls.
import type { Controls } from './vehicle.ts';

export function createInput(actions: { reset(): void; camera(): void; key(code: string): void }) {
  const keys = new Set<string>();
  const touches = new Map<number, string>(); // finger -> button name
  let steer = 0, gasPedal = 0, brakePedal = 0;
  const padDown = [false, false];

  addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement) return;     // typing a code is not driving
    keys.add(e.code);
    // Enter must not also press whichever button was clicked last
    if (e.code === 'Enter') e.preventDefault();
    if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Backspace') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyR') actions.reset();
    if (e.code === 'KeyC') actions.camera();
    actions.key(e.code);
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); touches.clear(); paint(); });

  const buttons = [...document.querySelectorAll<HTMLElement>('[data-touch]')];
  const paint = () => buttons.forEach(b => b.classList.toggle('on', [...touches.values()].includes(b.dataset.touch!)));
  const under = (e: PointerEvent) =>
    (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-touch]');
  const pad = document.getElementById('touch')!;
  pad.addEventListener('pointerdown', e => {
    const b = under(e);
    if (!b) return;
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    touches.set(e.pointerId, b.dataset.touch!);
    paint();
  });
  // a finger can slide from one button to the next (left <-> right)
  addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    const b = under(e);
    if (b) { touches.set(e.pointerId, b.dataset.touch!); paint(); }
  });
  for (const type of ['pointerup', 'pointercancel'] as const)
    addEventListener(type, e => { touches.delete(e.pointerId); paint(); });
  // the steering slider: how far the thumb is from its middle is how far the wheel is turned
  const stick = document.getElementById('stick')!, knob = stick.querySelector('i')!;
  let thumb: number | null = null, slid = 0;
  const slide = (e: PointerEvent) => {
    const box = stick.getBoundingClientRect();
    slid = Math.max(-1, Math.min(1, (e.clientX - box.left - box.width / 2) / (box.width * 0.38)));
    knob.style.transform = `translateX(${slid * box.width * 0.34}px)`;
  };
  const letGo = () => { thumb = null; slid = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerdown', e => { thumb = e.pointerId; stick.setPointerCapture(e.pointerId); slide(e); });
  stick.addEventListener('pointermove', e => { if (e.pointerId === thumb) slide(e); });
  for (const type of ['pointerup', 'pointercancel'] as const) stick.addEventListener(type, e => { if (e.pointerId === thumb) letGo(); });
  addEventListener('blur', letGo);
  document.getElementById('btn-reset')!.addEventListener('click', actions.reset);

  function read(dt: number): Controls {
    const held = (...codes: string[]) => codes.some(c => keys.has(c));
    const touch = new Set(touches.values());
    // a key or button presses the pedal down quickly but not at once, so the weight moves smoothly; release is immediate
    gasPedal = held('KeyW', 'ArrowUp') || touch.has('gas') ? Math.min(1, gasPedal + 7 * dt) : 0;
    brakePedal = held('KeyS', 'ArrowDown') || touch.has('brake') ? Math.min(1, brakePedal + 9 * dt) : 0;
    let throttle = gasPedal, brake = brakePedal;
    let handbrake = held('Space') || touch.has('hand');
    const want = (held('KeyA', 'ArrowLeft') || touch.has('left') ? 1 : 0)
               - (held('KeyD', 'ArrowRight') || touch.has('right') ? 1 : 0);
    // on/off buttons are eased in so steering is not twitchy
    const speed = want === 0 || Math.sign(want) !== Math.sign(steer) ? 9 : 4.5;
    steer += Math.max(-speed * dt, Math.min(speed * dt, want - steer));
    let out = steer;
    // gentle near the middle, full lock at the ends
    if (thumb !== null) out = steer = -slid * (0.55 + 0.45 * Math.abs(slid));

    const gp = navigator.getGamepads?.().find(p => p?.mapping === 'standard');
    if (gp) {
      const x = gp.axes[0];
      // past the dead zone the wheel starts from zero, gentle near the middle
      if (Math.abs(x) > 0.08) out = -Math.sign(x) * Math.min(1, (Math.abs(x) - 0.08) / 0.92) ** 1.7;
      throttle = Math.max(throttle, gp.buttons[7].value);
      brake = Math.max(brake, gp.buttons[6].value);
      handbrake ||= gp.buttons[0].pressed;
      [actions.reset, actions.camera].forEach((action, i) => {
        const down = gp.buttons[[3, 5][i]].pressed;
        if (down && !padDown[i]) action();
        padDown[i] = down;
      });
    }
    return { throttle, brake, steer: out, handbrake };
  }
  read.rewinding = () => keys.has('KeyZ') || [...touches.values()].includes('rewind');
  return read;
}
