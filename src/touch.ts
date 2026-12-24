// How the on-screen controls are laid out, chosen in the settings on a phone.
interface Layout { steer: 'buttons' | 'stick'; swap: boolean; size: 0 | 1 | 2; faint: boolean; }
const KEY = 'openroad.touch';
const SIZES = [['мелкие', 0.82], ['средние', 1], ['крупные', 1.18]] as const;

export function createTouchSettings(settings: HTMLElement, pad: HTMLElement) {
  const layout: Layout = { steer: 'buttons', swap: false, size: 1, faint: false };
  try { Object.assign(layout, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* as it comes */ }
  const choices: [() => string, () => void][] = [
    [() => `Руль: ${layout.steer === 'stick' ? 'ползунок' : 'кнопки'}`, () => { layout.steer = layout.steer === 'stick' ? 'buttons' : 'stick'; }],
    [() => `Руль на экране: ${layout.swap ? 'справа' : 'слева'}`, () => { layout.swap = !layout.swap; }],
    [() => `Кнопки: ${SIZES[layout.size][0]}`, () => { layout.size = ((layout.size + 1) % 3) as Layout['size']; }],
    [() => `Прозрачность кнопок: ${layout.faint ? 'высокая' : 'обычная'}`, () => { layout.faint = !layout.faint; }],
  ];
  const apply = () => {
    pad.classList.toggle('stick', layout.steer === 'stick');
    pad.classList.toggle('swap', layout.swap);
    pad.classList.toggle('faint', layout.faint);
    pad.style.setProperty('--k', String(SIZES[layout.size][1]));
  };
  const before = settings.querySelector('#btn-wipe');
  for (const [label, change] of choices) {
    const b = document.createElement('button');
    b.className = 'touch-only';
    b.textContent = label();
    b.onclick = () => {
      change();
      apply();
      b.textContent = label();
      try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* this visit only */ }
      b.blur();
    };
    settings.insertBefore(b, before);
  }
  apply();
}
