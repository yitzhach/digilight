// main.tsx — the one screen (§8): top bar, the picture with the versions strip under it, the
// panel, the version. Open by drop,
// paste or picker; keys B (Before, held), Z / Shift+Z (undo / redo, also with Cmd or Ctrl),
// Delete (remove the selected light), - 0 = (zoom out, fit, zoom in).

import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { installApi } from './api.ts';
import { Stage } from './canvas/Stage.tsx';
import { Versions } from './canvas/Versions.tsx';
import { zoomFit, zoomStep } from './canvas/Zoom.tsx';
import { cropping } from './canvas/Crop.tsx';
import { exportNow, ReadyLine } from './panel/ExportPanel.tsx';
import { openAny } from './projects.ts';
import { SettingsWindow } from './panel/Settings.tsx';
import { Panel } from './panel/Panel.tsx';
import { before, busy, cmd, notice, photo, progress, restore, run, say, selected } from './state.ts';
import { versionLabel } from './version.ts';
import { ModeSwitch, CompareButton } from './v3/Bar.tsx';
import { mode, v3 } from './v3/mode.ts';
import './style.css';

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox');

function App() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      // Cmd or Ctrl only with Z (undo / redo, as Z alone); other shortcuts stay the browser's.
      if (editable(e.target) || e.altKey || !photo.value || cropping.value || ((e.metaKey || e.ctrlKey) && k !== 'z')) return;
      if (k === 'b') { if (e.type === 'keydown') before.value = true; else before.value = false; return; }
      if (e.type !== 'keydown') return;
      if (k === 'z') run(() => (e.shiftKey ? cmd.redo() : cmd.undo()));
      else if ((k === 'delete' || k === 'backspace') && selected.value) { const id = selected.value; run(() => cmd.removeLight(id)); }
      else if (k === '-' || k === '_') zoomStep(-1);
      else if (k === '=' || k === '+') zoomStep(1);
      else if (k === '0') zoomFit();
      else return;
      e.preventDefault();
    };
    const drop = (e: DragEvent) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void openAny(f); };
    const over = (e: DragEvent) => e.preventDefault();
    const paste = (e: ClipboardEvent) => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); void openAny(f); } };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key);
    window.addEventListener('drop', drop); window.addEventListener('dragover', over);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key);
      window.removeEventListener('drop', drop); window.removeEventListener('dragover', over);
      window.removeEventListener('paste', paste);
    };
  }, []);
  const has = photo.value !== null, n = notice.value, pr = progress.value;
  return (
    <div class={`app${v3 ? ` v3 mode-${mode.value}` : ''}`}>
      <header class="bar">
        <strong class="brand">DigiLight{v3 && <sup>3</sup>}</strong>
        {v3 && <ModeSwitch />}
        <button onClick={() => input.current!.click()} title="Open a photo or a project (or drop or paste one)">Open</button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.digilight" hidden
          onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void openAny(f); (e.target as HTMLInputElement).value = ''; }} />
        <button disabled={!has} onClick={() => run(() => cmd.undo())} title="Undo (Z)">Undo</button>
        <button disabled={!has} data-bar="redo" onClick={() => run(() => cmd.redo())} title="Redo (Shift+Z)">Redo</button>
        <button disabled={!has} class={before.value ? 'current' : ''} title="Press and hold to see the photo as it was (B)"
          onPointerDown={() => (before.value = true)} onPointerUp={() => (before.value = false)} onPointerLeave={() => (before.value = false)}
          onPointerCancel={() => (before.value = false)} onContextMenu={(e) => e.preventDefault()}>Before</button>
        {v3 && <CompareButton />}
        <span class="grow">{pr === null && busy.value}</span>
        <button disabled={!has || busy.value !== null} data-bar="export" onClick={() => void exportNow()} title="Save the picture with the Export choices">Export</button>
      </header>
      {pr !== null && (
        <div class="progress" role="progressbar" aria-label={busy.value ?? 'Working'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * pr)}>
          <span>{busy.value ?? 'Working…'} {Math.round(100 * pr)}%</span><i style={{ width: `${100 * pr}%` }} />
        </div>
      )}
      <ReadyLine />
      {n && <div class={`notice${n.error ? ' error' : ''}`} role={n.error ? 'alert' : 'status'} onClick={() => (notice.value = null)} title="Tap to close">{n.text}</div>}
      <main>
        <div class="view"><Stage /><Versions /></div>
        <Panel />
      </main>
      <SettingsWindow />
      <footer class="version" title="Which update of DigiLight this is: when it was made, and its name">Version {versionLabel()}</footer>
    </div>
  );
}

// An error nothing caught still reaches the person, as a message.
window.addEventListener('error', (e) => say(`Something went wrong: ${e.message || 'an unknown error'}. If the picture looks wrong, reload the page.`, true));
window.addEventListener('unhandledrejection', (e) => say(`Something went wrong: ${(e.reason as Error)?.message ?? String(e.reason)}. If the picture looks wrong, reload the page.`, true));
installApi();
render(<App />, document.getElementById('app')!);
if (new URLSearchParams(location.search).has('bench')) void import('./bench.ts').then((b) => b.mountBench());
void restore();
