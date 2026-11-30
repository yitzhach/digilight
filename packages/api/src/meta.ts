// meta.ts — what a JPEG's own segments say (docs/phase-8.md section 5): its EXIF orientation and
// its ICC profile; and turning pixels upright as the app shows them (as sharp's autoOrient does).

import type { Pixels } from './jpeg.ts';

/** The JPEG's segments before its image data: marker and contents. */
function* segments(b: Uint8Array): Generator<{ marker: number; data: Uint8Array }> {
  if (b[0] !== 0xff || b[1] !== 0xd8) return;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda || marker === 0xd9) return; // image data: no more metadata
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    yield { marker, data: b.subarray(i + 4, Math.min(b.length, i + 2 + len)) };
    i += 2 + len;
  }
}
/** The stored size and kind from the frame header (SOF), or null when there is none. */
export function jpegFrame(b: Uint8Array): { width: number; height: number; progressive: boolean; components: number } | null {
  for (const { marker, data } of segments(b)) {
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && data.length >= 6)
      return { height: (data[1]! << 8) | data[2]!, width: (data[3]! << 8) | data[4]!, progressive: marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce, components: data[5]! };
  }
  return null;
}
const starts = (d: Uint8Array, s: string) => s.split('').every((c, k) => d[k] === c.charCodeAt(0));

/** EXIF orientation, 1 to 8 (1 when there is none). */
export function orientation(b: Uint8Array): number {
  for (const { marker, data } of segments(b)) if (marker === 0xe1 && starts(data, 'Exif\0\0')) return tiffOrientation(data.subarray(6));
  return 1;
}

/** The orientation in EXIF's TIFF block (a JPEG's APP1 after "Exif", a PNG's eXIf chunk). */
export function tiffOrientation(t: Uint8Array): number {
  if (t.length < 8) return 1;
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const le = t[0] === 0x49, u16 = (o: number) => v.getUint16(o, le), ifd = v.getUint32(4, le);
  if (ifd + 2 > t.length) return 1;
  for (let k = 0, n = u16(ifd); k < n && ifd + 2 + k * 12 + 12 <= t.length; k++) {
    const e = ifd + 2 + k * 12;
    if (u16(e) === 0x0112) { const o = u16(e + 8); return o >= 1 && o <= 8 ? o : 1; }
  }
  return 1;
}

/** The ICC profile from its APP2 parts, in order; null when there is none. */
export function jpegIcc(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [];
  for (const { marker, data } of segments(b)) {
    if (marker === 0xe2 && starts(data, 'ICC_PROFILE\0') && data.length > 14) parts[data[12]! - 1] = data.subarray(14);
  }
  const all = parts.filter(Boolean);
  if (!all.length) return null;
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** Pixels turned upright for an EXIF orientation (2 to 8 mirror and turn; 1 is as stored). */
export function turn(img: Pixels, o: number): Pixels {
  if (o <= 1 || o > 8) return img;
  const { width: w, height: h, data: s } = img, swap = o >= 5;
  const W = swap ? h : w, H = swap ? w : h, d = new Uint32Array(W * H), src = new Uint32Array(s.buffer, s.byteOffset, w * h);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // (x, y) upright comes from (sx, sy) as stored.
    let sx: number, sy: number;
    switch (o) {
      case 2: sx = w - 1 - x; sy = y; break;
      case 3: sx = w - 1 - x; sy = h - 1 - y; break;
      case 4: sx = x; sy = h - 1 - y; break;
      case 5: sx = y; sy = x; break;
      case 6: sx = y; sy = h - 1 - x; break;
      case 7: sx = w - 1 - y; sy = h - 1 - x; break;
      default: sx = w - 1 - y; sy = x; break; // 8
    }
    d[y * W + x] = src[sy * w + sx]!;
  }
  return { data: new Uint8ClampedArray(d.buffer), width: W, height: H };
}
