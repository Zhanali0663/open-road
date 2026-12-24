// The one menu of the game: everything that used to be a row of buttons over the picture.
const $ = (id: string) => document.getElementById(id)!;

import { resetProgress } from './profile.ts';
import { createMyTracks } from './radio.ts';

export function createPause(actions: { racing(): boolean; leave(): void }) {
  const box = $('pause'), settings = $('settings');
  createMyTracks(settings);
  // wiping cannot be undone, so it takes a second press
  const wipe = $('btn-wipe');
  let sure = false;
  const calm = () => { sure = false; wipe.textContent = 'Сбросить прогресс'; };
  wipe.onclick = () => {
    if (!sure) { sure = true; wipe.textContent = 'Точно? Деньги, машины и гонки пропадут'; return; }
    resetProgress();
    location.reload();
  };
  const set = (open: boolean) => {
    calm();
    box.hidden = !open;
    settings.hidden = true;
    box.classList.remove('setting');
    $('btn-leave').hidden = !actions.racing();
    // keys pressed next must drive the car, not press the last button again
    (document.activeElement as HTMLElement | null)?.blur();
  };
  $('btn-pause').onclick = () => set(true);
  $('btn-resume').onclick = () => set(false);
  $('btn-settings').onclick = () => { calm(); settings.hidden = false; box.classList.add('setting'); };
  $('btn-back').onclick = () => { settings.hidden = true; box.classList.remove('setting'); };
  $('btn-leave').onclick = () => { actions.leave(); set(false); };
  for (const id of ['btn-map', 'btn-garage', 'btn-reset', 'btn-royale']) $(id).addEventListener('click', () => set(false));
  // the keys of the game are silent while a field or a slider has the focus: Esc must still close the menu
  box.addEventListener('keydown', e => { if (e.code === 'Escape' && e.target instanceof HTMLInputElement) set(false); });
  // a slider only touched, not moved, must not keep the keyboard
  box.addEventListener('pointerup', e => { const at = e.target; if (at instanceof HTMLInputElement && at.type === 'range') setTimeout(() => at.blur()); });
  return { get open() { return box.hidden === false; }, toggle: () => set(!!box.hidden), close: () => set(false) };
}
