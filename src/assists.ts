// Help that can be switched off in the settings. A race won without it pays more.
export const ASSISTS = {
  line: { name: 'Синяя полоса в гонках', bonus: 0.2 },
  rewind: { name: 'Перемотка (Z)', bonus: 0.15 },
} as const;
export type Assist = keyof typeof ASSISTS;

const read = (id: Assist) => { try { return localStorage.getItem(`openroad.assist.${id}`) !== '0'; } catch { return true; } };
const on = { line: read('line'), rewind: read('rewind') };
export const assisted = (id: Assist) => on[id];
export function setAssist(id: Assist, value: boolean) {
  on[id] = value;
  try { localStorage.setItem(`openroad.assist.${id}`, value ? '1' : '0'); } catch { /* this visit only */ }
}
/** More for stronger rivals, by the number of the difficulty: easy, medium, hard, expert. */
export const HARDER = [0, 0, 0.25, 0.5];
/** What the prize of a race is multiplied by. */
export const unaided = () => 1 + (Object.keys(ASSISTS) as Assist[]).reduce((sum, id) => sum + (on[id] ? 0 : ASSISTS[id].bonus), 0);
