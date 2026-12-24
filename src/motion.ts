// Small animations that a style sheet cannot start by itself. Nothing here runs per frame:
// everything waits for a change of one particular element.
import { money } from './progress.ts';

const still = matchMedia('(prefers-reduced-motion: reduce)');
/** True when the player asked the system for less movement. */
export const calm = () => still.matches;

/** One quick jump in size. `base` is the transform the element has anyway. */
export function pop(el: HTMLElement, from: number, base = '', opacity = 1) {
  if (calm()) return;
  el.animate([{ transform: `${base} scale(${from})`, opacity }, { transform: `${base} scale(1)`, opacity: 1 }],
    { duration: 280, easing: 'cubic-bezier(.2,1.5,.4,1)' });
}

/** Runs a sum of money up or down to its new value in 0.6 s. */
export function count(el: HTMLElement, from: number, to: number) {
  if (calm() || from === to) { el.textContent = money(to); return; }
  const began = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - began) / 600));
    el.textContent = money(from + (to - from) * (1 - (1 - t) ** 3));
    // rewritten by its owner or closed: nothing more to do
    if (t < 1 && el.isConnected) requestAnimationFrame(step);
  };
  step(began);
}

export function startMotion() {
  const $ = (id: string) => document.getElementById(id)!;
  const countdown = $('countdown'), gear = $('gear'), title = $('screen-title'), screen = $('screen'), body = $('screen-body');

  new MutationObserver(() => { if (countdown.textContent) pop(countdown, 1.7, '', 0.2); }).observe(countdown, { childList: true });
  // the box of the gear is slanted in style.css
  new MutationObserver(() => pop(gear, 1.35, 'skewX(-8deg)')).observe(gear, { childList: true });

  // the sum in the heading: the heading is written as plain text, the figure gets its own box only while it changes
  let sum: number | null = null;
  const heading = new MutationObserver(() => {
    const text = title.textContent!, found = /\d[\d\s]*\$/.exec(text);
    if (!found) return;
    const now = Number(found[0].replace(/\D/g, '')), before = sum;
    sum = now;
    if (before === null || before === now) return;
    const figure = document.createElement('span');
    figure.className = now > before ? 'sum up' : 'sum down';
    title.textContent = text.slice(0, found.index);
    title.append(figure, text.slice(found.index + found[0].length));
    heading.takeRecords();                       // these changes were our own
    count(figure, before, now);
    pop(figure, 1.3);
    setTimeout(() => { figure.className = 'sum'; }, 900);
  });
  heading.observe(title, { childList: true });

  // lists slide in when a window opens or another tab is chosen, but not when buying a part draws them anew
  let freshFor = 0;
  const fresh = () => {
    screen.classList.add('fresh');
    clearTimeout(freshFor);
    freshFor = window.setTimeout(() => screen.classList.remove('fresh'), 900);
  };
  new MutationObserver(() => { if (!screen.hidden) fresh(); }).observe(screen, { attributes: true, attributeFilter: ['hidden'] });
  screen.addEventListener('click', e => { if ((e.target as Element).closest('#tabs')) fresh(); }, true);

  // cars already owned are only told apart by their caption
  new MutationObserver(() => {
    body.querySelectorAll('.car').forEach(car => { if (car.querySelector('em')?.textContent?.startsWith('в гараже')) car.classList.add('owned'); });
  }).observe(body, { childList: true });
}
