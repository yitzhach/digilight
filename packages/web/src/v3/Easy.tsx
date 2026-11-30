// Easy.tsx — v3 Easy mode (D-082): the looks, how strong, which side, Brightness, Texture on or
// off, and one Save button. Everything else is in Pro.

import { cmd, run, shown } from '../state.ts';
import { Slider } from '../panel/controls.tsx';
import { Looks } from '../panel/Looks.tsx';
import { SaveButton } from './Save.tsx';
import { mode } from './mode.ts';

export function TextureSwitch() {
  const r = shown.value!.relief, on = r.mode !== 'off', measured = cmd.getMeasured() !== null;
  return (
    <label class="control switch" title="Let the light show the surface's relief">
      <input type="checkbox" checked={on} onChange={() => run(() => cmd.setRelief({ mode: on ? 'off' : measured ? 'measured' : 'estimated' }))} />
      <span>Texture {measured ? '(measured)' : '(estimated: can look gritty)'}</span>
    </label>
  );
}

export function Brightness() {
  return <Slider path="finish.exposure" label="Brightness" help="Brighter or darker overall; the whites stay protected"
    min={-100} max={100} step={1} toValue={(t) => t / 50} fromValue={(v) => v * 50} format={(t) => (t > 0 ? `+${Math.round(t)}` : String(Math.round(t)))} />;
}

export function Easy() {
  return (
    <div class="v3-panel" data-mode="easy">
      <Looks flipLabel="Light from the other side" />
      <section>
        <h2>Adjust</h2>
        <Brightness />
        <TextureSwitch />
      </section>
      <SaveButton />
      <p class="hint">Want the light picked for you? <button class="link" onClick={() => (mode.value = 'smart')}>Smart</button>. Lamps by hand, texture, finish: <button class="link" onClick={() => (mode.value = 'pro')}>Pro</button>.</p>
    </div>
  );
}
