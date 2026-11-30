// jpeg.ts — a JPEG to RGBA pixels in the Worker, without sharp (docs/phase-8.md section 5):
// libjpeg-turbo in WebAssembly (wasm/build.sh), decoding straight to 1/2, 1/4 or 1/8 size when
// the photo is larger than needed, so a large photo is never held whole. A new instance for
// each photo, so its memory goes when the photo is done. EXIF orientation is applied here.

import { orientation, turn } from './meta.ts';

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }
export interface JpegInfo { width: number; height: number; progressive: boolean; grey: boolean }

let module: WebAssembly.Module | null = null;
/** The compiled decoder: the Worker imports the .wasm as a module; Node passes its bytes. */
export function useJpegModule(m: WebAssembly.Module): void { module = m; }

interface Exports {
  memory: WebAssembly.Memory; _initialize(): void;
  dl_out(): number; dl_alloc(n: number): number; dl_release(p: number): void; dl_decode(src: number, len: number, denom: number): number;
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

function run(bytes: Uint8Array, denom: number): { ex: Exports; out: Uint32Array } {
  const ex = instance(), src = ex.dl_alloc(bytes.length);
  if (!src) throw new Error('out of memory for the photo file');
  new Uint8Array(ex.memory.buffer, src, bytes.length).set(bytes);
  ex.dl_decode(src, bytes.length, denom);
  ex.dl_release(src);
  return { ex, out: new Uint32Array(ex.memory.buffer, ex.dl_out(), 8) };
}

/** The size as stored (before EXIF orientation) and the kind, from the header alone. */
export function jpegInfo(bytes: Uint8Array): JpegInfo {
  const { out } = run(bytes, 0);
  return { width: out[0]!, height: out[1]!, progressive: out[4] === 1, grey: out[2] === 1 };
}

/** The smallest of 1, 1/2, 1/4, 1/8 whose long side is at least `maxSide` (1 when it is never). */
export function scaleFor(width: number, height: number, maxSide: number): number {
  const long = Math.max(width, height);
  let d = 1;
  while (d < 8 && Math.ceil(long / (d * 2)) >= maxSide) d *= 2;
  return d;
}

/** Decodes at 1/denom size (libjpeg's own scaling) and turns it upright by its EXIF. */
export function decodeJpeg(bytes: Uint8Array, maxSide = Infinity): Pixels & { denom: number } {
  const info = jpegInfo(bytes), denom = scaleFor(info.width, info.height, maxSide);
  const { ex, out } = run(bytes, denom);
  const w = out[0]!, h = out[1]!;
  if (out[5]) throw new Error('Could not read the JPEG: the file is damaged or cut short.'); // as sharp refuses it
  const data = new Uint8ClampedArray(ex.memory.buffer, out[6]!, w * h * 4); // no copy: the instance is this photo's
  for (let p = 3; p < data.length; p += 4) data[p] = 255;
  return { ...turn({ data, width: w, height: h }, orientation(bytes)), denom };
}
