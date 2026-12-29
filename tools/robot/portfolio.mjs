/** Checks the robot inside index.html and saves screenshots.   Run: npm run portfolio */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const out = new URL('./shots/', import.meta.url);
mkdirSync(out, { recursive: true });
const server = await serve(8126);
const gpu = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ channel: 'msedge', args: gpu });
const problems = [];

async function open(options, target = browser) {
  const page = await target.newPage(options);
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.location().url.endsWith('/favicon.ico') && problems.push(`${m.text()} ${m.location().url}`));
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto('http://127.0.0.1:8126/');
  return page;
}
const live = (page) => page.waitForFunction(() => document.documentElement.classList.contains('robot-live'), null, { timeout: 20000 });
const save = (page, name) => page.screenshot({ path: new URL(`${name}.png`, out).pathname.slice(1) });
const host = (page) => page.evaluate(() => document.querySelector('.robot-stage').parentElement.className);

/* --------------------------------------------------------------- desktop */
{
  const page = await open({ viewport: { width: 1366, height: 700 } });
  await live(page);
  await page.waitForTimeout(3500);
  await save(page, 'site-hero');
  const pose = () => page.evaluate(() => robot.joints);

  await page.mouse.move(150, 200);
  await page.waitForTimeout(2500);
  const left = await pose();
  await save(page, 'site-hero-left');
  await page.mouse.move(1320, 620);
  await page.waitForTimeout(2500);
  const right = await pose();
  await save(page, 'site-hero-right');
  assert.ok(left[0] - right[0] > 0.8, 'A1 does not follow the cursor');

  const count = () => page.evaluate(() => robot.stats.frames);
  const before = await count();
  await page.waitForTimeout(1500);
  assert.equal((await count()) - before, 0, 'frames are drawn while idle');

  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok((await overflow()) <= 0, 'horizontal scroll');

  // Dragging a link must win over the cursor.
  const box = await page.locator('.robot-stage canvas').boundingBox();
  const spot = await page.evaluate(({ x, y, width, height }) => {
    for (let j = y + 10; j < Math.min(690, y + height); j += 6) for (let i = x + 10; i < x + width; i += 6) if (robot.pick(i, j) === 1) return [i, j + 6];
    return null;
  }, box);
  assert.ok(spot, 'the link arm is not reachable');
  await page.mouse.move(...spot);
  await page.waitForTimeout(1800);
  const at = await page.evaluate(({ x, y, width, height }) => {
    for (let j = y + 10; j < Math.min(690, y + height); j += 6) for (let i = x + 10; i < x + width; i += 6) if (robot.pick(i, j) === 1) return [i, j + 6];
    return null;
  }, box);
  await page.mouse.move(...at);
  await page.mouse.down();
  const held = await pose();
  await page.mouse.move(at[0] + 60, at[1] + 10, { steps: 10 });
  await page.waitForTimeout(900);
  const dragged = await pose();
  await page.mouse.up();
  assert.ok(Math.abs(dragged[1] - held[1]) > 0.03, 'dragging does not move A2');

  for (const [id, expected] of [['about', 'skills-grid'], ['projects', 'projects-grid'], ['contact', 'contact-form']]) {
    await page.mouse.move(500, 420);
    await page.evaluate((id) => scrollTo({ top: document.getElementById(id).offsetTop - 80, behavior: 'instant' }), id);
    await page.waitForTimeout(id === 'contact' ? 1900 : 3200);
    assert.equal(await host(page), expected);
    await save(page, `site-${id}`);
    if (id === 'contact') { await page.waitForTimeout(750); await save(page, 'site-contact-2'); }
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(600);
  await page.locator('#theme-toggle').click();
  await page.waitForTimeout(3000);
  assert.match(await host(page), /hero-image/);
  await save(page, 'site-hero-light');

  // Frame pacing while the cursor moves and while scrolling.
  const pace = await page.evaluate(() => new Promise((resolve) => {
    const dts = [], begin = performance.now();
    let last = begin;
    (function step(now) {
      dts.push(now - last);
      last = now;
      const t = (now - begin) / 1000;
      dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 683 + 600 * Math.sin(t * 2), clientY: 350 + 250 * Math.cos(t * 3) }));
      if (t < 5) requestAnimationFrame(step);
      else resolve(dts.slice(2).sort((a, b) => a - b));
    })(begin);
  }));
  console.log(`desktop   follows cursor, drags, 3 sections, idle at 0 frames; frame median ${pace[pace.length >> 1].toFixed(1)} ms, p95 ${pace[Math.floor(pace.length * 0.95)].toFixed(1)} ms`);
  await page.close();
}

/* ----------------------------------------------------------------- phone */
{
  const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await live(page);
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.robot-stage canvas')).touchAction), 'pan-y');
  await page.evaluate(() => scrollTo({ top: 330, behavior: 'instant' }));
  await page.waitForTimeout(2500);
  await save(page, 'site-phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal scroll on the phone');
  await page.evaluate(() => scrollTo({ top: document.getElementById('projects').offsetTop, behavior: 'instant' }));
  await page.waitForTimeout(800);
  assert.match(await host(page), /hero-image/);
  console.log('phone     stays in the hero, page scrolls over it');
  await page.close();
}

/* -------------------------------------------------------------- fallback */
{
  assert.deepEqual(problems, []);
  const page = await open({ viewport: { width: 1366, height: 700 } });
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.reload();
  await page.waitForTimeout(2500);
  assert.ok(await page.locator('.profile-card').isVisible(), 'the card is missing without WebGL');
  assert.equal(await page.locator('.robot-stage').count(), 0);
  console.log('fallback  without WebGL the profile card stays');
}
await browser.close();
server.close();
