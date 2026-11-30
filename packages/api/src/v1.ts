// v1.ts — POST /v1/render (docs/phase-8.md section 3): multipart (a `photo` file, a `document`
// JSON field, `width`) or JSON ({ photoUrl | photoBase64, document, width }). Gives the PNG, or with
// "Accept: application/json" { image (base64), record, metrics, warnings }.

import { b64, fetchPhoto, openHosted, wantsTexture, type Bytes } from './hosted.ts';
import { makePicture } from './picture.ts';

const bad = (message: string) => Object.assign(new Error(message), { status: 400 });
const file = async (f: FormDataEntryValue | null, what: string): Promise<Bytes> => {
  if (!f || typeof f === 'string') throw bad(`${what} must be a file.`);
  return { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name || what };
};

export async function render(req: Request): Promise<Response> {
  try {
    const type = req.headers.get('content-type') ?? '';
    let photo: Bytes, document: unknown, width: number | undefined;
    if (type.startsWith('multipart/form-data')) {
      const form = await req.formData();
      photo = await file(form.get('photo'), 'photo');
      const d = form.get('document');
      document = typeof d === 'string' && d ? d : undefined;
      const w = form.get('width');
      width = typeof w === 'string' && w ? Number(w) : undefined;
    } else if (type.startsWith('application/json')) {
      const j = await req.json().catch(() => { throw bad('The body is not JSON.'); }) as Record<string, unknown>;
      photo = await fetchPhoto(j).catch((e: Error) => { throw bad(e.message); });
      document = j.document; width = j.width === undefined ? undefined : Number(j.width);
    } else throw bad('Send multipart/form-data (a photo file) or application/json (photoUrl or photoBase64).');
    const t0 = performance.now();
    const h = await openHosted({ photo, document, renders: true, texture: wantsTexture(document) }).catch((e: Error) => { throw bad(e.message); });
    const t1 = performance.now();
    const m = await makePicture(h, width).catch((e: Error) => { throw bad(e.message); });
    // What the time went on (decoding and the document; rendering and the PNG), for the deploy check.
    const timing = `open;dur=${Math.round(t1 - t0)}, picture;dur=${Math.round(performance.now() - t1)}`;
    if ((req.headers.get('accept') ?? '').includes('application/json'))
      return Response.json({ image: b64(m.png), record: m.record, metrics: m.metrics, warnings: m.warnings }, { headers: { 'server-timing': timing } });
    return new Response(m.png as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/png', 'x-digilight-pixels-sha256': m.record.picture.pixelsSha256, 'server-timing': timing } });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return new Response(JSON.stringify({ error: { code: status === 400 ? 'bad_request' : 'internal', message: (e as Error).message } }), { status, headers: { 'content-type': 'application/json' } });
  }
}
