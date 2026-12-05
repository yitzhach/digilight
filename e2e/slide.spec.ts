// While a panel slider is dragged the panel fades away but for that slider and the picture takes
// its room; letting go brings the panel back (D-078). By mouse on a desktop, by touch on a phone.

import { expect, test, type Page } from '@playwright/test';
import { LOOKS, neutralDoc, render } from 'core';
import { loadFixture } from '../packages/core/scripts/jpeg.ts';
import { encodePng } from './png.ts';

const APP = 'http://localhost:5180/';
const src = loadFixture('door-flat-crop.jpg');
const png = encodePng(render(src, neutralDoc({ width: src.width, height: src.height, space: 'srgb', sha256: src.sha256 }), { width: 800 }));

async function open(page: Page) {
  await page.goto(APP);
  await page.locator('input[type=file]').setInputFiles({ name: 'door.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.look canvas:not(.loading)')).toHaveCount(LOOKS.length, { timeout: 30_000 });
  await page.locator(`[data-look="${LOOKS[1]!.id}"]`).click();
  await page.locator('#look-strength').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
}

/** What the screen shows: the stage's size, the slider's place, and what is faded. */
const look = (page: Page) => page.evaluate(() => {
  const box = (s: string) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) as [number, number, number, number]; };
  const op = (s: string) => Number(getComputedStyle(document.querySelector(s)!).opacity);
  return {
    sliding: document.querySelector('.app')!.classList.contains('sliding'),
    stage: box('.stage'), slider: box('#look-strength'),
    label: op('label[for=look-strength]'), slider1: op('#look-strength'), looks: op('.looks'), zoom: op('.zoom'),
  };
});

/** Every event a press makes, in order, to say what happened when a check fails. */
const record = (page: Page) => page.evaluate(() => {
  const w = window as any; w.slideLog = [];
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'touchcancel', 'input', 'change', 'blur'])
    window.addEventListener(t, (e) => { const g = e.target as HTMLElement; w.slideLog.push(`${t}:${g.id || g.tagName || 'window'}:${document.querySelector('.app')!.className}`); }, true);
});
const events = (page: Page) => page.evaluate(() => ((window as any).slideLog as string[]).join(' '));

async function checkHeld(page: Page, rest: Awaited<ReturnType<typeof look>>) {
  await page.waitForTimeout(400); // the fade
  const held = await look(page);
  expect(held.sliding, await events(page)).toBe(true);
  expect(held.slider).toEqual(rest.slider); // the slider stays under the finger
  expect(held.slider1).toBe(1);
  expect([held.label, held.looks, held.zoom]).toEqual([0, 0, 0]);
  // The picture has the panel's room.
  expect(held.stage[2] * held.stage[3]).toBeGreaterThan(rest.stage[2] * rest.stage[3] * 1.15);
}

async function checkBack(page: Page, rest: Awaited<ReturnType<typeof look>>, strength0: number) {
  await page.waitForTimeout(400);
  const after = await look(page);
  expect(after.sliding).toBe(false);
  expect(after.stage).toEqual(rest.stage);
  expect([after.label, after.looks, after.zoom, after.slider1]).toEqual([1, 1, 1, 1]);
  // The drag still set the strength, in one undo step.
  const strength = await page.locator('#look-strength').inputValue();
  expect(Number(strength)).not.toBe(strength0);
}

test('slide: a mouse drag fades the panel and lets the picture fill; letting go brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const rest = await look(page), strength0 = Number(await page.locator('#look-strength').inputValue());
  expect(rest.sliding).toBe(false);
  const [x, y, w, h] = rest.slider;
  await record(page);
  const thumbX = x + 8 + ((w - 16) * strength0) / 100; // the thumb's centre, inside the slider
  await page.mouse.move(thumbX, y + h / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(thumbX - i * 12, y + h / 2); await page.waitForTimeout(20); }
  await checkHeld(page, rest);
  await page.mouse.up();
  await checkBack(page, rest, strength0);

  // A click that only jumps the slider fades nothing.
  await page.mouse.click(x + w * 0.9, y + h / 2);
  expect((await look(page)).sliding).toBe(false);
});

test('slide: a touch drag on a phone does the same, and the touch ending brings the panel back', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await open(page);
  const rest = await look(page), strength0 = Number(await page.locator('#look-strength').inputValue());
  const [x, y, w, h] = rest.slider;
  await record(page);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', px: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: y + h / 2 }] });
  const thumbX = x + 8 + ((w - 16) * strength0) / 100; // the thumb's centre, inside the slider
  await touch('touchStart', thumbX);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', thumbX - i * 10); await page.waitForTimeout(20); }
  await checkHeld(page, rest);
  await touch('touchEnd', 0);
  await checkBack(page, rest, strength0);
  await ctx.close();
});
