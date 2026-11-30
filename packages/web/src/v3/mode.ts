// mode.ts — v3's three ways to work (D-081): Easy (looks, brightness, save), Smart (the app
// picks the light for a goal and says why; AI agents run the same), Pro (every control, expert
// on). v3 shows with ?v3 in the address (kept on this device until ?v2); without it the app is
// as it was, so the live site does not change until Isaac says so.

import { effect, signal } from '@preact/signals';
import { expert } from '../state.ts';

export type Mode = 'easy' | 'smart' | 'pro';
export const MODES: readonly { id: Mode; label: string; help: string }[] = [
  { id: 'easy', label: 'Easy', help: 'Looks, brightness and save: the fewest controls' },
  { id: 'smart', label: 'Smart', help: 'The app picks the light for your goal and says why' },
  { id: 'pro', label: 'Pro', help: 'Every control, lights by hand, texture, finish, expert settings' },
];

const KEY_ON = 'digilight.v3', KEY_MODE = 'digilight.mode';
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null): void => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } };

function v3On(): boolean {
  const q = new URLSearchParams(location.search);
  if (q.has('v2')) { write(KEY_ON, null); return false; }
  if (q.has('v3')) { write(KEY_ON, '1'); return true; }
  return read(KEY_ON) === '1';
}
export const v3 = v3On();
const saved = read(KEY_MODE), asked = new URLSearchParams(location.search).get('mode');
const first = (m: string | null): m is Mode => m === 'easy' || m === 'smart' || m === 'pro';
export const mode = signal<Mode>(first(asked) ? asked : first(saved) ? saved : 'smart');

/** Pro shows the expert settings; the others never do. */
let wasExpert = expert.peek();
effect(() => {
  const m = mode.value;
  if (!v3) return;
  write(KEY_MODE, m);
  if (m === 'pro') { if (!expert.peek()) expert.value = wasExpert = true; }
  else { wasExpert = expert.peek() || wasExpert; expert.value = false; }
});
