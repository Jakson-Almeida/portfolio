/**
 * Opens the page in the installed Edge and saves screenshots to shots/.
 * Run: npm run shots [name...]
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const only = process.argv.slice(2);
const out = new URL('./shots/', import.meta.url);
mkdirSync(out, { recursive: true });
const server = await serve(8124);
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errors = [];

async function open(query, viewport = { width: 1000, height: 1000 }) {
  const page = await browser.newPage({ viewport });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:8124/robot/?${query}`);
  await page.waitForFunction(() => document.documentElement.classList.contains('ready'), null, { timeout: 20000 });
  await page.waitForTimeout(800);
  return page;
}
const save = (page, name, clip) => page.screenshot({ path: new URL(`${name}.png`, out).pathname.slice(1), clip });
const pose = (page, q, view = {}) => page.evaluate(([q, view]) => {
  robot.jumpTo(q.map((v) => (v * Math.PI) / 180));
  Object.assign(robot.orbit, { yaw: 0.36, pitch: 0.1, zoom: 1 }, view);
  robot.clearTrail();
  dispatchEvent(new Event('resize'));
  robot.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }));
  return new Promise((r) => setTimeout(r, 250));
}, [q, view]);

const PHOTO = [0, -112, 93, 0, -10, 0];
const shots = {
  async photo() {
    const page = await open('clean&still&theme=light');
    await pose(page, PHOTO);
    await save(page, 'photo');
  },
  async views() {
    const page = await open('clean&still&theme=light');
    const views = { front: { yaw: 1.3 }, back: { yaw: -1.2, pitch: 0.25 }, far: { yaw: 3.3, pitch: 0.2 }, top: { yaw: 0.6, pitch: 0.9 } };
    for (const [name, view] of Object.entries(views)) {
      await pose(page, PHOTO, view);
      await save(page, `view-${name}`);
    }
  },
  async poses() {
    const page = await open('clean&still&theme=light');
    const poses = {
      low: [0, -30, 100, 0, 40, 0], folded: [0, -135, 150, 0, 60, 0], up: [0, -90, 5, 0, 0, 0],
      open: [0, -70, -40, 90, 60, 0], twist: [-50, -80, 90, 60, 100, 0],
    };
    for (const [name, q] of Object.entries(poses)) {
      await pose(page, q);
      await save(page, `pose-${name}`);
    }
  },
  async ui() {
    for (const theme of ['dark', 'light']) {
      const page = await open(`theme=${theme}`, { width: 1440, height: 810 });
      await page.waitForTimeout(9000);
      await save(page, `ui-${theme}`);
      await page.close();
    }
    const phone = await open('theme=dark', { width: 390, height: 844 });
    await phone.waitForTimeout(3000);
    await save(phone, 'ui-phone');
  },
};
for (const [name, run] of Object.entries(shots)) if (!only.length || only.includes(name)) await run();
await browser.close();
server.close();
console.log(errors.length ? `console problems:\n${[...new Set(errors)].join('\n')}` : 'no console errors or warnings');
