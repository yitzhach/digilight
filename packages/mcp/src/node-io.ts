// node-io.ts — the session's files and encoders on this computer (Phase 7, split out in Phase 8):
// photos and projects read from disk, previews and pictures encoded with sharp.

import { readFile } from 'node:fs/promises';
import { decodePhoto, previewFile } from './image-io.ts';
import { exportPicture, openSource, writeExport } from './picture.ts';
import type { SessionIO } from './session.ts';

export const nodeIO: SessionIO = {
  preview: previewFile,
  openSource,
  async readPhoto(path) {
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(await readFile(path)); } catch { throw new Error(`No file at ${path}`); }
    return decodePhoto(bytes, path.split(/[\\/]/).pop() ?? path);
  },
  async exportTo(path, photo, picture, doc, height, opts) {
    const { file, record } = await exportPicture(photo, picture, doc, height, opts);
    const json = await writeExport(path, file, record);
    return { text: `Saved ${path} (${record.picture.width} x ${record.picture.height}, ${record.picture.format.toUpperCase()}) and its record ${json}.\nPicture pixels SHA-256 ${record.picture.pixelsSha256}.` };
  },
};
