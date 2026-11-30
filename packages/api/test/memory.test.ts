// Phase 8's gate, its memory half (docs/phase-8.md section 9): a 24 MP JPEG worked at 2048 px
// for the light and 1024 px with estimated Texture, each request in its own Node process after a
// warm-up, grows the peak by under 100 MB (a Worker has 128). scripts/measure.ts prints the numbers.

import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('each request grows the peak memory by under 100 MB', () => {
  const out = execFileSync(process.execPath, [new URL('../scripts/measure.ts', import.meta.url).pathname], { encoding: 'utf8' });
  const rows = out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as { case: string; peakGrewMB: number });
  expect(rows.length).toBe(3);
  for (const r of rows) expect(r.peakGrewMB, r.case).toBeLessThan(100);
});
