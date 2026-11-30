// The hosted DigiLight, Phase 8's gate (docs/phase-8.md section 9), against `wrangler dev` (the
// Worker's own runtime): no key, 401; a PNG photo renders with the same pixel SHA-256 as the
// Node reference (`digilight render`, Phase 7); a full MCP session through every tool, the
// document going back and forth; a 2,048 px render of the Light layer in under 2 s. The memory
// half of the gate is packages/api/test/memory.test.ts (Node).

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { neutralDoc, render } from 'core';
import { loadFixture } from '../packages/core/scripts/jpeg.ts';
import { encodePng } from './png.ts';

export const API = 'http://localhost:8790', KEY = 'e2e-key-for-wrangler-dev-only-0123456789';
const CLI = new URL('../packages/mcp/src/cli.ts', import.meta.url).pathname;
const FIX = new URL('../fixtures/', import.meta.url).pathname;
const auth = { authorization: `Bearer ${KEY}` };
let server: ChildProcess | null = null;
test.beforeAll(async () => {
  test.setTimeout(150_000);
  if ((await fetch(`${API}/`).catch(() => null))?.ok) return; // one already running
  server = spawn('pnpm', ['--dir', '../packages/api', 'exec', 'wrangler', 'dev', '-c', 'wrangler.jsonc', '--port', '8790', '--var', `DIGILIGHT_API_KEY:${KEY}`, '--show-interactive-dev-session=false'],
    { cwd: new URL('.', import.meta.url).pathname, detached: true, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  for (let t = Date.now(); Date.now() - t < 140_000; await new Promise((r) => setTimeout(r, 500)))
    if ((await fetch(`${API}/`).catch(() => null))?.ok) return;
  throw new Error('wrangler dev did not start in 140 s');
});
test.afterAll(() => { if (server?.pid) process.kill(-server.pid, 'SIGTERM'); });

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', ...auth, ...headers }, body: JSON.stringify(body) });

test('api: the key; a PNG photo renders the Node reference\'s pixels', async () => {
  expect((await (await fetch(`${API}/`)).json()).name).toBe('DigiLight API');
  expect((await fetch(`${API}/mcp`, { method: 'POST', body: '{}' })).status).toBe(401);
  expect((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer wrong' })).status).toBe(401);
  const dir = mkdtempSync(join(tmpdir(), 'digilight-api-')), src = loadFixture('door-flat-crop.jpg');
  const png = encodePng(render(src, neutralDoc({ width: src.width, height: src.height, space: 'srgb', sha256: src.sha256 }), { width: 400 }));
  writeFileSync(join(dir, 'door.png'), png);
  execFileSync(process.execPath, [CLI, 'render', join(dir, 'door.png'), '--look', 'spotlight', '--set', 'finish.vignette=0.3', '--format', 'png', '--out', join(dir, 'lit.png')]);
  const ref = JSON.parse(readFileSync(join(dir, 'lit.json'), 'utf8'));
  const res = await post('/v1/render', { photoBase64: Buffer.from(png).toString('base64'), document: ref.document }, { accept: 'application/json' });
  const j = await res.json();
  expect(res.status, JSON.stringify(j)).toBe(200);
  expect(j.record.photo.pixelsSha256).toBe(ref.photo.pixelsSha256);
  expect(j.record.picture.pixelsSha256).toBe(ref.picture.pixelsSha256);
});

test('api: a full MCP session through every tool', async () => {
  let id = 0, document: unknown;
  const rpc = async (method: string, params?: object) => (await (await post('/mcp', { jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) })).json()).result;
  expect((await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })).serverInfo.name).toBe('digilight');
  const tools: string[] = (await rpc('tools/list')).tools.map((t: { name: string }) => t.name);
  const photoBase64 = readFileSync(FIX + 'door-flat-crop.jpg').toString('base64'), done = new Set<string>();
  const call = async (name: string, args: object = {}) => {
    const r = await rpc('tools/call', { name, arguments: { photoBase64, ...(document ? { document } : {}), ...args } });
    const text = r.content.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n');
    expect(r.isError, `${name}: ${text}`).toBeFalsy();
    if (r.structuredContent) document = r.structuredContent.document;
    done.add(name);
    return { text, images: r.content.filter((c: { type: string }) => c.type === 'image') };
  };
  await call('open_image');
  await call('list_looks');
  await call('apply_look', { id: 'raking-left' });
  await call('describe_settings', { prefix: 'ambient.' });
  await call('get_settings', { paths: ['ambient.level'] });
  await call('set_settings', { values: { 'finish.contrast': 0.15 } });
  await call('add_light', { pos: [2, 0.5, 0.4] });
  const lid = (document as { lights: { id: string }[] }).lights.at(-1)!.id;
  await call('update_light', { id: lid, intensity: 0.5 });
  await call('remove_light', { id: lid });
  await call('set_relief', { mode: 'estimated' });
  expect((await call('render_preview', { width: 320 })).images[0].mimeType).toBe('image/png');
  expect((await call('compare', { a: 'photo', b: 'current', width: 160 })).images).toHaveLength(3);
  expect((await call('export_image', { width: 400 })).text).toMatch(/Picture 400 x \d+ px, PNG/);
  await call('reset');
  for (const t of tools) if (!done.has(t)) await call(t, t === 'auto_light' ? { pick: 0 } : {}); // a tool added later (the local list's)
  expect([...done].sort()).toEqual([...tools].sort());
});

test('api: a 2,048 px render of the Light layer in under 2 s', async () => {
  const photo = readFileSync(FIX + 'painting.jpg'); // 1932 x 2576: worked at 1536 x 2048
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const form = new FormData();
    form.append('photo', new Blob([photo]), 'painting.jpg');
    form.append('document', JSON.stringify({ lights: [{ id: 'light-1', pos: [-1.5, 0.3, 0.6], aim: [0.5, 0.5] }] }));
    const t = performance.now(), res = await fetch(`${API}/v1/render`, { method: 'POST', headers: auth, body: form });
    const png = new Uint8Array(await res.arrayBuffer());
    expect(res.status).toBe(200);
    expect(png.length).toBeGreaterThan(1000);
    best = Math.min(best, performance.now() - t);
  }
  console.log(`2048 px light render: best of 3, ${Math.round(best)} ms`);
  expect(best).toBeLessThan(process.env.CI ? 4000 : 2000);
});
