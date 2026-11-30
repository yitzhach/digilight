// hosted.ts — one request's photo and document as a Phase 7 session (docs/phase-8.md section 3).
// Stateless: the photo comes with every call (a URL or base64), with the document the agent has;
// a session is made for the call and dropped after it. A document of this photo is moved onto the
// working copy (its crop scaled) and back to the file's size in the reply, so the app opens it as
// it is; anything else goes on as Paste settings does. A measured Texture is measured again from
// its side-lit photos (`sidelit`) on the calls that render; the others keep it as given.

import { cropSize, type Corners, type Doc, type SidePhoto } from 'core';
import { Session, type SessionIO } from '../../mcp/src/session.ts';
import { encodePng } from './png.ts';
import { readPhoto, TEXTURE_LIMIT, LIGHT_LIMIT, MAX_BYTES, type Worked } from './photo.ts';

export interface PhotoRef { photoUrl?: unknown; photoBase64?: unknown }
export interface SideRef extends PhotoRef { from?: unknown; elevation?: unknown }
export interface Bytes { bytes: Uint8Array; name: string }

/** A photo's bytes: https URL (25 MB, 10 s) or base64. */
export async function fetchPhoto(ref: PhotoRef, what = 'photo'): Promise<Bytes> {
  if (typeof ref.photoBase64 === 'string' && ref.photoBase64) {
    const s = ref.photoBase64.replace(/^data:[^,]*,/, '');
    if (s.length > (MAX_BYTES * 4) / 3 + 4) throw new Error(`The ${what} is over 25 MB.`);
    let bin: string;
    try { bin = atob(s.replace(/\s+/g, '')); } catch { throw new Error(`photoBase64 of the ${what} is not base64.`); }
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return { bytes: b, name: `${what}` };
  }
  if (typeof ref.photoUrl !== 'string' || !ref.photoUrl) throw new Error(`Give the ${what} as photoUrl (https) or photoBase64.`);
  let url: URL;
  try { url = new URL(ref.photoUrl); } catch { throw new Error(`photoUrl of the ${what} is not a web address.`); }
  if (url.protocol !== 'https:') throw new Error(`photoUrl of the ${what} must start with https://.`);
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'follow' }).catch((e: unknown) => {
    throw new Error(`Could not fetch the ${what} from ${url.host}: ${(e as Error).name === 'TimeoutError' ? 'no answer in 10 s' : (e as Error).message}.`);
  });
  if (!res.ok) throw new Error(`Could not fetch the ${what} from ${url.host}: it answered ${res.status}.`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error(`The ${what} is over 25 MB.`);
  const reader = res.body!.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_BYTES) { await reader.cancel(); throw new Error(`The ${what} is over 25 MB.`); }
    parts.push(value);
  }
  const b = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { b.set(p, at); at += p.length; }
  return { bytes: b, name: decodeURIComponent(url.pathname.split('/').pop() || what) };
}

const b64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export { b64 };

/** The Worker's session parts: PNG pictures (no JPEG encoder here), nothing on disk. */
const io = (w: Worked): SessionIO => ({
  hosted: true, previewWidth: 1024,
  preview: async (img) => ({ data: await encodePng(img, w.icc), mimeType: 'image/png' }),
});

/** Whether anything in the call turns Texture on: then the photo is worked at 1024 px. */
export const wantsTexture = (args: unknown): boolean =>
  /"(relief\.)?mode"\s*:\s*"(estimated|measured)"/.test(typeof args === 'string' ? args : JSON.stringify(args ?? null).replace(/\\"/g, '"'));

const scaleCorners = (c: Corners, k: number, round: boolean): Corners =>
  c.map(([x, y]) => [round ? Math.round(x * k * 1000) / 1000 : x * k, round ? Math.round(y * k * 1000) / 1000 : y * k]) as Corners;

/** `photo` moved to a file of size [W, H] from one of [w, h] (k = W / w). */
function resize(photo: Doc['photo'], W: number, H: number, k: number, round: boolean): Doc['photo'] {
  const p = { ...photo };
  if (p.crop) {
    const corners = scaleCorners(p.crop.corners, k, round), s = cropSize(corners);
    p.crop = { corners, source: [W, H] }; p.width = s.width; p.height = s.height;
  } else { p.width = W; p.height = H; }
  return p;
}

export interface Hosted {
  session: Session; worked: Worked;
  /** What open_image says of the photo. */
  openText: string;
  /** The document now, at the file's size (what the app opens). */
  document(): Doc;
  notes: string[];
  /** A measured Texture given on a call that does not render: kept in the reply unless the call
   *  sets Texture's mode itself. */
  keepMeasured: boolean;
}

export interface OpenOptions {
  photo: Bytes; document?: unknown; sidelit?: (Bytes & { from?: number; elevation?: number })[];
  /** The call renders (preview, compare, export, measure): a measured Texture is measured again. */
  renders: boolean; texture: boolean;
  /** POST /v1/render: side-lit photos given mean a measured Texture, whatever the document says. */
  measureSidelit?: boolean;
}

/** The session for one call: the working copy open, the document on it. */
export async function openHosted(o: OpenOptions): Promise<Hosted> {
  const limit = o.texture || o.sidelit?.length ? TEXTURE_LIMIT : LIGHT_LIMIT;
  const w = await readPhoto(o.photo.bytes, o.photo.name, limit), session = new Session(io(w)), notes = [...w.warnings];
  const openText = session.openPhoto({ photo: w.photo, doc: null, height: null, project: false }).text;
  const { width: fw, height: fh } = w.file, { width: ww, height: wh } = w.photo.image;
  let input = o.document;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { throw new Error('document is not JSON.'); } }
  const given = input && typeof input === 'object' ? ((input as { document?: unknown }).document ?? input) as Partial<Doc> : null;
  let measured = false;
  if (given?.photo && typeof given.photo === 'object' && given.photo.sha256 === w.photo.sha256) {
    const src = given.photo.crop?.source ?? [given.photo.width, given.photo.height];
    let k: number;
    if (src[0] === fw && src[1] === fh) k = ww / fw;
    else if (src[0] === ww && src[1] === wh) k = 1;
    else throw new Error(`The document is for this photo at ${src[0]} x ${src[1]} px; the file is ${fw} x ${fh}.`);
    const doc = { ...given, photo: { ...resize(given.photo, ww, wh, k, false), space: w.photo.space } } as Doc;
    measured = doc.relief?.mode === 'measured' || (!!o.measureSidelit && !!o.sidelit?.length);
    session.cmd.load(measured ? { ...doc, relief: { ...doc.relief, mode: 'off' } } : doc);
    if (measured && o.renders) {
      if (!o.sidelit?.length) throw new Error('This document has a measured Texture: give its side-lit photos (sidelit) with each call that renders, or set_relief mode "off".');
      await measure(session, o.sidelit, limit);
      session.cmd.setRelief({ depth: doc.relief.depth, shadows: doc.relief.shadows });
      measured = false;
    } else if (measured) notes.push('The measured Texture is kept as given; it is measured again from sidelit on the calls that render.');
  } else if (given) {
    // Settings for this photo: Texture keeps its mode (a measured one is measured again below).
    const m = (given as Partial<Doc>).relief?.mode === 'measured' || (!!o.measureSidelit && !!o.sidelit?.length);
    session.cmd.applySettings(given, { keepTexture: true });
    if (m && o.renders) {
      if (!o.sidelit?.length) throw new Error('These settings have a measured Texture: give its side-lit photos (sidelit) with each call that renders, or set_relief mode "off".');
      const r = session.cmd.getDoc().relief;
      await measure(session, o.sidelit, limit);
      if ((given as Partial<Doc>).relief) session.cmd.setRelief({ depth: r.depth, shadows: r.shadows });
    }
  }
  // Texture on at the light's size (a document the call's words did not show): again at Texture's.
  if (o.renders && limit === LIGHT_LIMIT && session.cmd.getDoc().relief.mode !== 'off' && Math.max(ww, wh) > TEXTURE_LIMIT) return openHosted({ ...o, texture: true });
  const h: Hosted = {
    session, worked: w, openText, notes, keepMeasured: measured,
    document() {
      const d = session.cmd.getDoc();
      const out = { ...d, photo: ww === fw && wh === fh ? d.photo : resize(d.photo, fw, fh, fw / ww, true) };
      if (h.keepMeasured && out.relief.mode === 'off') out.relief = { ...out.relief, mode: 'measured' };
      return out;
    },
  };
  return h;
}

/** True Relief from side-lit photos, each reduced like the flat photo. */
export async function measure(session: Session, sidelit: NonNullable<OpenOptions['sidelit']>, limit: number): Promise<string> {
  const side: SidePhoto[] = [];
  for (const s of sidelit) {
    const w = await readPhoto(s.bytes, s.name, limit);
    side.push({ image: w.photo.image, ...(s.from === undefined ? {} : { from: s.from }), ...(s.elevation === undefined ? {} : { elevation: s.elevation }) });
  }
  return session.measureWith(side, undefined, () => undefined).text;
}
