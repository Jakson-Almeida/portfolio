/**
 * End-to-end check of the page in the installed Edge: end-effector path, input
 * and rendering cost.   Run: npm run check
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';
import { DOF, FLANGE, JOINTS, createFrames, forward, tcpPosition } from '../../robot/js/kinematics.js';

const out = new URL('./shots/', import.meta.url);
mkdirSync(out, { recursive: true });
const file = (name) => new URL(name, out).pathname.slice(1);
const server = await serve(8125);
const browser = await chromium.launch({ channel: 'msedge', headless: !process.argv.includes('--headed'), args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const problems = [];

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(`http://127.0.0.1:8125/robot/?${query}`);
  await page.waitForFunction(() => document.documentElement.classList.contains('ready'));
  await page.waitForTimeout(700);
  return page;
}

/* ---------------------------------------- end-effector path of the demo */
{
  const page = await open('clean');
  const log = await page.evaluate((flange) => new Promise((resolve) => {
    const rows = [], begin = performance.now();
    const link6 = () => {
      let mesh;
      robot.scene.traverse((o) => { if (o.name === 'link6') mesh = o; });
      return mesh;
    };
    const mesh = link6();
    let previous = begin;
    (function sample(now) {
      const m = mesh.matrix.elements, s = Math.hypot(m[0], m[1], m[2]);
      rows.push({
        t: (now - begin) / 1000, dt: now - previous, q: robot.joints, tcp: robot.tcp, cpu: robot.stats.cpu,
        drawn: [0, 1, 2].map((k) => m[12 + k] + (m[k] / s) * flange), // flange of the mesh on screen
      });
      previous = now;
      if (now - begin < 13000) requestAnimationFrame(sample);
      else resolve(rows);
    })(begin);
  }), FLANGE);

  const frames = createFrames();
  let worst = 0, length = 0, low = Infinity, peak = 0;
  log.forEach((r, i) => {
    const p = tcpPosition(forward(r.q, frames), []);
    worst = Math.max(worst, ...p.map((v, k) => Math.abs(v - r.drawn[k])));
    low = Math.min(low, p[2]);
    r.q.forEach((v, k) => assert.ok(v >= JOINTS[k].min - 1e-6 && v <= JOINTS[k].max + 1e-6));
    if (!i) return;
    const d = Math.hypot(...p.map((v, k) => v - log[i - 1].tcp[k]));
    length += d;
    if (r.dt > 5) peak = Math.max(peak, d / (r.dt / 1000));
  });
  assert.ok(worst < 1e-4, `drawn flange is ${worst} m away from the kinematics`);
  assert.ok(low > 0.1, `flange gets too close to the floor: ${low} m`);
  const dts = log.slice(5).map((r) => r.dt).sort((a, b) => a - b), cpu = log.map((r) => r.cpu).sort((a, b) => a - b);
  console.log(`path      drawn flange vs kinematics: ${(worst * 1e6).toFixed(1)} um; ${length.toFixed(1)} m travelled, peak ${peak.toFixed(1)} m/s, lowest point ${low.toFixed(2)} m`);
  console.log(`frame     median ${dts[dts.length >> 1].toFixed(1)} ms, p95 ${dts[Math.floor(dts.length * 0.95)].toFixed(1)} ms; JS median ${cpu[cpu.length >> 1].toFixed(1)} ms, p95 ${cpu[Math.floor(cpu.length * 0.95)].toFixed(1)} ms; quality ${await page.evaluate(() => robot.quality)}`);
  console.log('scene    ', await page.evaluate(() => {
    const { render, memory } = robot.renderer.info, gl = robot.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return `${render.calls} calls, ${render.triangles} triangles, ${memory.textures} textures, antialias ${gl.getContextAttributes().antialias}, ${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}`;
  }));
  await page.screenshot({ path: file('path-side.png') });
  await page.evaluate(() => { Object.assign(robot.orbit, { yaw: 0.5, pitch: 1.0 }); robot.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 })); });
  await page.waitForTimeout(100);
  await page.screenshot({ path: file('path-top.png') });
  await page.close();
}

/* ----------------------------------------------------------------- idle */
const page = await open('still&theme=light');
{
  const count = () => page.evaluate(() => robot.stats.frames);
  const before = await count();
  await page.waitForTimeout(1500);
  const idle = (await count()) - before;
  assert.equal(idle, 0, 'frames are drawn while idle');
  console.log('idle      0 frames drawn in 1.5 s');
}

/* ------------------------------------------------- dragging every link */
{
  const DEG = 180 / Math.PI;
  const start = await page.evaluate(() => robot.joints);
  for (let joint = 0; joint < DOF; joint++) {
    await page.evaluate((q) => robot.jumpTo(q), start);
    await page.waitForTimeout(150);
    // Look for a pixel that belongs to this link.
    const spot = await page.evaluate((joint) => {
      let found = null;
      for (let y = 40; y < 680 && !found; y += 6) for (let x = 320; x < 1200 && !found; x += 6) {
        if (robot.pick(x, y) === joint && robot.pick(x + 5, y + 5) === joint && robot.pick(x - 5, y) === joint) found = [x, y];
      }
      return found;
    }, joint);
    assert.ok(spot, `link ${joint + 1} cannot be grabbed`);
    await page.mouse.move(...spot);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(spot[0] + i * 3, spot[1] + i * 3);
    await page.waitForTimeout(100);
    if (joint === 1) await page.screenshot({ path: file('drag.png') });
    await page.waitForTimeout(900);
    await page.mouse.up();
    const delta = (await page.evaluate(() => robot.joints)).map((v, i) => (v - start[i]) * DEG);
    delta.forEach((d, i) => (i === joint ? assert.ok(Math.abs(d) > 0.5, `A${i + 1} did not move`) : assert.ok(Math.abs(d) < 1e-6, `A${i + 1} moved too`)));
    console.log(`drag      link ${joint + 1} at ${spot}: A${joint + 1} ${delta[joint] > 0 ? '+' : ''}${delta[joint].toFixed(1)} deg`);
  }
}

/* -------------------------------------------------------------- controls */
{
  await page.locator('#joints input').nth(2).fill('40');
  await page.waitForTimeout(2500);
  assert.equal(await page.locator('#joints output').nth(2).textContent(), '40.0°');
  await page.locator('#home').click();
  await page.waitForTimeout(3000);
  assert.equal(await page.locator('#joints output').nth(2).textContent(), '93.0°');
  await page.locator('#play').click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#play').textContent(), 'Pause');
  await page.locator('#play').click();
  assert.equal(await page.locator('#play').textContent(), 'Play demo');
  const before = await page.evaluate(() => robot.orbit.yaw);
  await page.mouse.move(1150, 120);
  await page.mouse.down();
  await page.mouse.move(1050, 140, { steps: 5 });
  await page.mouse.up();
  assert.ok(Math.abs((await page.evaluate(() => robot.orbit.yaw)) - before) > 0.3, 'orbit does not respond');
  console.log('controls  sliders, Home, Play/Pause and orbit respond');
}

await browser.close();
server.close();
assert.deepEqual(problems, []);
console.log('console   clean');
