// photo.ts — a photo file to the copy the hosted DigiLight works on (docs/phase-8.md sections 3 to
// 5): a JPEG or PNG (by its bytes) of up to 25 MB and 40 MP, upright by its EXIF. A photo whose
// long side is over the limit (2048 px for the light, 1024 with Texture) is decoded at 1/2, 1/4
// or 1/8 size and then resampled in strips of rows by core's own area average to the limit, so
// it is never held whole; up to the limit it is the app's own pixels.

import { iccKind, resampleRegion, type Space } from 'core';
import type { Decoded } from '../../mcp/src/image-io.ts';
import { decodeJpeg, jpegInfo, type Pixels } from './jpeg.ts';
import { jpegIcc, orientation, tiffOrientation, turn } from './meta.ts';
import { decodePng, isPng, pngInfo } from './png.ts';

export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_PIXELS = 40e6;
export const LIGHT_LIMIT = 2048;
export const TEXTURE_LIMIT = 1024;

export interface Worked {
  /** The working copy (its image), with the file's SHA-256 and the copy's pixels'. */
  photo: Decoded;
  /** The file's own size, upright. */
  file: { width: number; height: number };
  /** The profile a picture is written with (any but sRGB's), or null. */
  icc: Uint8Array | null;
  warnings: string[];
}

export const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (b: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));

/** The size with the long side `long`, as core's thumbnail rounds it. */
export function fitLong(w: number, h: number, long: number): { width: number; height: number } {
  if (Math.max(w, h) <= long) return { width: w, height: h };
  return w >= h ? { width: long, height: Math.max(1, Math.round((long * h) / w)) } : { width: Math.max(1, Math.round((long * w) / h)), height: long };
}

/** `src` resampled to W x H in strips of rows: the same pixels as one resample, with the
 *  intermediate of a strip (its source rows x W x 24 bytes) instead of the whole photo's. */
export function resampleStrips(src: Pixels, W: number, H: number, rows = 64): Pixels {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += rows) {
    const n = Math.min(rows, H - y);
    out.set(resampleRegion(src, W, H, 0, y, W, n).data, y * W * 4);
  }
  return { data: out, width: W, height: H };
}

const KIND_HELP = 'Send a JPEG or PNG photo (HEIC, WebP and TIFF: save it as JPEG or PNG first).';

/** The working copy of a photo file, its long side at most `limit`. */
export async function readPhoto(bytes: Uint8Array, name: string, limit: number): Promise<Worked> {
  if (bytes.length > MAX_BYTES) throw new Error(`The photo is ${(bytes.length / 1048576).toFixed(1)} MB; the hosted DigiLight takes up to 25 MB.`);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8, png = isPng(bytes);
  if (!jpeg && !png) throw new Error(`"${name}" is not a JPEG or PNG. ${KIND_HELP}`);
  let w: number, h: number, icc: Uint8Array | null, o: number;
  if (jpeg) { const i = jpegInfo(bytes); w = i.width; h = i.height; icc = jpegIcc(bytes); o = orientation(bytes); }
  else { const i = await pngInfo(bytes); w = i.width; h = i.height; icc = i.icc; o = i.exif ? tiffOrientation(i.exif) : 1; }
  if (w * h > MAX_PIXELS) throw new Error(`The photo is ${(w * h / 1e6).toFixed(1)} MP; the hosted DigiLight takes up to 40 MP.`);
  const file = o >= 5 ? { width: h, height: w } : { width: w, height: h };
  let img: Pixels = jpeg ? decodeJpeg(bytes, limit) : turn(await decodePng(bytes, limit), o);
  const size = fitLong(file.width, file.height, limit);
  if (img.width !== size.width || img.height !== size.height) img = resampleStrips(img, size.width, size.height);
  else if (jpeg && o <= 1) img = { ...img, data: img.data.slice() }; // off the decoder's memory
  const kind = icc ? iccKind(icc) : 'srgb', space: Space = kind === 'display-p3' || kind === 'wide' ? 'display-p3' : 'srgb';
  const warnings: string[] = [];
  if (kind === 'wide' || kind === 'other') warnings.push('The photo\'s colour profile is neither sRGB nor Display P3: it is worked in its own colours and the picture carries the same profile, where DigiLight on a computer converts it first. For the app\'s exact colours, send it as sRGB or Display P3.');
  if (size.width !== file.width) warnings.push(`The photo is ${file.width} x ${file.height} px; the hosted DigiLight works on a ${size.width} x ${size.height} copy (${limit} px at most${limit === TEXTURE_LIMIT ? ' with Texture' : ''}), so the picture is close to the app's, not identical. For full size, use DigiLight on a computer.`);
  return {
    photo: { image: img, space, name, sha256: await sha256(bytes), pixelsSha256: await sha256(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length)) },
    file, icc: kind === 'srgb' ? null : icc, warnings,
  };
}
