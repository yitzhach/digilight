// v3 (D-081): ?v3 shows Easy, Smart and Pro; Smart lights a new photo by itself and says why;
// the other choices apply in one tap and Undo takes them back; Compare splits the picture; the
// API's autoLight is the same; without ?v3 the app is as it was.

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { neutralDoc, render, withSuggestion } from 'core';
import { loadFixture } from '../packages/core/scripts/jpeg.ts';
import { encodePng } from './png.ts';

const APP = 'http://localhost:5181/';
const src = loadFixture('door-flat-crop.jpg');
const photo = render(src, neutralDoc({ width: src.width, height: src.height, space: 'srgb', sha256: src.sha256 }), { width: 900 });
const png = encodePng(photo);

test('v3: Smart lights a new photo, choices, Compare, modes, API', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${APP}?v3&mode=smart`);
  await expect(page.locator('.modes [data-mode=smart]')).toHaveClass(/current/);
  await page.locator('input[type=file]').setInputFiles({ name: 'door.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('[data-suggestion="0"]')).toHaveClass(/current/, { timeout: 60_000 });
  await expect(page.locator('[data-why]')).toContainText('%');
  const getDoc = () => page.evaluate(() => (window as any).digilight.getDoc());
  const d0 = await getDoc();
  expect(d0.lights.length).toBeGreaterThan(0);
  // Another choice is one undo step back to the first.
  await page.locator('[data-suggestion="1"]').click();
  await expect(page.locator('[data-suggestion="1"]')).toHaveClass(/current/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(await getDoc()).toEqual(d0);
  // A goal: dramatic lights it again.
  await page.locator('[data-goal=dramatic]').click();
  await expect(page.locator('[data-goal=dramatic]')).toHaveClass(/current/);
  await expect(page.locator('[data-action=smart]')).toBeEnabled({ timeout: 60_000 });
  // More photos, each lit by Smart, in one zip.
  const dl = page.waitForEvent('download');
  await page.locator('input[data-input="smart-many"]').setInputFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  const zip = readFileSync((await (await dl).path())!);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  await expect(page.locator('.notice')).toContainText('Lit 2 photos each with Smart');
  // Compare: a split line, then off.
  await page.locator('[data-action=compare]').click();
  await expect(page.locator('.split')).toBeVisible();
  await page.locator('[data-action=compare]').click();
  await expect(page.locator('.split')).toHaveCount(0);
  // Easy: the looks and Save, no tabs; Pro: the full panel with expert settings.
  await page.locator('.modes [data-mode=easy]').click();
  await expect(page.locator('[data-mode=easy].v3-panel [data-look]')).toHaveCount(10);
  await expect(page.locator('.tabs')).toHaveCount(0);
  await page.locator('.modes [data-mode=pro]').click();
  await expect(page.locator('.tabs')).toHaveCount(1);
  await expect(page.locator('.expert-switch input')).toBeChecked();
  // The API: autoLight gives the same document as withSuggestion of its pick.
  const r = await page.evaluate(() => (window as any).digilight.autoLight({ goal: 'gallery' }));
  const top = r.suggestions[0];
  const d1 = await getDoc();
  expect(d1.finish.exposure).toBe(top.exposure);
  expect(withSuggestion({ ...d1, lights: [] }, top).lights).toEqual(d1.lights);
  expect(errors).toEqual([]);
});

test('without ?v3 the app is as it was', async ({ page }) => {
  await page.goto(`${APP}?v2`);
  await page.locator('input[type=file]').setInputFiles({ name: 'door.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.look canvas:not(.loading)')).toHaveCount(10, { timeout: 30_000 });
  await expect(page.locator('.modes')).toHaveCount(0);
  await expect(page.locator('[data-action=compare]')).toHaveCount(0);
  expect((await page.evaluate(() => (window as any).digilight.getDoc())).lights).toEqual([]);
});
