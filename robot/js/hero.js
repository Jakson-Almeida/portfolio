/**
 * The robot inside the portfolio. In the hero it holds the profile photo and
 * points it at the cursor.
 *
 * Forward kinematics only: the cursor chooses joint angles directly.
 * If anything fails (no WebGL 2, file://, network) the profile card stays.
 */
import { deg } from './kinematics.js';

const PHOTO = 0.78; // diameter of the photo, in metres
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(hover: none)');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const LEFT = -46; // further left the photo would cover the text
const YAW = 0.9; // camera azimuth: the arm can sweep from left to right in front of it
const HERO_VIEW = { yaw: YAW, pitch: 0.13, focus: [0.1, 1.2, 0], window: [3.5, 3.3] };
const NEUTRAL = [-30, 0];

/**
 * Joint angles for a heading (degrees, 0 = towards the viewer, negative = left)
 * and a tilt (-1 looks up, 1 looks down).
 */
function posture(heading, tilt) {
  const a2 = -106 + 12 * Math.max(0, tilt), a3 = 108 + 30 * tilt;
  const level = 14 * tilt; // the tool stays nearly horizontal
  return deg([90 - (YAW * 180) / Math.PI - heading, a2, a3, 0, level - a2 - a3, 0]);
}

async function start() {
  const home = document.querySelector('#robot-home');
  const photo = home?.querySelector('.profile-image img');
  if (!photo || navigator.connection?.saveData) return;

  const box = document.createElement('div');
  box.className = 'robot-stage';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Industrial robot arm that follows the cursor. Its links can be dragged.');
  const held = photo.cloneNode();
  held.className = 'robot-photo';
  const link = Object.assign(document.createElement('a'), { className: 'robot-link', href: 'robot/', textContent: 'Drag the robot or explore its kinematics' });
  box.append(canvas, held, link);
  home.append(box);

  let stage;
  try {
    const { createStage } = await import('./stage.js');
    stage = await createStage(canvas, {
      model: new URL('../assets/robot.mesh', import.meta.url),
      theme: document.body.dataset.theme,
      autoplay: false,
      embed: true,
      override: 0.7,
      view: HERO_VIEW,
      onFrame: () => stage && holdPhoto(),
    });
  } catch (error) {
    console.warn('Robot disabled:', error);
    box.remove();
    return;
  }

  function holdPhoto() {
    const { x, y, scale } = stage.mountOnScreen(PHOTO / 2);
    held.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${((PHOTO * scale) / 160).toFixed(3)})`;
  }

  let cursor = null, busyUntil = 0;

  function aim() {
    if (performance.now() < busyUntil || stage.grabbing) return;
    let [heading, tilt] = NEUTRAL;
    if (cursor && !reduced) {
      const r = canvas.getBoundingClientRect();
      heading = clamp(((cursor[0] - r.left - r.width / 2) / (innerWidth / 2)) * 85, LEFT, 72);
      tilt = clamp((cursor[1] - r.top - r.height * 0.45) / (innerHeight / 2), -1, 1);
    } else if (touch.matches && !reduced) { // no cursor: scrolling moves it
      const progress = clamp(scrollY / innerHeight, 0, 1);
      heading = LEFT + 26 * progress;
      tilt = 0.5 - progress;
    }
    const pose = posture(heading, tilt);
    if (reduced) stage.jumpTo(pose);
    else stage.aim(pose);
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    cursor = [e.clientX, e.clientY];
    aim();
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => { cursor = null; aim(); });
  addEventListener('scroll', aim, { passive: true });
  // After being dragged by hand, the robot keeps the pose for a moment.
  const rest = () => { if (stage.grabbing) busyUntil = performance.now() + 2500; };
  canvas.addEventListener('pointerup', rest, { capture: true });
  canvas.addEventListener('pointercancel', rest, { capture: true });
  new MutationObserver(() => stage.setTheme(document.body.dataset.theme))
    .observe(document.body, { attributeFilter: ['data-theme'] });

  window.robot = stage;
  document.documentElement.classList.add('robot-live');
  aim();
  requestAnimationFrame(() => box.classList.add('visible'));
}

// Wait for the page itself: the robot must not delay it.
if (document.readyState === 'complete') start();
else addEventListener('load', start, { once: true });
