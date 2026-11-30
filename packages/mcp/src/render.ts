// render.ts — the picture as the app's export makes it, and its record, with no file or encoder
// (BUILD.md Phase 7; Phase 8 shares it with the hosted Worker): the reference renderer, the
// guard's factor, the texture's maps, the wall. The record carries the document, the photo
// file's SHA-256 and its decoded pixels', the picture's pixels' and file's.

import { guardKappa, measuredRelief, render, renderWithWall, type Doc, type Image, type MeasuredHeight } from 'core';
import type { Decoded } from './image-io.ts';

export interface ExportRecord {
  app: 'DigiLight 2'; exported: string; document: Doc;
  photo: {
    name: string; sha256: string; pixelsSha256: string; width: number; height: number; space: string;
    /** Hosted (Phase 8): a photo over the size limit is worked from a reduced copy of this size,
     *  and pixelsSha256 is that copy's. */
    worked?: { width: number; height: number };
  };
  picture: { width: number; height: number; format: 'jpeg' | 'png'; quality?: number; pixelsSha256: string; fileSha256: string };
}

/** A photo, or a project's photo with its document and measured height. */
export interface Source { photo: Decoded; doc: Doc | null; height: MeasuredHeight | null; project: boolean }

export interface ExportOptions { width?: number; format?: 'jpeg' | 'png'; quality?: number }

/** The picture as the app's export renders it (`width`: the piece's, as there). */
export function renderPicture(picture: Image, doc: Doc, height: MeasuredHeight | null, width?: number): Image {
  const kappa = guardKappa(picture, doc);
  const relief = doc.relief.mode === 'measured' && height ? measuredRelief(height) : undefined;
  return (doc.wall.on ? renderWithWall : render)(picture, doc, { ...(width === undefined ? {} : { width }), kappa, ...(relief ? { relief } : {}) }); // tool:wall
}

/** The record of a picture made from `doc`, given the hashes of its pixels and file. */
export function makeRecord(photo: Decoded, doc: Doc, img: Image, format: 'jpeg' | 'png', quality: number, pixelsSha256: string, fileSha256: string, worked?: { width: number; height: number }): ExportRecord {
  return {
    app: 'DigiLight 2', exported: new Date().toISOString(), document: doc,
    photo: { name: photo.name, sha256: photo.sha256, pixelsSha256: photo.pixelsSha256, width: doc.photo.width, height: doc.photo.height, space: photo.space, ...(worked ? { worked } : {}) },
    picture: { width: img.width, height: img.height, format, ...(format === 'jpeg' ? { quality } : {}), pixelsSha256, fileSha256 },
  };
}
