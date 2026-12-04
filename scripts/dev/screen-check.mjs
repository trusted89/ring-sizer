import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CARD_WIDTH_MM, CARD_SHORT_MM, circlePixels } from '../../public/screen-sizing.js';

assert.equal(CARD_WIDTH_MM, 85.60);
assert.equal(circlePixels(20, 428), 100);

const files = new URL('../../public/', import.meta.url);
const mime = { js: 'text/javascript', css: 'text/css', jpg: 'image/jpeg', html: 'text/html' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname.replace(/^\/+/, '') || 'index.html';
    const contents = await readFile(new URL(pathname, files));
    res.writeHead(200, { 'Content-Type': mime[pathname.split('.').pop()] || 'application/octet-stream' });
    res.end(contents);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const runtimeErrors = [];
  phone.on('pageerror', error => runtimeErrors.push(error.message));
  // Test screen mode even with the photo engine unavailable.
  await phone.route('**/vendor/opencv.js', route => route.abort());
  await phone.goto(url);
  assert.equal(await phone.locator('#start').isVisible(), false);
  assert.equal(await phone.locator('#screen').isVisible(), true);
  assert.equal(await phone.locator('#start').isVisible(), false);
  assert.equal(await phone.locator('#screen-fit').isVisible(), false);
  await phone.getByRole('button', { name: 'Calibrate with a card' }).click();
  assert.equal(await phone.getByRole('radio', { name: 'Upright card (short edge)' }).isChecked(), true);
  const line = await phone.locator('#cal-line').boundingBox();
  assert.equal(line.width, 204);
  const card = await phone.locator('#cal-card-shape').boundingBox();
  assert.equal(card.x, line.x);
  assert.equal(card.width, line.width);
  assert.ok(card.height > card.width);
  await phone.getByRole('button', { name: 'Make the guide longer (small step)' }).click();
  const nudged = await phone.locator('#cal-line').boundingBox();
  assert.equal(nudged.x, line.x);
  assert.equal(nudged.width, 205);
  await phone.locator('#cal-stage').hover();
  const afterAutoScroll = await phone.locator('#cal-line').boundingBox();
  await phone.mouse.wheel(0, 200);
  assert.deepEqual(await phone.locator('#cal-line').boundingBox(), afterAutoScroll);
  await phone.getByRole('button', { name: 'Both card edges line up' }).click();
  await phone.locator('#screen-fit').waitFor({state:'visible'});
  await phone.waitForFunction(() => document.activeElement?.id === 'ring-fit-title' && document.querySelector('#ring-dialog').open);
  assert.ok(await phone.locator('html').evaluate(el => el.classList.contains('calibration-open')));
  assert.ok(await phone.locator('#ring-fit-title').evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight));
  await phone.locator('#screen-diameter').fill('20');
  const circle = await phone.locator('#screen-circle').boundingBox();
  assert.ok(Math.abs(circle.width - circlePixels(20, 205, CARD_SHORT_MM)) < .02);
  assert.equal(circle.width, circle.height);
  await phone.locator('#ring-stage').hover();
  await phone.mouse.wheel(0, 300);
  assert.deepEqual(await phone.locator('#screen-circle').boundingBox(), circle);
  await phone.locator('#ring-stage').click();
  assert.equal(await phone.locator('#ring-dialog').isVisible(), true);
  const shielded = await phone.locator('#ring-stage').evaluate(stage => {
    return ['touchstart', 'touchmove', 'touchend', 'click', 'dblclick', 'contextmenu', 'dragstart'].every(type => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: [1, 2] });
      stage.dispatchEvent(e);
      return e.defaultPrevented;
    });
  });
  assert.equal(shielded, true);
  await phone.getByRole('button', { name: 'The circle fits' }).click();
  assert.match(await phone.locator('#screen-reading').textContent(), /20\.0 mm · ISO 63/);
  await phone.getByRole('button', { name: 'Make ring circle larger' }).click();
  assert.equal(await phone.locator('#screen-reading').textContent(), '');
  const adjusted = await phone.locator('#screen-circle').boundingBox();
  assert.ok(Math.abs((adjusted.x + adjusted.width / 2) - (circle.x + circle.width / 2)) < .02);
  assert.ok(Math.abs((adjusted.y + adjusted.height / 2) - (circle.y + circle.height / 2)) < .02);
  await phone.getByRole('button', { name: 'The circle fits' }).click();
  await phone.reload();
  await phone.locator('#ring-dialog').waitFor({ state: 'visible' });
  assert.equal(await phone.locator('#screen-diameter').inputValue(), '20.1');
  assert.match(await phone.locator('#screen-reading').textContent(), /20\.1 mm/);
  await phone.getByRole('button', { name: 'Done' }).click();
  await phone.locator('#ring-dialog').waitFor({ state: 'hidden' });
  assert.match(await phone.locator('#screen-last-reading').textContent(), /20\.1 mm/);
  await phone.reload();
  assert.equal(await phone.locator('#screen-fit').isVisible(), true);
  assert.match(await phone.locator('#cal-status').textContent(), /Saved calibration restored/);
  assert.equal(await phone.locator('#ring-dialog').isVisible(), false);
  await phone.getByRole('button', { name: 'Measure ring', exact: true }).click();
  await phone.getByRole('button', { name: 'Exit fitting' }).click();
  const readScreen = () => phone.evaluate(() => [screen.width, screen.height, visualViewport.scale, devicePixelRatio, screen.orientation.angle].join(':'));
  const beforeResize = await readScreen();
  await phone.setViewportSize({ width: 820, height: 390 });
  const unchangedScreen = beforeResize === await readScreen();
  await phone.locator('#screen-fit').waitFor({state:unchangedScreen ? 'visible' : 'hidden'});
  await phone.getByRole('button', { name: unchangedScreen ? 'Recalibrate with a card' : 'Calibrate with a card', exact:true }).click();
  await phone.keyboard.press('Escape');
  await phone.locator('#cal-dialog').waitFor({ state: 'hidden' });
  const landscape = await browser.newPage({ viewport: { width: 568, height: 300 } });
  await landscape.goto(url + '/#screen');
  await landscape.getByRole('button', { name: 'Calibrate with a card' }).click();
  await landscape.getByRole('radio', { name: 'Upright card (short edge)' }).check();
  await landscape.getByRole('button', { name: 'Make the guide shorter (large step)' }).click();
  await landscape.getByRole('button', { name: 'Both card edges line up' }).click();
  await landscape.locator('#screen-fit').waitFor({state:'visible'});
  await landscape.locator('#ring-dialog').waitFor({ state: 'visible' });
  await landscape.getByRole('button', { name: 'Make ring circle larger' }).click();
  await landscape.getByRole('button', { name: 'Exit fitting' }).click();
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await desktop.goto(url + '/#screen');
  await desktop.getByRole('button', { name: 'Calibrate with a card' }).click();
  assert.equal(await desktop.getByRole('radio', { name: 'Sideways card (long edge)' }).isChecked(), true);
  assert.equal((await desktop.locator('#cal-line').boundingBox()).width, 324);
  const landscapeCard = await desktop.locator('#cal-card-shape').boundingBox();
  assert.ok(landscapeCard.width > landscapeCard.height);
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await desktop.locator('.cal-card-cue').evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.deepEqual(runtimeErrors, []);

  const finger = await browser.newPage({ viewport: { width: 320, height: 700 } });
  const engineRequests = [];
  finger.on('request', request => { if (request.url().includes('opencv.js')) engineRequests.push(request.url()); });
  await finger.goto(url + '/#finger');
  await finger.getByRole('button', { name: 'Estimate my size' }).click();
  assert.equal(await finger.locator('#circumference').getAttribute('aria-invalid'), 'true');
  await finger.locator('#circumference').fill('80');
  await finger.locator('#circumference').press('Enter');
  assert.match(await finger.locator('#finger-feedback').textContent(), /41–76 mm/);
  await finger.locator('#circumference').fill('55');
  await finger.locator('#circumference').press('Enter');
  assert.match(await finger.locator('#finger-result').textContent(), /ISO 55 · US\/Canada ≈ 7/);
  await finger.locator('#circumference').fill('56');
  assert.equal(await finger.locator('#finger-result').isVisible(), false);
  await finger.getByRole('link', { name: 'Sizing guide' }).click();
  assert.equal(await finger.locator('#finger').isVisible(), true, 'guide leaves method selection intact');
  await finger.getByRole('link', { name: /I have a ring/ }).click();
  assert.equal(await finger.locator('#finger').isVisible(), false);
  assert.equal(await finger.locator('#screen').isVisible(), true);
  await finger.goBack();
  assert.equal(await finger.locator('#finger').isVisible(), true, 'Back restores the preceding method');
  assert.deepEqual(engineRequests, [], 'manual paths must not load the photo engine');
  assert.ok(await finger.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  const photo = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await photo.goto(url);
  assert.equal(await photo.locator('#screen').isVisible(), true);
  await photo.getByRole('link', { name: /Use a photo/ }).click();
  assert.equal(new URL(photo.url()).hash, '#start');
  await photo.getByRole('link', { name: 'More samples' }).click();
  assert.equal(new URL(photo.url()).hash, '#samples');
  await photo.locator('#start').getByRole('button', { name: 'Try a sample photo' }).click();
  await photo.waitForFunction(() => window.__lastResult?.status === 'ok', null, { timeout: 30000 });
  assert.ok(Math.abs(await photo.evaluate(() => window.__lastResult.diameterMm) - 18.80) < .15);
  assert.equal(await photo.locator('#screen').isVisible(), false);
  await photo.getByRole('button', { name: 'Back to photo setup' }).click();
  assert.equal(await photo.locator('#start').isVisible(), true);
  assert.equal(await photo.locator('#screen').isVisible(), false);
  for (const [name, status] of [
    ['Two rings (ambiguous)', 'choose'],
    ['Steep angle (unsupported)', 'retake'],
    ['Out of focus (unsupported)', 'retake'],
  ]) {
    await photo.getByRole('button', {name,exact:true}).click();
    await photo.waitForFunction((s) => window.__lastResult?.status === s, status, {timeout:15000});
    if (status === 'retake') assert.equal(await photo.locator('#result .sizes').count(), 0);
    await photo.getByRole('button', {name:'Back to photo setup'}).click();
  }
  const demo = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await demo.goto(url);
  await demo.getByRole('button', {name:'Try a sample photo',exact:true}).click();
  assert.equal(new URL(demo.url()).hash, '#start');
  await demo.waitForFunction(() => window.__lastResult?.status === 'ok', null, {timeout:15000});
  await demo.getByRole('link', {name:/I have a ring/}).click();
  assert.equal(await demo.locator('#result').isVisible(), false);
  assert.equal(await demo.locator('#screen').isVisible(), true);
  console.log('PASS: calibration geometry, fit and reload, finger validation, method history, lazy loading, and all four sample outcomes.');
} finally {
  if (browser) await browser.close();
  server.close();
}
