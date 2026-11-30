import { expect, test } from 'vitest';
import { analyse, createCommands, GOALS, lookOf } from '../src/index.ts';

/** A photo with stripes: vertical (strokes up and down) or horizontal, at a grey level. */
function stripes(vertical: boolean, level = 140, W = 240, H = 180) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = vertical ? x : y, v = level + ((t >> 2) % 2 ? 30 : -30), p = 4 * (y * W + x);
    data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
  }
  return { data, width: W, height: H, sha256: 'd'.repeat(64) };
}

test('analyse reads the strokes\' direction and the brightness', () => {
  const v = analyse(stripes(true)), h = analyse(stripes(false));
  expect(v.strokeAngle).toBeGreaterThan(80); expect(v.strokeAngle).toBeLessThan(100);
  expect(h.strokeAngle < 10 || h.strokeAngle > 170).toBe(true);
  expect(v.strokeStrength).toBeGreaterThan(0.8);
  expect(Math.abs(v.tiltX)).toBeLessThan(0.05);
});

test('suggest ranks looks for every goal, changes nothing, and never offers Original', () => {
  const c = createCommands();
  c.open(stripes(true));
  const before = c.getDoc();
  for (const goal of GOALS) {
    const r = c.suggest({ goal });
    expect(r.suggestions.length).toBe(4);
    expect(r.suggestions.map((s) => s.look)).not.toContain('original');
    for (let i = 1; i < r.suggestions.length; i++) expect(r.suggestions[i]!.score).toBeGreaterThanOrEqual(r.suggestions[i - 1]!.score);
    for (const s of r.suggestions) expect(s.why.length).toBeGreaterThan(10);
  }
  expect(c.getDoc()).toEqual(before);
  expect(() => c.suggest({ goal: 'nope' as never })).toThrow(/goal/);
}, 60_000); // six goals: about 3 s here, 6.9 s on CI's runner (11-30)

test('the same photo gives the same suggestions', () => {
  const a = createCommands(), b = createCommands();
  a.open(stripes(true)); b.open(stripes(true));
  const strip = (r: ReturnType<typeof a.suggest>) => r.suggestions.map(({ image: _i, ...s }) => s);
  expect(strip(a.suggest({ goal: 'gallery' }))).toEqual(strip(b.suggest({ goal: 'gallery' })));
});

test('texture: the light rakes across the strokes, and Texture comes on', () => {
  for (const vertical of [true, false]) {
    const c = createCommands();
    c.open(stripes(vertical));
    const top = c.suggest({ goal: 'texture' }).suggestions[0]!;
    expect(top.look).toBe(vertical ? 'raking-left' : 'raking-top');
    const d = c.applySuggestion(top);
    expect(d.relief.mode).toBe('estimated');
  }
});

test('a dark photo is brightened; applying is one undo step and reads back as the look', () => {
  const c = createCommands();
  c.open(stripes(true, 50));
  const s = c.suggest({ goal: 'natural' }).suggestions[0]!;
  expect(s.exposure).toBeGreaterThan(0.3);
  const d = c.applySuggestion(s);
  expect(d.finish.exposure).toBe(s.exposure);
  expect(lookOf(d)).toMatchObject({ id: s.look, flip: s.flip });
  c.undo();
  expect(c.getDoc().lights).toEqual([]);
  expect(c.getDoc().finish.exposure).toBe(0);
});
