// Zooming and dragging a map drawn on a canvas: two fingers or the wheel zoom, one finger drags, a double tap
// puts it back. The map is drawn again at the new size, so it stays sharp.
export interface View { k: number; x: number; y: number; }     // canvas point = map point * k + (x, y)

export function zoomable(canvas: HTMLCanvasElement, redraw: () => void, most = 5) {
  const view: View = { k: 1, x: 0, y: 0 };
  const fingers = new Map<number, { x: number; y: number }>();
  let moved = 0, dragged = false, tapped = 0;
  canvas.style.touchAction = 'none';
  /** Screen pixels to canvas pixels. */
  const on = (e: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width * canvas.width, y: (e.clientY - box.top) / box.height * canvas.height };
  };
  const settle = () => {
    view.k = Math.max(1, Math.min(most, view.k));
    // the edge of the map never comes inside the frame
    view.x = Math.max(canvas.width * (1 - view.k), Math.min(0, view.x));
    view.y = Math.max(canvas.height * (1 - view.k), Math.min(0, view.y));
    redraw();
  };
  const zoom = (by: number, at: { x: number; y: number }) => {
    const k = Math.max(1, Math.min(most, view.k * by)), real = k / view.k;
    view.x = at.x - (at.x - view.x) * real;
    view.y = at.y - (at.y - view.y) * real;
    view.k = k;
  };
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0015), on(e)); settle(); }, { passive: false });
  canvas.addEventListener('pointerdown', e => {
    if (!fingers.size) { moved = 0; dragged = false; }
    fingers.set(e.pointerId, on(e));
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const now = on(e), others = [...fingers].filter(([id]) => id !== e.pointerId).map(f => f[1]);
    moved += Math.hypot(now.x - was.x, now.y - was.y);
    if (others.length) {
      const o = others[0], before = Math.hypot(was.x - o.x, was.y - o.y), after = Math.hypot(now.x - o.x, now.y - o.y);
      if (before > 1) zoom(after / before, { x: (now.x + o.x) / 2, y: (now.y + o.y) / 2 });
      view.x += (now.x - was.x) / 2; view.y += (now.y - was.y) / 2;
      dragged = true;
    } else { view.x += now.x - was.x; view.y += now.y - was.y; }
    fingers.set(e.pointerId, now);
    // a finger never holds quite still: a tap is not a drag
    if (moved > 14) dragged = true;
    if (dragged) settle();
  });
  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId) || fingers.size || dragged) return;
    const now = performance.now();
    if (now - tapped < 300 && view.k > 1) { view.k = 1; dragged = true; settle(); }
    tapped = now;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  return {
    view, on,
    /** The last touch moved the map: it must not count as a click on it. */
    get dragged() { return dragged; },
    reset() { view.k = 1; view.x = view.y = 0; },
  };
}
