// SmartPanel.tsx — v3 Smart mode (D-082): pick a goal; the app reads the photo, lights it and
// says why in a sentence; three more choices below, each one tap. Then Brightness and Save.

import { GOAL_LABELS, GOALS } from 'core';
import { busy, look } from '../state.ts';
import { Thumb } from '../panel/Looks.tsx';
import { Brightness, TextureSwitch } from './Easy.tsx';
import { SaveButton } from './Save.tsx';
import { mode } from './mode.ts';
import { autoLight, choose, goal, result, thinking } from './smart.ts';
import { say } from '../state.ts';
import { useRef } from 'preact/hooks';
import { applyToMoreNow } from '../batch.ts';
import { offerFile } from '../io/offer.ts';

const go = (g = goal.value) => void autoLight(g).catch((e: Error) => say(`Smart could not light this photo: ${e.message}`, true));

export function SmartPanel() {
  const r = result.value, l = look.value, g = goal.value;
  // The pick still on the picture (not changed by hand or by Undo since).
  const on = r ? r.suggestions.findIndex((s) => l && s.look === l.id && s.flip === l.flip && Math.abs(s.strength - l.strength) < 1e-6) : -1;
  const s = r && on >= 0 ? r.suggestions[on] : null;
  return (
    <div class="v3-panel" data-mode="smart">
      <section>
        <h2>What should it look like?</h2>
        <div class="goals">
          {GOALS.map((id) => (
            <button key={id} class={`chip${g === id ? ' current' : ''}`} data-goal={id} disabled={thinking.value} onClick={() => go(id)}>{GOAL_LABELS[id]}</button>
          ))}
        </div>
        <button class="primary big" data-action="smart" disabled={thinking.value || busy.value !== null} onClick={() => go()}>
          {thinking.value ? 'Reading your photo…' : r ? 'Light it again' : 'Light it for me'}
        </button>
        <p class="why" data-why aria-live="polite">
          {thinking.value ? 'Trying every look on your photo…' : s ? s.why : r ? 'You changed the light since; tap a choice to go back to one.' : 'Pick a goal: the app tries every look on your photo and keeps the best.'}
        </p>
      </section>
      {r && (
        <section>
          <h2>Other choices</h2>
          <div class="looks">
            {r.suggestions.map((x, i) => (
              <button key={`${x.look}-${i}`} class={`look${i === on ? ' current' : ''}`} data-suggestion={i} onClick={() => choose(i)} title={x.why}>
                <Thumb img={x.image} />
                <span>{x.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>Adjust</h2>
        <Brightness />
        <TextureSwitch />
      </section>
      <SaveButton />
      <MorePhotos />
      <p class="hint">Move the lamps yourself in <button class="link" onClick={() => (mode.value = 'pro')}>Pro</button>.</p>
    </div>
  );
}

/** Several more photos, each lit by Smart for the goal on its own, saved as one zip. */
function MorePhotos() {
  const many = useRef<HTMLInputElement>(null), g = goal.value;
  return (
    <section>
      <h2>More photos</h2>
      <button data-action="smart-more" disabled={busy.value !== null} onClick={() => many.current!.click()}
        title="Choose photos of other pieces: Smart lights each one for this goal, at full size, in one zip">Light more photos: {GOAL_LABELS[g]}…</button>
      <input ref={many} type="file" multiple hidden data-input="smart-many" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
        onChange={(e) => {
          const fs = Array.from((e.target as HTMLInputElement).files ?? []);
          (e.target as HTMLInputElement).value = '';
          if (fs.length) void applyToMoreNow(fs, offerFile, say, g);
        }} />
    </section>
  );
}
