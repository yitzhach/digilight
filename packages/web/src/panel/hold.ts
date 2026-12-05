// hold.ts — while a slider in the panel is dragged, the panel fades away but for that slider,
// and the picture takes the panel's room, so the whole picture shows; letting go brings the
// panel back (Isaac, 12-04, D-078). The panel keeps its place (style.css `.app.sliding`), so the
// slider stays under the finger. A tap that only jumps the slider does not fade anything.

const HELD = 'data-held', PATH = 'data-held-path';
/** A drag, not a tap: the second change, or a change this long after the press. */
const DRAG_MS = 120;

/** Watches the panel `el` for slider drags; returns the function that stops watching. The page's
 *  `.app` gets the class `sliding` straight on the element: drawing the app again in the middle
 *  of a drag would set every slider back to its document value. */
export function watchSliders(el: HTMLElement): () => void {
  const app = (on: boolean) => el.closest('.app')?.classList.toggle('sliding', on);
  let on = false, input: HTMLInputElement | null = null, down = 0, changes = 0, touch = false;

  const mark = (show: boolean) => {
    if (!input) return;
    const set = (n: Element, a: string) => (show ? n.setAttribute(a, '') : n.removeAttribute(a));
    set(input, HELD);
    // A colour strip under the slider (controls.tsx `track`) is part of the slider.
    const strip = input.nextElementSibling;
    if (strip?.classList.contains('track')) set(strip, HELD);
    for (let n = input.parentElement; n && n !== el; n = n.parentElement) set(n, PATH);
  };
  const end = () => {
    if (!input) return;
    mark(false);
    input = null; touch = false;
    on = false; app(false);
  };
  const press = (e: Event) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'range' || t.disabled) return;
    if (input && input !== t) end();
    if (e.type === 'touchstart') touch = true;
    if (input === t) return; // the pointer and touch events of one press
    input = t; down = performance.now(); changes = 0;
  };
  const change = (e: Event) => {
    if (!input || e.target !== input || on) return;
    if (++changes >= 2 || performance.now() - down >= DRAG_MS) { mark(true); on = true; app(true); }
  };
  // A phone may cancel the pointer once the slider takes the drag; its touch still ends it then.
  const release = (e: Event) => { if (!touch || e.type.startsWith('touch')) end(); };

  el.addEventListener('pointerdown', press, true);
  el.addEventListener('touchstart', press, { capture: true, passive: true });
  el.addEventListener('mousedown', press, true);
  el.addEventListener('input', change, true);
  el.addEventListener('change', end, true);
  const up = ['pointerup', 'pointercancel', 'mouseup', 'touchend', 'touchcancel'] as const;
  for (const u of up) window.addEventListener(u, release, true);
  window.addEventListener('blur', end);
  document.addEventListener('visibilitychange', end);
  return () => {
    end();
    el.removeEventListener('pointerdown', press, true);
    el.removeEventListener('touchstart', press, true);
    el.removeEventListener('mousedown', press, true);
    el.removeEventListener('input', change, true);
    el.removeEventListener('change', end, true);
    for (const u of up) window.removeEventListener(u, release, true);
    window.removeEventListener('blur', end);
    document.removeEventListener('visibilitychange', end);
  };
}
