// api.ts — window.digilight: the commands (§7) for scripts and AI agents in the page. Each one
// changes the document through core's commands and updates the screen. `open` also takes a
// File, Blob or URL; `export` renders, encodes and returns the picture and its record.

import type { ExportOptions } from './io/export.ts';
import { exportPicture } from './io/export.ts';
import { exportNow } from './panel/ExportPanel.tsx';
import { cmd, doc, openFile, photo, pictureReady, run } from './state.ts';
import { lastMeasure, measureFromSources } from './truerelief.ts';
import { isProject } from './io/project.ts';
import { openProject, projectFile } from './projects.ts';
import { applyToMore } from './batch.ts';
import { autoLight } from './v3/smart.ts';
import { mode, type Mode } from './v3/mode.ts';
import type { Goal } from 'core';

type Fn = (...a: never[]) => unknown;
const wrap = <F extends Fn>(f: F) => ((...a: Parameters<F>) => {
  let out: unknown, err: unknown;
  run(() => { try { out = f(...a); } catch (e) { err = e; throw e; } });
  if (err) throw err;
  return out;
}) as F;

async function blobOf(src: Blob | string, name?: string): Promise<Blob> {
  if (typeof src === 'string') {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`could not fetch ${src}: ${r.status}`);
    return new File([await r.blob()], name ?? (src.split('/').pop() || 'photo'), { type: r.headers.get('content-type') ?? '' });
  }
  if (!(src instanceof Blob)) throw new Error('a photo is a File, a Blob or a URL in the app');
  return src;
}
type SideSource = { src: Blob | string; from?: number; elevation?: number; lamp?: { left: number; above: number; out: number } };

export function installApi(): void {
  const api = {
    async open(src: Blob | string, name?: string) {
      src = await blobOf(src, name);
      if (await isProject(src as Blob & { name?: string })) await openProject(src, name);
      else await openFile(src, name);
      const p = photo.value;
      if (!p) throw new Error('the photo did not open (see the message on screen)');
      return { width: p.image.width, height: p.image.height, space: p.space, sha256: p.sha256, looks: cmd.looks().map((l) => l.id) };
    },
    getDoc: () => cmd.getDoc(),
    setDoc: wrap(cmd.setDoc),
    get: (path: string) => cmd.get(path),
    set: wrap(cmd.set),
    describe: () => cmd.describe(),
    getSettings: (opts?: { relief?: boolean }) => cmd.getSettings(opts),
    applySettings: wrap(cmd.applySettings),
    looks: () => cmd.looks(),
    /** Smart (v3, D-082): autoLight({goal, pick}) ranks the looks for this photo and a goal
     *  (natural, gallery, dramatic, texture, warm, cool), applies the best (or pick, 0-based; -1
     *  none) as one undo step, and returns the suggestions with a sentence on why each. */
    autoLight: (opts: { goal?: Goal; pick?: number } = {}) => autoLight(opts.goal, opts.pick ?? 0),
    /** v3's mode: mode() reads it, mode('easy' | 'smart' | 'pro') sets it. */
    mode: (m?: Mode) => { if (m) mode.value = m; return mode.value; },
    applyLook: wrap(cmd.applyLook),
    addLight: wrap(cmd.addLight),
    updateLight: wrap(cmd.updateLight),
    removeLight: wrap(cmd.removeLight),
    setRelief: wrap(cmd.setRelief),
    /** Crop and straighten (Phase 6b): crop([[x, y] top left, top right, bottom right, bottom
     *  left]) in the file's pixels, or crop(null); resolves with the document once the picture is made. */
    async crop(corners: Parameters<typeof cmd.crop>[0]) {
      wrap(cmd.crop)(corners);
      await pictureReady();
      return cmd.getDoc();
    },
    /** True Relief (§7, D-043): measureRelief({photos: [{src, from?, elevation?, lamp?}], widthCm?}),
     *  src a File, Blob or URL. Measures in a worker and switches Texture to the measurement. */
    async measureRelief(opts: { photos: SideSource[]; widthCm?: number }) {
      if (!photo.value) throw new Error('open a photo first');
      const photos = await Promise.all(opts.photos.map(async ({ src, ...p }) => ({ ...p, src: await blobOf(src) })));
      const r = await measureFromSources({ photos, ...(opts.widthCm ? { widthCm: opts.widthCm } : {}) });
      return { ...r, doc: cmd.getDoc() };
    },
    /** The measured height (16 bits between lo and hi) and how it was measured, or null. */
    getMeasured() {
      const m = cmd.getMeasured();
      return m && { ...m, how: lastMeasure.value };
    },
    render: (opts?: Parameters<typeof cmd.render>[0]) => cmd.render(opts),
    /** Renders and returns {blob, record, name}; `download: true` also saves them. */
    async export(opts: ExportOptions & { download?: boolean } = {}) {
      if (opts.download) return exportNow(opts);
      if (!photo.value || !doc.value) throw new Error('open a photo first');
      return exportPicture(photo.value, doc.value, opts);
    },
    /** The open photo, its document and measured height as a `.digilight` File (Phase 6b). */
    saveProject: () => projectFile(),
    /** Lights and finish of the open photo onto other photos; a zip of the pictures (Phase 6b). */
    applyToMore: (srcs: (Blob | string)[], opts?: { format?: 'jpeg' | 'png' }) =>
      Promise.all(srcs.map((s) => blobOf(s))).then((files) => applyToMore(files, opts)),
    undo: wrap(cmd.undo),
    redo: wrap(cmd.redo),
    reset: wrap(cmd.reset),
  };
  (window as unknown as { digilight: typeof api }).digilight = api;
}
