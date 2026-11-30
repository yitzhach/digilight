// strips.ts — a photo decoded a few rows at a time, resampled as it comes (docs/phase-8.md
// section 4): rows are pushed in order, and each strip of output rows is made by core's own
// area average once the rows it reads are in, then those rows are let go. The pixels are the
// ones one resample of the whole photo gives; only the rows a strip reads are ever held.

import { resampleRegion, rowsRead } from 'core';
import type { Pixels } from './jpeg.ts';

const STRIP = 32;

export class Strips {
  private buf: Uint8ClampedArray;
  private top = 0; // the photo row buf starts at
  private count = 0; // rows in buf
  private y = 0; // the next output row
  private readonly out: Uint8ClampedArray;
  private readonly row: number;
  readonly SW: number; readonly SH: number; readonly W: number; readonly H: number;

  constructor(SW: number, SH: number, W: number, H: number) {
    this.SW = SW; this.SH = SH; this.W = W; this.H = H;
    this.row = SW * 4;
    this.out = new Uint8ClampedArray(W * H * 4);
    this.buf = new Uint8ClampedArray(this.row * Math.min(SH, Math.ceil((STRIP * SH) / H) + 4));
  }

  /** `n` photo rows (each SW RGBA pixels), the next in order. */
  push(rows: Uint8Array | Uint8ClampedArray, n: number): void {
    if (this.W === this.SW && this.H === this.SH) { // the photo's own size: copied as it is
      this.out.set(rows.subarray(0, n * this.row), (this.top + this.count) * this.row);
      this.count += n;
      return;
    }
    for (let k = 0; k < n; k++) {
      if (this.count * this.row >= this.buf.length) this.grow();
      this.buf.set(rows.subarray(k * this.row, (k + 1) * this.row), this.count * this.row);
      this.count++;
      this.emit();
    }
  }

  private grow(): void {
    const b = new Uint8ClampedArray(this.buf.length * 2);
    b.set(this.buf);
    this.buf = b;
  }

  /** Every strip whose rows are all in, then the rows no later strip reads are dropped. */
  private emit(): void {
    while (this.y < this.H) {
      const m = Math.min(STRIP, this.H - this.y), { hi } = rowsRead(this.SH, this.H, this.y, m);
      if (this.top + this.count < hi) return;
      const r = resampleRegion({ data: this.buf.subarray(0, this.count * this.row), width: this.SW, height: this.SH, top: this.top }, this.W, this.H, 0, this.y, this.W, m);
      this.out.set(r.data, this.y * this.W * 4);
      this.y += m;
      if (this.y >= this.H) return;
      const { lo } = rowsRead(this.SH, this.H, this.y, Math.min(STRIP, this.H - this.y)), drop = Math.min(this.count, Math.max(0, lo - this.top));
      if (drop) { this.buf.copyWithin(0, drop * this.row, this.count * this.row); this.count -= drop; this.top += drop; }
    }
  }

  done(): Pixels {
    const own = this.W === this.SW && this.H === this.SH;
    if ((own && this.count !== this.SH) || (!own && this.y !== this.H)) throw new Error('the photo ended before its last row');
    return { data: this.out, width: this.W, height: this.H };
  }
}
