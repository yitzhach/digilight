// picture.ts — the picture a hosted call makes (POST /v1/render and export_image): rendered as
// the app's export renders it, written as PNG (the photo's own profile when it is not sRGB), with
// its record and the numbers of a 640 px render against the photo's.

import { guardKappa, measuredRelief, metrics, neutralDoc, pictureStats, render, type Metrics } from 'core';
import { makeRecord, renderPicture, type ExportRecord } from '../../mcp/src/render.ts';
import type { Hosted } from './hosted.ts';
import { LIGHT_LIMIT, sha256, TEXTURE_LIMIT } from './photo.ts';
import { encodePng } from './png.ts';

export interface Made { png: Uint8Array; record: ExportRecord; metrics: Metrics; warnings: string[] }

export async function makePicture(h: Hosted, width?: number): Promise<Made> {
  const { session, worked: w } = h, cmd = session.cmd, d = cmd.getDoc(), picture = cmd.picture(), height = cmd.getMeasured();
  if (width !== undefined && (!Number.isInteger(width) || width < 1)) throw new Error('width must be a whole number of pixels.');
  if (width !== undefined && width > d.photo.width) {
    const limit = d.relief.mode === 'off' ? LIGHT_LIMIT : TEXTURE_LIMIT;
    throw new Error(w.file.width > w.photo.image.width || w.file.height > w.photo.image.height
      ? `The hosted DigiLight renders this photo up to ${d.photo.width} px wide (${limit} px on the long side${d.relief.mode === 'off' ? '' : ' with Texture'}). For full size, use DigiLight on a computer.`
      : `width is at most the picture's own, ${d.photo.width} px.`);
  }
  const img = renderPicture(picture, d, height, width);
  const png = await encodePng(img, w.icc);
  const reduced = w.photo.image.width !== w.file.width || w.photo.image.height !== w.file.height;
  const record = makeRecord(w.photo, h.document(), img, 'png', 1, await sha256(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length)), await sha256(png),
    reduced ? { width: w.photo.image.width, height: w.photo.image.height } : undefined);
  const small = Math.min(640, d.photo.width), kappa = guardKappa(picture, d), opts = { width: small };
  const relief = d.relief.mode === 'measured' && height ? { relief: measuredRelief(height) } : {};
  const m = metrics(render(picture, d, { ...opts, kappa, ...relief }), pictureStats(render(picture, neutralDoc(d.photo), opts)), kappa);
  return { png, record, metrics: m, warnings: [...h.notes, ...m.warnings] };
}
