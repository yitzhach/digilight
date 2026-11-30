// Bar.tsx — v3's parts of the top bar (D-082): the mode switch (Easy, Smart, Pro) and Compare,
// which splits the picture: the photo as taken on the left, the lit picture on the right, with a
// line to drag (for showing someone the difference).

import { signal } from '@preact/signals';
import { photo } from '../state.ts';
import { MODES, mode } from './mode.ts';

/** Where the split is, 0 to 1 across the stage, or null when off. */
export const split = signal<number | null>(null);

export function ModeSwitch() {
  return (
    <div class="modes" role="tablist" aria-label="Mode">
      {MODES.map((m) => (
        <button key={m.id} role="tab" aria-selected={mode.value === m.id} class={mode.value === m.id ? 'current' : ''} data-mode={m.id}
          title={m.help} onClick={() => (mode.value = m.id)}>{m.label}</button>
      ))}
    </div>
  );
}

export function CompareButton() {
  const on = split.value !== null;
  return (
    <button disabled={!photo.value} class={on ? 'current' : ''} data-action="compare" title="Split the picture: the photo as taken on the left, lit on the right; drag the line"
      onClick={() => (split.value = on ? null : 0.5)}>Compare</button>
  );
}

/** The line over the picture, dragged to move the split. */
export function SplitLine() {
  const x = split.value;
  if (x === null) return null;
  const move = (e: PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    split.value = Math.min(0.98, Math.max(0.02, (e.clientX - box.left) / box.width));
  };
  return (
    <div class="split" style={{ left: `${x * 100}%` }}
      onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={(e) => { if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) move(e); }}>
      <span class="split-tag left">Photo</span><span class="split-tag right">Lit</span><i />
    </div>
  );
}
