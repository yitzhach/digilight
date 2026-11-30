// png.ts — PNG in and out in the Worker, on its own DecompressionStream and CompressionStream
// (docs/phase-8.md section 5; no dependency). In: the five row filters; grey, palette, RGB, with
// or without alpha (dropped: DigiLight lights artwork, every pixel opaque); 1 to 16 bits (16 to 8
// by the high byte, as sharp reads them); its ICC profile and EXIF orientation. Rows are read one
// at a time into a copy reduced by 2, 4 or 8 (the mean of each block) when the photo is larger
// than needed, so a large photo is never held whole. Interlaced PNGs are refused. Out: RGB, 8 bits.

import { fitLong, scaleFor, type Pixels } from './jpeg.ts';
import { tiffOrientation, turn } from './meta.ts';
import { Strips } from './strips.ts';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPng = (b: Uint8Array): boolean => SIG.every((v, i) => b[i] === v);

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(b: Uint8Array, c = 0xffffffff): number {
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return c;
}

export interface PngInfo { width: number; height: number; depth: number; colour: number; interlace: number; icc: Uint8Array | null; exif: Uint8Array | null }

async function pipe(stream: CompressionStream | DecompressionStream, parts: Iterable<Uint8Array>, onChunk: (c: Uint8Array) => void): Promise<void> {
  const writer = stream.writable.getWriter(), reader = stream.readable.getReader();
  const writing = (async () => { for (const p of parts) await writer.write(p as Uint8Array<ArrayBuffer>); await writer.close(); })();
  writing.catch(() => undefined);
  for (;;) { const { done, value } = await reader.read(); if (done) break; onChunk(value as Uint8Array); }
  await writing;
}
async function inflate(b: Uint8Array): Promise<Uint8Array> {
  const out: Uint8Array[] = [];
  await pipe(new DecompressionStream('deflate'), [b], (c) => out.push(c));
  const all = new Uint8Array(out.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of out) { all.set(c, at); at += c.length; }
  return all;
}

/** The chunks: the header, palette, profile, EXIF, and the image data's parts. */
async function chunks(b: Uint8Array): Promise<{ info: PngInfo; palette: Uint8Array | null; idat: Uint8Array[] }> {
  if (!isPng(b)) throw new Error('not a PNG');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 8, info: PngInfo | null = null, palette: Uint8Array | null = null, icc: Uint8Array | null = null, exif: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (i + 12 <= b.length) {
    const len = v.getUint32(i), type = String.fromCharCode(...b.subarray(i + 4, i + 8)), data = b.subarray(i + 8, i + 8 + len);
    if (i + 12 + len > b.length) throw new Error('Could not read the PNG: the file is cut short.');
    if (type === 'IHDR') info = { width: v.getUint32(i + 8), height: v.getUint32(i + 12), depth: b[i + 16]!, colour: b[i + 17]!, interlace: b[i + 20]!, icc: null, exif: null };
    else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'eXIf') exif = data;
    else if (type === 'iCCP') { const z = data.indexOf(0); try { icc = await inflate(data.subarray(z + 2)); } catch { icc = null; } }
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!info || !idat.length) throw new Error('Could not read the PNG: no image in it.');
  info.icc = icc; info.exif = exif;
  return { info, palette, idat };
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The header alone (size, kind, profile, EXIF). */
export async function pngInfo(b: Uint8Array): Promise<PngInfo> { return (await chunks(b)).info; }

/** Decodes upright, its long side at most `maxSide`: rows averaged in blocks of 2, 4 or 8 (the
 *  smallest at least that long), then core's area average to exactly that, as they come. */
export async function decodePng(b: Uint8Array, maxSide = Infinity): Promise<Pixels & { denom: number; info: PngInfo }> {
  const { info, palette, idat } = await chunks(b), { width: W, height: H, depth, colour } = info;
  const ch = CHANNELS[colour];
  if (ch === undefined || ![1, 2, 4, 8, 16].includes(depth) || (colour === 3 && (!palette || depth === 16))) throw new Error('Could not read the PNG: an unknown kind of PNG.');
  if (info.interlace) throw new Error('This PNG is interlaced, which the hosted DigiLight cannot read: save it again without interlacing, or as a JPEG.');
  const d = scaleFor(W, H, maxSide), w = Math.ceil(W / d), h = Math.ceil(H / d);
  const bpp = Math.max(1, (ch * depth) >> 3), stride = Math.ceil((W * ch * depth) / 8);
  let prev = new Uint8Array(stride), row = new Uint8Array(stride);
  const o = info.exif ? tiffOrientation(info.exif) : 1, up = fitLong(o >= 5 ? h : w, o >= 5 ? w : h, maxSide);
  const strips = new Strips(w, h, o >= 5 ? up.height : up.width, o >= 5 ? up.width : up.height);
  const line = new Uint8ClampedArray(w * 4).fill(255), sum = d > 1 ? new Uint32Array(w * 3) : null;
  const max = (1 << Math.min(depth, 8)) - 1;
  const sample = (r: Uint8Array, x: number, c: number): number => { // channel c of pixel x, 0 to 255
    if (depth === 8) return r[x * ch + c]!;
    if (depth === 16) return r[(x * ch + c) * 2]!;
    const bit = (x * ch + c) * depth, v = (r[bit >> 3]! >> (8 - depth - (bit & 7))) & max;
    return colour === 3 ? v : Math.round((v * 255) / max);
  };
  let y = 0, filled = 0, filter = -1;
  const done = (): void => { // `row` is unfiltered row y
    for (let x = 0; x < W; x++) {
      let r: number, g: number, bl: number;
      if (colour === 3) { const k = sample(row, x, 0) * 3; r = palette![k] ?? 0; g = palette![k + 1] ?? 0; bl = palette![k + 2] ?? 0; }
      else if (ch < 3) r = g = bl = sample(row, x, 0);
      else { r = sample(row, x, 0); g = sample(row, x, 1); bl = sample(row, x, 2); }
      if (sum) { const q = Math.floor(x / d) * 3; sum[q]! += r; sum[q + 1]! += g; sum[q + 2]! += bl; }
      else { const q = x * 4; line[q] = r; line[q + 1] = g; line[q + 2] = bl; }
    }
    if (!sum) strips.push(line, 1);
    if (sum && (y % d === d - 1 || y === H - 1)) {
      const rows = y - Math.floor(y / d) * d + 1;
      for (let ox = 0; ox < w; ox++) {
        const n = rows * (Math.min(W, (ox + 1) * d) - ox * d), q = ox * 3, at = ox * 4;
        line[at] = Math.round(sum[q]! / n); line[at + 1] = Math.round(sum[q + 1]! / n); line[at + 2] = Math.round(sum[q + 2]! / n);
      }
      sum.fill(0);
      strips.push(line, 1);
    }
  };
  const unfilter = (): void => {
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp]! : 0, up = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
      let p = 0;
      switch (filter) {
        case 0: break;
        case 1: p = a; break;
        case 2: p = up; break;
        case 3: p = (a + up) >> 1; break;
        case 4: { const e = a + up - c, pa = Math.abs(e - a), pb = Math.abs(e - up), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; break; }
        default: throw new Error('Could not read the PNG: a row has an unknown filter.');
      }
      row[i] = (row[i]! + p) & 0xff;
    }
  };
  try {
    await pipe(new DecompressionStream('deflate'), idat, (c) => {
      for (let i = 0; i < c.length && y < H;) {
        if (filter < 0) { filter = c[i++]!; continue; }
        const n = Math.min(stride - filled, c.length - i);
        row.set(c.subarray(i, i + n), filled); filled += n; i += n;
        if (filled === stride) { unfilter(); done(); [prev, row] = [row, prev]; filled = 0; filter = -1; y++; }
      }
    });
  } catch (e) {
    if ((e as Error).message.startsWith('Could not read')) throw e;
    throw new Error('Could not read the PNG: its image data is damaged.');
  }
  if (y < H) throw new Error('Could not read the PNG: the file is cut short.');
  return { ...turn(strips.done(), o), denom: d, info };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const c = new Uint8Array(12 + data.length), v = new DataView(c.buffer);
  v.setUint32(0, data.length);
  for (let k = 0; k < 4; k++) c[4 + k] = type.charCodeAt(k);
  c.set(data, 8);
  v.setUint32(8 + data.length, (crc32(c.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return c;
}
const concat = (parts: Uint8Array[]): Uint8Array => {
  const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { o.set(p, at); at += p.length; }
  return o;
};
export async function deflate(b: Uint8Array | Iterable<Uint8Array>): Promise<Uint8Array> {
  const out: Uint8Array[] = [];
  await pipe(new CompressionStream('deflate'), b instanceof Uint8Array ? [b] : b, (c) => out.push(c));
  return concat(out);
}

/** RGBA8 pixels to an RGB PNG; `icc` (a Display P3 photo's own profile) is written with it. */
export async function encodePng(img: Pixels, icc?: Uint8Array | null): Promise<Uint8Array> {
  const { width: w, height: h, data } = img, stride = w * 3;
  function* rows(): Generator<Uint8Array> {
    let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
    const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride + 1));
    for (let y = 0; y < h; y++) {
      for (let x = 0, s = y * w * 4; x < w; x++, s += 4) { cur[x * 3] = data[s]!; cur[x * 3 + 1] = data[s + 1]!; cur[x * 3 + 2] = data[s + 2]!; }
      let best = 0, bestSum = Infinity;
      for (let f = 0; f < 5; f++) { // the filter with the least sum of absolute values (PNG's own advice)
        const o = cand[f]!;
        o[0] = f;
        let total = 0;
        for (let i = 0; i < stride; i++) {
          const a = i >= 3 ? cur[i - 3]! : 0, up = prev[i]!, c = i >= 3 ? prev[i - 3]! : 0;
          let p = 0;
          if (f === 1) p = a; else if (f === 2) p = up; else if (f === 3) p = (a + up) >> 1;
          else if (f === 4) { const e = a + up - c, pa = Math.abs(e - a), pb = Math.abs(e - up), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
          const v = (cur[i]! - p) & 0xff;
          o[i + 1] = v; total += v < 128 ? v : 256 - v;
        }
        if (total < bestSum) { bestSum = total; best = f; }
      }
      yield cand[best]!.slice();
      [prev, cur] = [cur, prev];
    }
  }
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const head = [new Uint8Array(SIG), chunk('IHDR', ihdr)];
  if (icc) head.push(chunk('iCCP', concat([new TextEncoder().encode('Display P3'), new Uint8Array([0, 0]), await deflate(icc)])));
  // The image data written straight into the file, its parts never joined first (memory, D-083).
  const z: Uint8Array[] = [];
  await pipe(new CompressionStream('deflate'), rows(), (c) => z.push(c));
  const n = z.reduce((t, c) => t + c.length, 0), end = chunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(head.reduce((t, c) => t + c.length, 0) + 12 + n + end.length), v2 = new DataView(out.buffer);
  let at = 0;
  for (const c of head) { out.set(c, at); at += c.length; }
  v2.setUint32(at, n); out.set([73, 68, 65, 84], at + 4);
  let crc = crc32(out.subarray(at + 4, at + 8));
  at += 8;
  for (const c of z) { out.set(c, at); at += c.length; crc = crc32(c, crc); }
  z.length = 0;
  v2.setUint32(at, (crc ^ 0xffffffff) >>> 0); at += 4;
  out.set(end, at);
  return out;
}
