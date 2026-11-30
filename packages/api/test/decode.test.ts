// The Worker's decoders give the app's pixels: JPEG (libjpeg-turbo in WebAssembly) bit for bit as
// sharp reads it, upright by EXIF, at 1/2 to 1/8 when asked; PNG of every kind as sharp reads it;
// its PNG out reads back the same; strips resample as one resample does.

import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { resampleRegion } from 'core';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { FIX } from './setup.ts';
import { decodeJpeg, scaleFor } from '../src/jpeg.ts';
import { jpegIcc } from '../src/meta.ts';
import { crc32, decodePng, encodePng } from '../src/png.ts';
import { readPhoto } from '../src/photo.ts';
import { Strips } from '../src/strips.ts';

const raw = async (b: Uint8Array) => {
  const { data, info } = await sharp(b, { autoOrient: true, ignoreIcc: true }).ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  for (let p = 3; p < data.length; p += 4) data[p] = 255;
  return { data, width: info.width, height: info.height };
};
const same = (a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));

test('JPEG: the same pixels as sharp, upright by EXIF; scaled decodes at the size libjpeg gives', async () => {
  for (const f of ['door-flat.jpg', 'lintel-iphone-p3.jpg', 'door-exif-rotated.jpg', 'painting.jpg']) {
    const b = new Uint8Array(readFileSync(FIX + f)), d = decodeJpeg(b), s = await raw(b);
    expect([d.width, d.height]).toEqual([s.width, s.height]);
    expect(same(d.data, s.data), f).toBe(true);
  }
  const b = new Uint8Array(readFileSync(FIX + 'painting.jpg')); // 1932 x 2576
  expect(scaleFor(1932, 2576, 1024)).toBe(2);
  expect(scaleFor(1932, 2576, 600)).toBe(4);
  expect(scaleFor(8000, 6000, 1024)).toBe(4);
  expect(scaleFor(800, 600, 1024)).toBe(1);
  const h = decodeJpeg(b, 1024);
  expect([h.width, h.height, h.denom]).toEqual([768, 1024, 2]); // 1/2 by libjpeg, then to 1024
  expect(jpegIcc(new Uint8Array(readFileSync(FIX + 'lintel-iphone-p3.jpg')))?.length).toBeGreaterThan(100);
  expect(() => decodeJpeg(b.subarray(0, 2000))).toThrow(/Could not read the JPEG/);
});

/** A PNG with the given rows (filter byte first), written here so every kind can be made. */
function png(w: number, h: number, depth: number, colour: number, rows: Uint8Array, extra: [string, Uint8Array][] = [], interlace = 0): Uint8Array {
  const chunk = (t: string, d: Uint8Array) => {
    const c = Buffer.alloc(12 + d.length); c.writeUInt32BE(d.length, 0); c.write(t, 4, 'latin1'); Buffer.from(d).copy(c, 8);
    c.writeUInt32BE((crc32(c.subarray(4, 8 + d.length)) ^ 0xffffffff) >>> 0, 8 + d.length); return c;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = colour; ihdr[12] = interlace;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))]));
}
function rowsOf(w: number, h: number, bytesPerRow: number, seed: number): Uint8Array {
  const r = new Uint8Array(h * (bytesPerRow + 1));
  let s = seed;
  for (let y = 0; y < h; y++) { r[y * (bytesPerRow + 1)] = y % 5; for (let i = 1; i <= bytesPerRow; i++) { s = (s * 1103515245 + 12345) >>> 0; r[y * (bytesPerRow + 1) + i] = s >>> 24; } }
  void w; return r;
}

test('PNG: grey, palette, RGB, alpha, 1 to 16 bits, all five filters, as sharp reads them', async () => {
  const w = 37, h = 23, cases: [number, number, number][] = [[8, 2, 3], [8, 6, 4], [8, 0, 1], [8, 4, 2], [16, 2, 3], [16, 6, 4], [16, 0, 1], [1, 0, 1], [2, 0, 1], [4, 0, 1], [8, 3, 1], [4, 3, 1], [2, 3, 1], [1, 3, 1]];
  const plte = new Uint8Array(256 * 3).map((_, i) => (i * 37) & 255);
  for (const [depth, colour, ch] of cases) {
    const b = png(w, h, depth, colour, rowsOf(w, h, Math.ceil((w * ch * depth) / 8), depth * 10 + colour), colour === 3 ? [['PLTE', plte.subarray(0, 3 << depth)]] : []);
    const s = await raw(b).catch((e: Error) => { throw new Error(`${depth}/${colour}: ${e.message}`); }), d = await decodePng(b);
    expect([d.width, d.height]).toEqual([s.width, s.height]);
    expect(same(d.data, s.data), `depth ${depth} colour ${colour}`).toBe(true);
  }
  const inter = png(4, 4, 8, 2, rowsOf(4, 4, 12, 1), [], 1);
  await expect(decodePng(inter)).rejects.toThrow(/interlaced/);
  const cut = png(w, h, 8, 2, rowsOf(w, h, w * 3, 1)).subarray(0, 120);
  await expect(decodePng(cut)).rejects.toThrow(/Could not read the PNG/);
});

test('PNG out: sharp reads back the same pixels, with the profile given; reduced decodes average blocks', async () => {
  const b = new Uint8Array(readFileSync(FIX + 'door-flat-crop.jpg')), img = decodeJpeg(b);
  const icc = jpegIcc(new Uint8Array(readFileSync(FIX + 'lintel-iphone-p3.jpg')))!;
  const file = await encodePng(img, icc), back = await raw(file);
  expect(same(back.data, img.data)).toBe(true);
  expect((await sharp(file).metadata()).icc?.length).toBe(icc.length);
  const half = await decodePng(file, Math.ceil(Math.max(img.width, img.height) / 2));
  expect([half.width, half.height, half.denom]).toEqual([Math.ceil(img.width / 2), Math.ceil(img.height / 2), 2]);
  const q = (img.width + 1) * 4; // block (0, 0): mean of 4 pixels
  expect(half.data[0]).toBe(Math.round((img.data[0]! + img.data[4]! + img.data[img.width * 4]! + img.data[q]!) / 4));
});

test('strips of rows resample as one resample does; a photo over the limit is worked at the limit', async () => {
  const img = decodeJpeg(new Uint8Array(readFileSync(FIX + 'painting.jpg')));
  for (const [W, H, n] of [[768, 1024, 7], [1500, 2000, 64], [97, 131, 1]] as const) {
    const whole = resampleRegion(img, W, H, 0, 0, W, H), s = new Strips(img.width, img.height, W, H);
    for (let y = 0; y < img.height; y += n) s.push(img.data.subarray(y * img.width * 4), Math.min(n, img.height - y));
    expect(same(whole.data, s.done().data), `${W} x ${H}`).toBe(true);
  }
  const big = await sharp(readFileSync(FIX + 'painting.jpg')).resize(1000).rotate(90).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const turned = decodeJpeg(new Uint8Array(big), 700), ref = await raw(new Uint8Array(big));
  expect([turned.width, turned.height]).toEqual([700, Math.round((700 * ref.height) / ref.width)]);
  const w = await readPhoto(new Uint8Array(readFileSync(FIX + 'painting.jpg')), 'painting.jpg', 1024);
  expect([w.photo.image.width, w.photo.image.height]).toEqual([768, 1024]);
  expect(w.file).toEqual({ width: 1932, height: 2576 });
  expect(w.warnings.join(' ')).toMatch(/works on a 768 x 1024 copy/);
  const p3 = await readPhoto(new Uint8Array(readFileSync(FIX + 'lintel-iphone-p3.jpg')), 'p3.jpg', 2048);
  expect(p3.photo.space).toBe('display-p3');
  expect(p3.icc).not.toBeNull();
  await expect(readPhoto(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]), 'x.webp', 2048)).rejects.toThrow(/not a JPEG or PNG/);
});
