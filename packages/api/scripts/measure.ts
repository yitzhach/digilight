// measure.ts — Phase 8's gate numbers in Node (docs/phase-8.md sections 4, 7 and 9): for each
// request, the time and how much the process's peak memory grew, each case in its own process.
// The Worker has 128 MB; the gate is a peak growth under 100 MB, after a warm-up request. The
// growth counts garbage not yet collected too, so it is above what a request holds at once. Run: node scripts/measure.ts
// (a case alone: node --expose-gc scripts/measure.ts light-2048).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { handle } from '../src/routes.ts';
import { FIX } from '../test/setup.ts';

const KEY = 'k'.repeat(40);
const CASES: Record<string, () => Promise<{ photo: Uint8Array; document?: unknown; sidelit?: Uint8Array[] }>> = {
  /** A 24 MP JPEG (6000 x 4000 from the painting), the light at 2048 px. */
  'light-2048': async () => ({ photo: await big(), document: { lights: [{ id: 'light-1', pos: [-1.5, 0.3, 0.6], aim: [0.5, 0.5] }] } }),
  'texture-estimated-1024': async () => ({ photo: await big(), document: { relief: { mode: 'estimated', depth: 0.004, shadows: 0.5 }, lights: [{ id: 'light-1', pos: [-1.5, 0.3, 0.2], aim: [0.5, 0.5] }] } }),
  'texture-measured-1024': async () => ({ photo: new Uint8Array(readFileSync(FIX + 'door-flat.jpg')), sidelit: [new Uint8Array(readFileSync(FIX + 'door-sun.jpg'))], document: { lights: [{ id: 'light-1', pos: [-1.5, 0.3, 0.2], aim: [0.5, 0.5] }] } }),
};

/** Made by the parent process (sharp's own peak must not count), read by the case's. */
async function big(): Promise<Uint8Array> {
  if (process.env.BIG) return new Uint8Array(readFileSync(process.env.BIG));
  return new Uint8Array(await sharp(readFileSync(FIX + 'painting.jpg')).rotate(90).resize(6000, 4000, { fit: 'fill' }).jpeg({ quality: 92 }).toBuffer());
}
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

async function one(name: string): Promise<void> {
  const c = await CASES[name]!();
  const json = process.argv[3] === 'json';
  const body = json ? JSON.stringify({ photoBase64: b64(c.photo), document: c.document, ...(c.sidelit ? { sidelit: c.sidelit.map((s) => ({ photoBase64: b64(s) })) } : {}) }) : new FormData();
  if (body instanceof FormData) {
    body.append('photo', new Blob([c.photo as Uint8Array<ArrayBuffer>]), 'photo.jpg');
    if (c.document) body.append('document', JSON.stringify(c.document));
    for (const s of c.sidelit ?? []) body.append('sidelit', new Blob([s as Uint8Array<ArrayBuffer>]), 'side.jpg');
  }
  const req = () => new Request('https://api.test/v1/render', { method: 'POST', headers: { authorization: `Bearer ${KEY}`, ...(json ? { 'content-type': 'application/json' } : {}) }, body });
  // Warm up first, as a Worker that has answered before: compiling the decoder's WebAssembly
  // takes about 40 MB once per isolate, not per request.
  const warm = new FormData();
  warm.append('photo', new Blob([readFileSync(FIX + 'door-exif-rotated.jpg')]), 'w.jpg');
  await handle(new Request('https://api.test/v1/render', { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: warm }), { DIGILIGHT_API_KEY: KEY });
  (globalThis as { gc?: () => void }).gc?.();
  const rss0 = process.resourceUsage().maxRSS, now = process.memoryUsage().rss / 1024;
  const t0 = performance.now(), cpu0 = process.cpuUsage();
  const res = await handle(req(), { DIGILIGHT_API_KEY: KEY });
  const png = new Uint8Array(await res.arrayBuffer());
  const ms = performance.now() - t0, cpu = process.cpuUsage(cpu0);
  if (res.status !== 200) throw new Error(`${name}: ${res.status} ${new TextDecoder().decode(png)}`);
  const grew = (process.resourceUsage().maxRSS - Math.max(rss0, now)) / 1024;
  const meta = await sharp(png).metadata();
  console.log(JSON.stringify({ case: name, body: json ? 'json' : 'multipart', picture: `${meta.width} x ${meta.height}`, photoMB: +(c.photo.length / 1048576).toFixed(1), ms: Math.round(ms), cpuMs: Math.round((cpu.user + cpu.system) / 1000), peakGrewMB: Math.round(grew), timing: res.headers.get('server-timing') }));
}

const me = fileURLToPath(import.meta.url), arg = process.argv[2];
if (arg) await one(arg);
else {
  const file = join(mkdtempSync(join(tmpdir(), 'digilight-measure-')), 'big.jpg');
  writeFileSync(file, await big());
  const run = (...a: string[]) => process.stdout.write(execFileSync(process.execPath, ['--expose-gc', me, ...a], { encoding: 'utf8', env: { ...process.env, BIG: file } }));
  for (const name of Object.keys(CASES)) run(name);
  run('light-2048', 'json');
}
