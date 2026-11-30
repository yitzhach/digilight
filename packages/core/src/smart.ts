// smart.ts — Smart mode (v3, D-082): reads the photo, tries every look both ways at a few
// strengths on a small copy, and ranks them for a goal by what can be measured: no new blown or
// crushed pixels, a sensible brightness, even light across the piece (or a pool of light, for
// drama), light raking across the strokes (for texture). Each suggestion is a look, its strength
// and flip, a Brightness (finish.exposure) that puts the picture at the photo's brightness, and,
// for the texture goal, Texture on. Ported in spirit from v1's Analyze (src/auto.js). Pure.

import { DEG, datan2, dexp2, dln } from './dmath.ts';
import { guardKappa } from './guard.ts';
import { LOOKS, withLook } from './looks.ts';
import { render } from './render.ts';
import { thumbnail, type Image } from './resample.ts';
import type { Doc } from './fields.ts';
import { decodeTable } from './srgb.ts';

export const GOALS = ['natural', 'gallery', 'dramatic', 'texture', 'warm', 'cool'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABELS: Record<Goal, string> = {
  natural: 'Natural', gallery: 'Gallery wall', dramatic: 'Dramatic', texture: 'Show the texture', warm: 'Warm', cool: 'Cool daylight',
};

/** What the photo is like, from a small copy (long side SMALL). Luma is display (0 to 255). */
export interface Analysis {
  p05: number; p50: number; p95: number; blown: number; crushed: number;
  /** log2 of the mean linear brightness, right over left and bottom over top: the photo's own
   *  light across the piece (0 = even). */
  tiltX: number; tiltY: number;
  /** Mean gradient over mean luma: how much fine detail and texture there is. */
  detail: number;
  /** The strokes' main direction (degrees, 0 = left to right, 90 = up and down) and how strongly
   *  they share it (0 to 1). */
  strokeAngle: number; strokeStrength: number;
  /** Warm (+) or cool (-) cast of the mid-tones, blue against red, log2. */
  cast: number;
}
export interface Suggestion {
  look: string; label: string; strength: number; flip: boolean; exposure: number;
  texture: 'off' | 'estimated' | 'measured' | 'keep';
  score: number; why: string;
  /** The small render it was judged on (for a thumbnail). */
  image: Image;
}
export interface SmartOptions { goal?: Goal; count?: number; hasMeasured?: boolean }

export const SMALL = 192;
/** Depth when the texture goal switches Texture on (commands.ts RELIEF_START's). */
const TEXTURE_START = 0.003;
const STRENGTHS = [0.7, 0.85, 1];
const LN2 = 0.6931471805599453;
const log2 = (x: number) => dln(x) / LN2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lin = (code: number) => decodeTable[code]!;

/** Mean linear luma of a picture's thirds and its middle and rim, and its display percentiles. */
interface Read { L: number; left: number; right: number; top: number; bottom: number; mid: number; rim: number; p50: number; blown: number; crushed: number }
/** Display luma code after multiplying the light by `gain` (an estimate of Brightness, read from
 *  a render without it, so each try is rendered once). */
function gainTable(gain: number): Uint8Array {
  const t = new Uint8Array(256);
  for (let c = 0; c < 256; c++) {
    const v = lin(c) * gain;
    let lo = 0, hi = 255;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (lin(mid) < v) lo = mid + 1; else hi = mid; }
    t[c] = lo;
  }
  return t;
}
function read(img: Image, gain = 1): Read {
  const { data: d, width: W, height: H } = img, hist = new Uint32Array(256), map = gain === 1 ? null : gainTable(gain);
  let L = 0, l = 0, r = 0, t = 0, b = 0, m = 0, e = 0, nl = 0, nr = 0, nt = 0, nb = 0, nm = 0, ne = 0, hi = 0, lo = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = 4 * (y * W + x), v = gain * (0.2126 * lin(d[p]!) + 0.7152 * lin(d[p + 1]!) + 0.0722 * lin(d[p + 2]!));
    const Y0 = Math.round(0.2126 * d[p]! + 0.7152 * d[p + 1]! + 0.0722 * d[p + 2]!), Y = map ? map[Y0]! : Y0;
    hist[Y]!++; if (Y >= 250) hi++; else if (Y <= 5) lo++;
    L += v;
    const u = (x + 0.5) / W, w = (y + 0.5) / H;
    if (u < 1 / 3) { l += v; nl++; } else if (u > 2 / 3) { r += v; nr++; }
    if (w < 1 / 3) { t += v; nt++; } else if (w > 2 / 3) { b += v; nb++; }
    const k = Math.max(Math.abs(u - 0.5), Math.abs(w - 0.5));
    if (k < 0.2) { m += v; nm++; } else if (k > 0.38) { e += v; ne++; }
  }
  const n = W * H, f = 1e-4;
  let c = 0, p50 = 0;
  for (let i = 0; i < 256; i++) { c += hist[i]!; if (c >= n / 2) { p50 = i; break; } }
  return { L: L / n, left: l / nl + f, right: r / nr + f, top: t / nt + f, bottom: b / nb + f, mid: m / nm + f, rim: e / ne + f, p50, blown: hi / n, crushed: lo / n };
}
function pct(img: Image, q: number): number {
  const hist = new Uint32Array(256), d = img.data, n = img.width * img.height;
  for (let p = 0; p < d.length; p += 4) hist[Math.round(0.2126 * d[p]! + 0.7152 * d[p + 1]! + 0.0722 * d[p + 2]!)]!++;
  let c = 0;
  for (let i = 0; i < 256; i++) { c += hist[i]!; if (c >= n * q) return i; }
  return 255;
}

export function analyse(photo: Image): Analysis {
  const s = smallOf(photo), R = read(s), { data: d, width: W, height: H } = s;
  // The structure tensor of display luma: the main direction of the gradients is across the strokes.
  const Y = new Float64Array(W * H);
  let cr = 0, cb = 0, nc = 0;
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    Y[i] = 0.2126 * d[p]! + 0.7152 * d[p + 1]! + 0.0722 * d[p + 2]!;
    if (Y[i]! > 40 && Y[i]! < 220) { cr += lin(d[p]!); cb += lin(d[p + 2]!); nc++; }
  }
  let jxx = 0, jyy = 0, jxy = 0, g = 0, mean = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, gx = (Y[i + 1]! - Y[i - 1]!) / 2, gy = (Y[i + W]! - Y[i - W]!) / 2;
    jxx += gx * gx; jyy += gy * gy; jxy += gx * gy; g += Math.sqrt(gx * gx + gy * gy); mean += Y[i]!;
  }
  const tr = jxx + jyy + 1e-9, coh = Math.sqrt((jxx - jyy) * (jxx - jyy) + 4 * jxy * jxy) / tr;
  // Gradient direction (y down), then the strokes run at right angles to it.
  const across = 0.5 * datan2(2 * jxy, jxx - jyy) / DEG;
  const strokeAngle = Math.round(((((across + 90) % 180) + 180) % 180) * 10) / 10;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    p05: pct(s, 0.05), p50: R.p50, p95: pct(s, 0.95), blown: r2(R.blown * 100) / 100, crushed: r2(R.crushed * 100) / 100,
    tiltX: r2(log2(R.right / R.left)), tiltY: r2(log2(R.bottom / R.top)),
    detail: r2(g / (mean + 1e-9) * 10), strokeAngle, strokeStrength: r2(coh),
    cast: nc ? r2(log2((cr / nc + 1e-4) / (cb / nc + 1e-4))) : 0,
  };
}

/** How well each look suits a goal: added to the score (0 = a natural fit). */
const PRIOR: Record<Goal, Record<string, number>> = {
  natural: { gallery: 0, 'soft-window': 0.1, 'cool-daylight': 0.35, 'warm-evening': 0.35, spotlight: 0.7, 'raking-left': 1.2, 'raking-top': 1.2, dramatic: 1.1, candlelight: 1.3 },
  gallery: { gallery: 0, spotlight: 0.15, dramatic: 0.6, 'soft-window': 0.5, 'warm-evening': 0.7, 'cool-daylight': 0.6, 'raking-left': 1.2, 'raking-top': 1.2, candlelight: 1.2 },
  dramatic: { dramatic: 0, spotlight: 0.1, candlelight: 0.45, 'raking-left': 0.4, 'raking-top': 0.5, gallery: 0.9, 'warm-evening': 0.8, 'soft-window': 1, 'cool-daylight': 1.1 },
  texture: { 'raking-left': 0, 'raking-top': 0, 'soft-window': 0.6, dramatic: 0.6, 'warm-evening': 0.7, gallery: 0.9, spotlight: 1, 'cool-daylight': 1, candlelight: 1 },
  warm: { 'warm-evening': 0, candlelight: 0.15, gallery: 0.7, 'soft-window': 0.8, spotlight: 0.8, dramatic: 0.9, 'raking-left': 1.2, 'raking-top': 1.2, 'cool-daylight': 2 },
  cool: { 'cool-daylight': 0, 'soft-window': 0.25, gallery: 0.7, spotlight: 0.9, dramatic: 1, 'raking-left': 1.2, 'raking-top': 1.2, 'warm-evening': 2, candlelight: 2 },
};
/** The light's direction across the picture for a look (degrees, as stroke angles), or null. */
function lightAxis(look: string): number | null {
  const L = LOOKS.find((l) => l.id === look)?.lights[0];
  if (!L) return null;
  const dx = L.aim[0] - L.pos[0], dy = L.aim[1] - L.pos[1];
  if (Math.abs(dx) + Math.abs(dy) < 0.6) return null; // from the front: no direction to speak of
  return (((datan2(dy, dx) / DEG) % 180) + 180) % 180;
}

/** A look's name with left and right swapped, for a flipped look. */
const mirrored = (label: string) => label.replace(/\b(left|right)\b/, (w) => (w === 'left' ? 'right' : 'left'));

/** The brightness (finish.exposure, stops) that brings a render's median to the target. */
const TARGET = (a: Analysis, goal: Goal) => {
  const p = a.p50, base = p + 0.6 * (clamp(p, 95, 165) - p); // a dark or bright photo moves part way to a good middle
  return goal === 'dramatic' ? base * 0.82 : base;
};

const smalls = new WeakMap<Uint8ClampedArray, Image>();
/** The photo's small copy (long side SMALL), made once per photo. */
function smallOf(photo: Image): Image {
  let s = smalls.get(photo.data);
  if (!s) smalls.set(photo.data, s = thumbnail(photo, SMALL));
  return s;
}

/** Each try's render without Brightness, kept per photo and per everything else in the document
 *  (it does not depend on the goal): a second goal on the same photo is quick. */
const probes = new WeakMap<Uint8ClampedArray, { key: string; shots: Map<string, Image> }>();
function probeOf(small: Image, d: Doc, id: string): Image {
  const key = JSON.stringify({ ...d, ambient: null, lights: null, finish: { ...d.finish, exposure: 0 } });
  let c = probes.get(small.data);
  if (!c || c.key !== key) probes.set(small.data, c = { key, shots: new Map() });
  let img = c.shots.get(id);
  if (!img) c.shots.set(id, img = render(small, { ...d, finish: { ...d.finish, exposure: 0 } }, { kappa: 1 }));
  return img;
}

/** Ranks the looks for this photo and goal. `doc` gives the photo and keeps Finish but Brightness. */
export function suggest(photo: Image, doc: Doc, opts: SmartOptions = {}): { analysis: Analysis; goal: Goal; suggestions: Suggestion[] } {
  const goal = opts.goal ?? 'natural', count = opts.count ?? 4;
  if (!GOALS.includes(goal)) throw new Error(`goal must be one of ${GOALS.join(', ')}`);
  const a = analyse(photo), small = smallOf(photo), P = read(small);
  const sp = { ...doc.photo, width: small.width, height: small.height };
  delete (sp as { crop?: unknown }).crop;
  const base: Doc = { ...doc, photo: sp, relief: { ...doc.relief, mode: 'off' }, wall: { ...doc.wall, on: false } };
  const target = TARGET(a, goal), tLin = lin(Math.round(clamp(target, 1, 254)));
  const best = new Map<string, Suggestion>();
  for (const look of LOOKS) {
    if (look.id === 'original') continue;
    for (const flip of [false, true]) for (const strength of STRENGTHS) {
      const d0 = withLook(base, look.id, { strength, flip });
      const shot = probeOf(small, d0, `${look.id} ${flip} ${strength}`);
      const exposure = Math.round(clamp(log2(tLin / lin(Math.max(1, read(shot).p50))), -1, 1.5) * 20) / 20;
      const R = read(shot, dexp2(exposure));
      let score = (PRIOR[goal][look.id] ?? 1) + (flip ? 0.002 : 0); // a near tie keeps the look as drawn
      score += 300 * Math.max(0, R.blown - a.blown - 0.002) + 300 * Math.max(0, R.crushed - a.crushed - 0.002);
      score += 0.5 * Math.abs(exposure);
      // The light added, across the piece (the photo's own unevenness is mostly the art itself, as
      // v1 found, so it is taken out): ux, uy as log2 of right over left and bottom over top.
      const ux = log2(R.right / R.left) - a.tiltX, uy = log2(R.bottom / R.top) - a.tiltY;
      const pool = log2(R.mid / R.rim) - log2(P.mid / P.rim);
      // A side light on the side the photo was already lit from agrees with the photo's own shading.
      const agree = Math.abs(a.tiltX) >= 0.1 && ux * a.tiltX > 0.05 ? -0.15 : 0;
      if (goal === 'dramatic') score += 1.2 * Math.abs(pool - 0.9) + 0.4 * (1 - strength) + agree;
      else if (goal === 'gallery') score += 1.2 * Math.abs(ux) + 0.4 * Math.abs(uy) + 0.8 * Math.abs(pool - 0.35);
      else score += 0.9 * Math.abs(ux) + 0.5 * Math.abs(uy) + 0.6 * Math.max(0, pool - 0.4) + 0.3 * Math.abs(strength - 0.85) + agree;
      if (goal === 'texture') {
        const ax = lightAxis(look.id);
        // Light across the strokes shows them: the light's axis at right angles to the strokes.
        if (ax !== null) { const along = 1 - Math.abs(((ax - a.strokeAngle + 90) % 180 + 180) % 180 - 90) / 90; score += 3 * Math.min(1, 2 * a.strokeStrength) * along; }
      }
      const prev = best.get(look.id);
      if (!prev || score < prev.score) {
        const texture = goal === 'texture' ? (opts.hasMeasured ? 'measured' : 'estimated') : 'keep';
        best.set(look.id, { look: look.id, label: flip ? mirrored(look.label) : look.label, strength, flip, exposure, texture, score: Math.round(score * 1000) / 1000, why: '', image: shot });
      }
    }
  }
  const ranked = [...best.values()].sort((x, y) => x.score - y.score).slice(0, count);
  // The whites guard on the full photo, and the picture with its Brightness, for the ones offered.
  for (const s of ranked) {
    const d = withSuggestion(base, { ...s, texture: 'keep' });
    s.image = render(small, d, { kappa: 1 });
    const k = guardKappa(photo, withSuggestion(doc, s));
    if (k < 1) s.score = Math.round((s.score + 0.3 * (1 - k)) * 1000) / 1000;
    s.why = explain(a, s, goal);
  }
  ranked.sort((x, y) => x.score - y.score);
  return { analysis: a, goal, suggestions: ranked };
}

/** `doc` with a suggestion: the look's ambient and lights, Brightness, Texture for the texture goal. */
export function withSuggestion(doc: Doc, s: Pick<Suggestion, 'look' | 'strength' | 'flip' | 'exposure' | 'texture'>): Doc {
  const d = withLook(doc, s.look, { strength: s.strength, flip: s.flip });
  const out: Doc = { ...d, finish: { ...d.finish, exposure: s.exposure } };
  if (s.texture === 'estimated' || s.texture === 'measured') {
    const was = doc.relief.mode === 'off';
    out.relief = { ...doc.relief, mode: s.texture, ...(was ? { depth: TEXTURE_START, shadows: 0.55 } : {}) };
  } else if (s.texture === 'off') out.relief = { ...doc.relief, mode: 'off' };
  return out;
}

const side = (look: string, flip: boolean): string => {
  const L = LOOKS.find((l) => l.id === look)?.lights[0];
  if (!L) return '';
  const u = flip ? 1 - L.pos[0] : L.pos[0], v = L.pos[1];
  const h = u < 0.2 ? 'left' : u > 0.8 ? 'right' : '', w = v < 0 ? 'above' : v > 1 ? 'below' : '';
  return h && w ? `${w}, ${h === 'left' ? 'to the left' : 'to the right'}` : h ? `the ${h}` : w || 'the front';
};

/** One plain sentence: what was picked, and why. */
export function explain(a: Analysis, s: Suggestion, goal: Goal): string {
  const parts: string[] = [];
  const from = side(s.look, s.flip);
  parts.push(`${s.label} at ${Math.round(s.strength * 100)}%${from ? `, light from ${from}` : ''}`);
  const reasons: string[] = [];
  const L = LOOKS.find((l) => l.id === s.look)?.lights[0], u = L ? (s.flip ? 1 - L.pos[0] : L.pos[0]) : 0.5;
  if (Math.abs(a.tiltX) >= 0.1 && (u < 0.2 || u > 0.8) && (u < 0.5) === (a.tiltX < 0)) reasons.push(`your photo was already lit from the ${a.tiltX < 0 ? 'left' : 'right'}, so the new light agrees with its shading`);
  if (s.exposure >= 0.15) reasons.push(`brightened ${s.exposure.toFixed(2)} stops because the photo is on the dark side`);
  else if (s.exposure <= -0.15) reasons.push(`toned down ${(-s.exposure).toFixed(2)} stops to keep the brights`);
  if (goal === 'texture') {
    const dir = a.strokeAngle > 45 && a.strokeAngle < 135 ? 'up and down' : 'side to side';
    reasons.push(a.strokeStrength > 0.15 ? `the strokes run mostly ${dir}, so the light rakes across them` : 'the light rakes low across the surface');
  }
  if (goal === 'dramatic') reasons.push('a pool of light on the piece with the edges falling away');
  if (a.blown > 0.01) reasons.push('the photo already has some blown whites; they are kept no brighter');
  return `${parts.join('')}${reasons.length ? `: ${reasons.join('; ')}.` : '.'}`;
}
