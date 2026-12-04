// Panel.tsx — the 320 px panel (§8): Looks, Lights, Texture, Finish, Export, and the Expert
// controls switch. On a phone it is a sheet at the bottom with one tab per section.

import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { expert, photo } from '../state.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { Finish } from './Finish.tsx';
import { watchSliders } from './hold.ts';
import { Lights } from './Lights.tsx';
import { Looks } from './Looks.tsx';
import { Texture } from './Texture.tsx';

const TABS = [['looks', 'Looks', Looks], ['lights', 'Lights', Lights], ['texture', 'Texture', Texture], ['finish', 'Finish', Finish], ['export', 'Export', ExportPanel]] as const;
const tab = signal<(typeof TABS)[number][0]>('looks');

export function Panel() {
  const el = useRef<HTMLElement>(null), t = tab.value;
  // A new tab starts at its top (on a phone the sheet is one scroller for every tab).
  useEffect(() => { if (el.current) el.current.scrollTop = 0; }, [t]);
  // While a slider is dragged the panel fades but for it, and the picture shows whole (hold.ts).
  useEffect(() => watchSliders(el.current!), []);
  if (!photo.value) return <aside class="panel" ref={el} />;
  return (
    <aside class="panel" ref={el}>
      <nav class="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} class={tab.value === id ? 'current' : ''} onClick={() => (tab.value = id)}>{label}</button>
        ))}
      </nav>
      {TABS.map(([id, , Section]) => <div key={id} class={`tab${tab.value === id ? ' current' : ''}`}><Section /></div>)}
      <label class="control switch expert-switch" title="Show every setting (mainly for fine control and AI agents)">
        <input type="checkbox" checked={expert.value} onChange={() => (expert.value = !expert.value)} />
        <span>Expert controls</span>
      </label>
    </aside>
  );
}
