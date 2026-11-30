// smart.ts (app) — Smart mode (D-082): runs core's suggest in a worker for the goal, applies the
// best as one undo step and keeps the alternatives (with their small pictures) for the panel.
// In Smart mode a newly opened photo is lit at once.

import { effect, signal } from '@preact/signals';
import { GOAL_LABELS, isNeutral, type Analysis, type Goal, type Suggestion } from 'core';
import { busy, cmd, doc, lastTap, photo, run, say } from '../state.ts';
import { suggestLooks } from '../workers/pool.ts';
import { mode, v3 } from './mode.ts';

export const goal = signal<Goal>('natural');
export const result = signal<{ sha: string; goal: Goal; analysis: Analysis; suggestions: Suggestion[]; picked: number } | null>(null);
export const thinking = signal(false);

/** The looks for `g`, the best applied (or `pick`, 0-based; -1 applies none). */
export async function autoLight(g: Goal = goal.value, pick = 0): Promise<{ analysis: Analysis; suggestions: Omit<Suggestion, 'image'>[]; picked: number }> {
  const d = doc.value, p = photo.value;
  if (!d || !p) throw new Error('open a photo first');
  goal.value = g; thinking.value = true;
  const was = busy.value;
  if (was === null) busy.value = `Finding the light: ${GOAL_LABELS[g]}…`;
  try {
    const r = await suggestLooks(d, g, cmd.getMeasured() !== null);
    if (photo.value !== p) throw new Error('another photo was opened');
    result.value = { sha: d.photo.sha256, goal: g, analysis: r.analysis, suggestions: r.suggestions, picked: -1 };
    if (pick >= 0) choose(pick);
    return { analysis: r.analysis, suggestions: r.suggestions.map(({ image: _i, ...s }) => s), picked: pick };
  } finally {
    thinking.value = false;
    if (was === null) busy.value = null;
  }
}

/** Applies alternative i of the last result (one undo step). */
export function choose(i: number): void {
  const r = result.value, s = r?.suggestions[i];
  if (!r || !s) return;
  lastTap.value = { id: s.look, strength: s.strength, flip: s.flip };
  if (run(() => cmd.applySuggestion(s)) !== undefined) result.value = { ...r, picked: i };
}

// A photo opened in Smart mode is lit at once (not a project or a saved one with its own light).
let lastSha = '';
effect(() => {
  const d = doc.value, m = mode.value;
  if (!v3 || !d || m !== 'smart') return;
  const sha = d.photo.sha256;
  if (sha === lastSha) return;
  lastSha = sha;
  if (result.peek()?.sha !== sha) result.value = null;
  if (isNeutral(d)) void autoLight().catch((e: Error) => say(`Smart could not light this photo: ${e.message}`, true));
});
