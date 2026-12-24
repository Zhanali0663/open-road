// What a frame costs, averaged over every race and match since it was last set to zero: the longer one plays,
// the steadier the figures. Shown only while racing, so two versions of the game can be compared.
import type * as THREE from 'three';
import { level } from './quality.ts';

const KEY = `openroad.meter2.${level}`;
interface Sums { time: number; frames: number; js: number; gpu: number; gpuFrames: number; physics: number; drawing: number; calls: number; tris: number; slow: number; }
const empty = (): Sums => ({ time: 0, frames: 0, js: 0, gpu: 0, gpuFrames: 0, physics: 0, drawing: 0, calls: 0, tris: 0, slow: 0 });
let sums = empty();
try { sums = { ...sums, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* from zero */ }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(sums)); } catch { /* this visit only */ } };
export function resetMeter() { sums = empty(); keep(); }
/** Hidden unless asked for in the settings. */
const SHOW = 'openroad.meter.show';
let shown = false;
try { shown = localStorage.getItem(SHOW) === '1'; } catch { /* hidden */ }
export const meterShown = () => shown;
export function showMeter(on: boolean) { shown = on; try { localStorage.setItem(SHOW, on ? '1' : '0'); } catch { /* this visit only */ } }

export function createMeter(renderer: THREE.WebGLRenderer) {
  const box = document.createElement('div');
  box.id = 'meter';
  box.hidden = true;
  document.getElementById('hud')!.append(box);
  // the video card's own time, where the browser lets it be asked
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const asked: WebGLQuery[] = [];
  let timing = false, started = 0, counting = false, since = 0, physics = 0, drawing = 0;

  return {
    /** At the start of a frame's work. `racing`: in a race or a match, and not paused. */
    begin(racing: boolean) {
      started = performance.now();
      counting = shown && racing && document.visibilityState === 'visible';
      box.hidden = !shown || !racing;
      physics = drawing = 0;
    },
    /** Around the steps of the cars and the drivers. */
    step(run: () => void) {
      const from = performance.now();
      run();
      physics += performance.now() - from;
    },
    /** Around the drawing. */
    draw(render: () => void) {
      const query = counting && timer && asked.length < 4 ? gl.createQuery() : null;
      if (query) { gl.beginQuery(timer!.TIME_ELAPSED_EXT, query); timing = true; }
      const from = performance.now();
      render();
      drawing += performance.now() - from;
      if (timing) { gl.endQuery(timer!.TIME_ELAPSED_EXT); asked.push(query!); timing = false; }
    },
    /** At the end of a frame; `elapsed` is the whole time since the one before, s. */
    end(elapsed: number) {
      while (asked.length && gl.getQueryParameter(asked[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = asked.shift()!;
        if (!gl.getParameter(timer!.GPU_DISJOINT_EXT)) { sums.gpu += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; sums.gpuFrames++; }
        gl.deleteQuery(q);
      }
      // a loading stall or a hidden window says nothing about the game
      if (!counting || elapsed <= 0 || elapsed >= 0.1) return;
      sums.time += elapsed * 1000;
      sums.frames++;
      sums.js += performance.now() - started;
      sums.physics += physics;
      sums.drawing += drawing;
      sums.calls += renderer.info.render.calls;
      sums.tris += renderer.info.render.triangles;
      if (elapsed > 0.033) sums.slow++;
      if ((since += elapsed) < 1) return;
      since = 0;
      keep();
      const n = sums.frames, ms = sums.time / n;
      box.textContent = `кадр ${ms.toFixed(1)} мс (${Math.round(1000 / ms)} FPS)\n`
        + `процессор ${(sums.js / n).toFixed(1)} мс · видеокарта ${sums.gpuFrames ? `${(sums.gpu / sums.gpuFrames).toFixed(1)} мс` : 'нет данных'}\n`
        + `физика и боты ${(sums.physics / n).toFixed(1)} · отрисовка ${(sums.drawing / n).toFixed(1)} · остальное ${((sums.js - sums.physics - sums.drawing) / n).toFixed(1)} мс\n`
        + `вызовы ${Math.round(sums.calls / n)} · треугольники ${Math.round(sums.tris / n / 1000)} тыс.\n`
        + `медленных кадров ${Math.round(sums.slow / n * 100)}% · набрано ${Math.floor(sums.time / 60000)} мин ${Math.floor(sums.time / 1000) % 60} с`;
    },
  };
}
