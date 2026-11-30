// The Worker's routes in Node (the gate runs them in wrangler dev too, e2e/api.spec.ts): the key;
// a render gives the Node reference's pixels (PNG and a JPEG up to 2048 px); the MCP server
// through every tool, stateless, the document going back and forth; a larger photo is worked at
// the limit and its document stays the file's.

import { readFileSync } from 'node:fs';
import { createCommands, neutralDoc, render } from 'core';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { FIX } from './setup.ts';
import { encodePng as nodePng } from '../../../e2e/png.ts';
import { decodePhoto } from '../../mcp/src/image-io.ts';
import { exportPicture } from '../../mcp/src/picture.ts';
import { TOOLS as LOCAL_TOOLS } from '../../mcp/src/tools.ts';
import { handle } from '../src/routes.ts';

const KEY = 'k'.repeat(40), env = { DIGILIGHT_API_KEY: KEY };
const auth = { authorization: `Bearer ${KEY}` };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handle(new Request(`https://api.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth, ...headers }, body: JSON.stringify(body) }), env);

const door = new Uint8Array(readFileSync(FIX + 'door-flat-crop.jpg'));

/** The Node reference (Phase 7): the same photo, document and width through sharp's decoder. */
async function reference(bytes: Uint8Array, name: string, doc: (d: ReturnType<typeof createCommands>) => void, width?: number) {
  const p = await decodePhoto(bytes, name), cmd = createCommands();
  cmd.open({ ...p.image, space: p.space, sha256: p.sha256 });
  doc(cmd);
  return (await exportPicture(p, cmd.picture(), cmd.getDoc(), cmd.getMeasured(), { format: 'png', ...(width ? { width } : {}) })).record;
}

test('GET / answers anyone; the rest needs the key, and no key set refuses everyone', async () => {
  const root = await handle(new Request('https://api.test/'), {});
  expect((await root.json()).name).toBe('DigiLight API');
  expect((await handle(new Request('https://api.test/mcp', { method: 'POST', body: '{}' }), {})).status).toBe(503);
  expect((await handle(new Request('https://api.test/mcp', { method: 'POST', body: '{}' }), env)).status).toBe(401);
  expect((await post('/mcp', {}, { authorization: `Bearer ${KEY}x` })).status).toBe(401);
  expect((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200);
  expect((await post('/nowhere', {})).status).toBe(404);
});

test('POST /v1/render: the same pixels as the Node reference, for a PNG and a JPEG photo', async () => {
  const src = (await sharp(door).raw().ensureAlpha().toBuffer({ resolveWithObject: true }));
  const img = { data: new Uint8ClampedArray(src.data), width: src.info.width, height: src.info.height };
  const png = nodePng(render(img, neutralDoc({ width: img.width, height: img.height, space: 'srgb', sha256: '0'.repeat(64) }), { width: 400 }));
  for (const [bytes, name] of [[png, 'door.png'], [door, 'door.jpg']] as const) {
    const ref = await reference(bytes, name, (c) => { c.applyLook('spotlight'); c.set({ 'finish.vignette': 0.3 }); }, 300);
    const res = await post('/v1/render', { photoBase64: Buffer.from(bytes).toString('base64'), document: ref.document, width: 300 }, { accept: 'application/json' });
    const j = await res.json() as { image: string; record: typeof ref; warnings: string[] };
    expect(res.status, JSON.stringify(j)).toBe(200);
    expect(j.record.photo.pixelsSha256).toBe(ref.photo.pixelsSha256);
    expect(j.record.picture.pixelsSha256).toBe(ref.picture.pixelsSha256);
    expect(j.record.document).toEqual(ref.document);
    const back = await sharp(Buffer.from(j.image, 'base64')).metadata();
    expect([back.width, back.format]).toEqual([300, 'png']);
  }
  // Multipart, PNG back.
  const form = new FormData();
  form.append('photo', new Blob([door]), 'door.jpg');
  form.append('document', JSON.stringify({ lights: [{ id: 'light-1', pos: [-1.5, 0.3, 0.6], aim: [0.5, 0.5] }] }));
  const res = await handle(new Request('https://api.test/v1/render', { method: 'POST', headers: auth, body: form }), env);
  expect(res.headers.get('content-type')).toBe('image/png');
  expect(res.headers.get('x-digilight-pixels-sha256')).toMatch(/^[0-9a-f]{64}$/);
  const bad = await post('/v1/render', { photoUrl: 'http://example.com/a.jpg' });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error.message).toMatch(/https/);
});

test('a photo over 2048 px is worked at 2048, and its document stays the file\'s size', async () => {
  const big = new Uint8Array(await sharp(readFileSync(FIX + 'painting.jpg')).resize(3000).jpeg({ quality: 90 }).toBuffer()); // 3000 x 4000
  const res = await post('/v1/render', { photoBase64: Buffer.from(big).toString('base64'), document: { ambient: { level: 0.7 } } }, { accept: 'application/json' });
  const j = await res.json() as { record: { photo: { width: number; worked?: { width: number } }; picture: { width: number; height: number }; document: { photo: { width: number } } }; warnings: string[] };
  expect(res.status, JSON.stringify(j)).toBe(200);
  expect(j.record.photo.worked).toEqual({ width: 1536, height: 2048 });
  expect(j.record.document.photo.width).toBe(3000);
  expect([j.record.picture.width, j.record.picture.height]).toEqual([1536, 2048]);
  expect(j.warnings.join(' ')).toMatch(/close to the app's/);
  // A crop made in the app on the full-size file: moved onto the copy, and back unchanged.
  const crop = { corners: [[300, 400], [2700, 380], [2720, 3600], [280, 3620]], source: [3000, 4000] };
  const doc = { ...j.record.document, photo: { ...j.record.document.photo, crop, width: 2420, height: 3220 } };
  const cut = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_settings', arguments: { photoBase64: Buffer.from(big).toString('base64'), document: doc, values: { 'finish.contrast': 0.1 } } } });
  const back = ((await cut.json()) as { result: { structuredContent?: { document: { photo: { crop: unknown; width: number } } }; content: { text: string }[] } }).result;
  expect(back.structuredContent?.document.photo.crop, back.content[0]!.text).toEqual(crop);
  const wide = await post('/v1/render', { photoBase64: Buffer.from(big).toString('base64'), width: 3000 });
  expect((await wide.json()).error.message).toMatch(/up to 1536 px wide/);
});

type Reply = { result?: { content: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: { document: unknown }; isError?: boolean; tools?: { name: string }[]; instructions?: string } };
test('MCP: every tool, stateless, the document going back and forth', async () => {
  let id = 0;
  const rpc = async (method: string, params?: object): Promise<NonNullable<Reply['result']>> => {
    const r = await post('/mcp', { jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) });
    return ((await r.json()) as Reply).result!;
  };
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  expect(init.instructions).toMatch(/keeps nothing between calls/);
  expect((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  const names = (await rpc('tools/list')).tools!.map((t) => t.name);
  // The local server's list (a tool added there comes here too), minus undo and measure_relief.
  expect(names).toEqual(LOCAL_TOOLS.map((t) => t.name).filter((n) => n !== 'undo' && n !== 'measure_relief'));
  expect(names).toContain('render_preview');
  const photoBase64 = Buffer.from(door).toString('base64');
  let document: unknown;
  const call = async (name: string, args: object = {}) => {
    const r = await rpc('tools/call', { name, arguments: { photoBase64, ...(document ? { document } : {}), ...args } });
    const text = r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    expect(r.isError, `${name}: ${text}`).toBeFalsy();
    if (r.structuredContent) document = r.structuredContent.document;
    return { text, images: r.content.filter((c) => c.type === 'image') };
  };
  expect((await call('open_image')).text).toMatch(/Opened .*: 1280 x 1805 px/);
  expect((await call('list_looks')).text).toMatch(/spotlight/);
  expect((await call('apply_look', { id: 'gallery' })).text).toMatch(/Changed:/);
  expect((await call('describe_settings', { prefix: 'finish.' })).text).toMatch(/finish\.contrast/);
  const settings = (await call('get_settings')).text;
  expect((await call('set_settings', { values: { 'finish.contrast': 0.2 } })).text).toContain('finish.contrast: 0 -> 0.2');
  expect((await call('add_light', { pos: [-1.5, 0.4, 0.5] })).text).toMatch(/Added light-\d/);
  const id2 = (document as { lights: { id: string }[] }).lights.at(-1)!.id;
  expect((await call('update_light', { id: id2, kelvin: 3000 })).text).toContain('kelvin: 4000 -> 3000');
  expect((await call('remove_light', { id: id2 })).text).toContain(`Removed ${id2}`);
  const prev = await call('render_preview', { width: 200 });
  expect(prev.text).toMatch(/Preview 200 x \d+ px/);
  expect(prev.images[0]?.mimeType).toBe('image/png');
  const cmp = await call('compare', { a: 'photo', b: 'current', width: 120 });
  expect(cmp.images).toHaveLength(3);
  void settings;
  const ex = await call('export_image', { width: 300 });
  expect(ex.text).toMatch(/Picture 300 x \d+ px, PNG/);
  expect(ex.images).toHaveLength(1);
  expect((await call('set_relief', { mode: 'estimated' })).text).toMatch(/builds its maps from the photo on every call/);
  expect((await call('render_preview', { width: 160 })).text).toMatch(/Texture's maps were built first/);
  // A document from the app with a measured Texture: kept on a change, refused on a render.
  document = { ...(document as object), relief: { ...(document as { relief: object }).relief, mode: 'measured' } };
  expect((await call('set_settings', { values: { 'finish.vignette': 0.1 } })).text).toMatch(/kept as given/);
  expect((document as { relief: { mode: string } }).relief.mode).toBe('measured');
  const r = await rpc('tools/call', { name: 'render_preview', arguments: { photoBase64, document, width: 100 } });
  expect(r.isError).toBe(true);
  expect(r.content[0]!.text).toMatch(/cannot render: measuring takes about 150 MB/);
  expect((await call('set_relief', { mode: 'off' })).text).toMatch(/relief\.mode "measured" -> "off"/);
  expect((document as { relief: { mode: string } }).relief.mode).toBe('off');
  expect((await call('render_preview', { width: 100 })).text).toMatch(/Preview 100 x/);
  document = { ...(document as object), relief: { ...(document as { relief: object }).relief, mode: 'measured' } };
  expect((await call('reset')).text).toMatch(/Back to the photo as taken/);
  expect((document as { relief: { mode: string } }).relief.mode).toBe('off');
  const none = await rpc('tools/call', { name: 'undo', arguments: {} });
  expect(none.isError).toBe(true);
});
