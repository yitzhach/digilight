// jpeg.ts — a JPEG to RGBA pixels in the Worker, without sharp (docs/phase-8.md section 5):
// libjpeg-turbo in WebAssembly (wasm/build.sh), decoding straight to 1/2, 1/4 or 1/8 size when
// the photo is larger than needed, a few rows at a time into the copy asked for (strips.ts), so a
// large photo is never held whole. A new instance for each photo, so its memory goes with it.
// EXIF orientation is applied here, to the finished copy.

import { jpegFrame, orientation, turn } from './meta.ts';
import { Strips } from './strips.ts';

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }
export interface JpegInfo { width: number; height: number; progressive: boolean; grey: boolean }

let module: WebAssembly.Module | null = null;
/** The compiled decoder: the Worker imports the .wasm as a module; Node passes its bytes. */
export function useJpegModule(m: WebAssembly.Module): void { module = m; }

interface Exports {
  memory: WebAssembly.Memory; _initialize(): void;
  dl_out(): number; dl_alloc(n: number): number; dl_release(p: number): void;
  dl_begin(src: number, len: number, denom: number): number; dl_rows(n: number): number; dl_end(): void;
}

function instance(): Exports {
  if (!module) throw new Error('the JPEG decoder is not loaded');
  let ex: Exports | null = null;
  const text = (p: number) => { const b = new Uint8Array(ex!.memory.buffer, p); return new TextDecoder().decode(b.subarray(0, b.indexOf(0))); };
  const wasi = {
    environ_sizes_get: (c: number, s: number) => { new Uint32Array(ex!.memory.buffer, c, 1)[0] = 0; new Uint32Array(ex!.memory.buffer, s, 1)[0] = 0; return 0; },
    environ_get: () => 0, fd_close: () => 0, fd_seek: () => 0, fd_write: () => 0,
    proc_exit: () => { throw new Error('the JPEG decoder stopped'); },
  };
  const inst = new WebAssembly.Instance(module, { env: { dl_fail: (p: number) => { throw new Error(`Could not read the JPEG: ${text(p)}.`); } }, wasi_snapshot_preview1: wasi });
  ex = inst.exports as unknown as Exports;
  ex._initialize();
  return ex;
}

/** The decoder started on `bytes` at 1/denom (0: the header only). */
function begin(bytes: Uint8Array, denom: number): { ex: Exports; out: () => Uint32Array } {
  const ex = instance(), src = ex.dl_alloc(bytes.length);
  if (!src) throw new Error('out of memory for the photo file');
  new Uint8Array(ex.memory.buffer, src, bytes.length).set(bytes);
  ex.dl_begin(src, bytes.length, denom);
  return { ex, out: () => new Uint32Array(ex.memory.buffer, ex.dl_out(), 8) };
}

/** The size as stored (before EXIF orientation) and the kind, from the frame header alone. */
export function jpegInfo(bytes: Uint8Array): JpegInfo {
  const f = jpegFrame(bytes);
  if (!f || !f.width || !f.height) throw new Error('Could not read the JPEG: it has no frame header.');
  return { width: f.width, height: f.height, progressive: f.progressive, grey: f.components === 1 };
}

/** The smallest of 1, 1/2, 1/4, 1/8 whose long side is at least `maxSide` (1 when it is never). */
export function scaleFor(width: number, height: number, maxSide: number): number {
  const long = Math.max(width, height);
  let d = 1;
  while (d < 8 && Math.ceil(long / (d * 2)) >= maxSide) d *= 2;
  return d;
}

/** The size with the long side `long`, as core's thumbnail rounds it. */
export function fitLong(w: number, h: number, long: number): { width: number; height: number } {
  if (Math.max(w, h) <= long) return { width: w, height: h };
  return w >= h ? { width: long, height: Math.max(1, Math.round((long * h) / w)) } : { width: Math.max(1, Math.round((long * w) / h)), height: long };
}

/** Decodes upright, its long side at most `maxSide`: libjpeg's own scaling to the smallest of 1/2
 *  to 1/8 at least that long, then core's area average to exactly that. */
export function decodeJpeg(bytes: Uint8Array, maxSide = Infinity): Pixels & { denom: number } {
  const info = jpegInfo(bytes), denom = scaleFor(info.width, info.height, maxSide), o = orientation(bytes);
  const { ex, out } = begin(bytes, denom), dw = out()[0]!, dh = out()[1]!;
  const up = fitLong(o >= 5 ? dh : dw, o >= 5 ? dw : dh, maxSide), tw = o >= 5 ? up.height : up.width, th = o >= 5 ? up.width : up.height;
  const strips = new Strips(dw, dh, tw, th);
  for (let n; (n = ex.dl_rows(64)) > 0;) {
    if (out()[5]) throw new Error('Could not read the JPEG: the file is damaged or cut short.'); // as sharp refuses it
    strips.push(new Uint8Array(ex.memory.buffer, out()[6]!, n * dw * 4), n);
  }
  if (out()[5]) throw new Error('Could not read the JPEG: the file is damaged or cut short.');
  ex.dl_end();
  const img = strips.done();
  for (let p = 3; p < img.data.length; p += 4) img.data[p] = 255;
  return { ...turn(img, o), denom };
}
