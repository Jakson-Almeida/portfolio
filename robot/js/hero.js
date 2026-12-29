/**
 * The robot inside the portfolio. In the hero it holds the profile photo and
 * points it at the cursor; further down it stands on the edge of each section.
 *
 * Forward kinematics only: cursor and section choose joint angles directly.
 * If anything fails (no WebGL 2, file://, network) the profile card stays.
 */
import { deg } from './kinematics.js';

const PHOTO = 0.78; // diameter of the photo, in metres
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = matchMedia('(min-width: 900px)');
const touch = matchMedia('(hover: none)');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const LEFT = -46; // further left the photo would cover the text
const YAW = 0.9; // camera azimuth: the arm can sweep from left to right in front of it
const HERO_VIEW = { yaw: YAW, pitch: 0.13, focus: [0.1, 1.2, 0], window: [3.5, 3.3] };
const PERCH_VIEW = { yaw: YAW, pitch: 0.03, focus: [0.1, 1.17, 0], window: [3.4, 2.46], floor: false };
const REST = deg([90 - (YAW * 180) / Math.PI + 40, -132, 150, 0, 60, 0]);

/**
 * Joint angles for a heading (degrees, 0 = towards the viewer, negative = left)
 * and a tilt (-1 looks up, 1 looks down).
 */
function posture(heading, tilt, { lean = -106, fold = 108 } = {}) {
  const a2 = lean + 12 * Math.max(0, tilt), a3 = fold + 30 * tilt;
  const level = 14 * tilt; // the tool stays nearly horizontal
  return deg([90 - (YAW * 180) / Math.PI - heading, a2, a3, 0, level - a2 - a3, 0]);
}

/** Where the robot stands in each section, and its attitude there. */
const SPOTS = [
  { host: '#robot-home', view: HERO_VIEW, neutral: [-30, 0] },
  { host: '.skills-grid', view: PERCH_VIEW, neutral: [-35, 0.1], arm: { lean: -122, fold: 128 } },
  { host: '.projects-grid', view: PERCH_VIEW, neutral: [-55, 0.7], arm: { lean: -92, fold: 104 } },
  { host: '.contact-form', view: PERCH_VIEW, neutral: [-25, -0.2], waves: true },
];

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
    if (spot !== SPOTS[0]) return;
    const { x, y, scale } = stage.mountOnScreen(PHOTO / 2);
    held.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${((PHOTO * scale) / 160).toFixed(3)})`;
  }

  /* ------------------------------------------------------------ attitude */
  let spot = SPOTS[0], cursor = null, busyUntil = 0, timers = [];

  function aim() {
    if (performance.now() < busyUntil || stage.grabbing) return;
    let [heading, tilt] = spot.neutral;
    if (cursor && !reduced) {
      const r = canvas.getBoundingClientRect();
      heading = clamp(((cursor[0] - r.left - r.width / 2) / (innerWidth / 2)) * 85, LEFT, 72);
      tilt = clamp((cursor[1] - r.top - r.height * 0.45) / (innerHeight / 2), -1, 1);
    } else if (touch.matches && !reduced) { // no cursor: scrolling moves it
      const progress = clamp(scrollY / innerHeight, 0, 1);
      heading = LEFT + 26 * progress;
      tilt = 0.5 - progress;
    }
    const pose = posture(heading, tilt, spot.arm);
    if (reduced) stage.jumpTo(pose);
    else stage.aim(pose);
  }

  function wave() {
    const beat = 750, swings = 5;
    busyUntil = performance.now() + beat * swings;
    for (let i = 0; i < swings; i++) {
      timers.push(setTimeout(() => stage.aim(posture(i % 2 ? 30 : -60, -0.1, { lean: -112, fold: 104 })), i * beat));
    }
    timers.push(setTimeout(aim, beat * swings + 20));
  }

  /* ------------------------------------------------- moving between spots */
  let moving = false;
  function enter(next) {
    timers.forEach(clearTimeout);
    timers = [];
    busyUntil = 0;
    spot = next;
    box.classList.toggle('perched', spot !== SPOTS[0]);
    document.querySelector(spot.host).prepend(box);
    stage.setView(spot.view);
    if (!reduced) stage.jumpTo(REST); // unfolds on arrival
    if (spot.waves && !reduced) wave();
    else aim();
    requestAnimationFrame(() => box.classList.add('visible'));
  }

  /** How much of the place where the robot would stand is on screen. */
  function visibility(s) {
    const r = document.querySelector(s.host).getBoundingClientRect();
    const [top, bottom] = s === SPOTS[0] ? [r.top, r.bottom] : [r.top - 190, r.top];
    return Math.max(0, Math.min(bottom, innerHeight) - Math.max(top, 70)) / (bottom - top);
  }
  function choose() {
    if (moving) return;
    const spots = wide.matches ? SPOTS : SPOTS.slice(0, 1);
    let best = spots.includes(spot) ? spot : spots[0], score = visibility(best) + 0.15;
    for (const s of spots) if (visibility(s) > score) { best = s; score = visibility(s); }
    if (best === spot) return;
    moving = true;
    box.classList.remove('visible');
    setTimeout(() => { moving = false; enter(best); choose(); }, 180);
  }

  /* -------------------------------------------------------------- events */
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    cursor = [e.clientX, e.clientY];
    aim();
  }, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => { cursor = null; aim(); });
  addEventListener('scroll', () => { choose(); aim(); }, { passive: true });
  wide.addEventListener('change', choose);
  // After being dragged by hand, the robot keeps the pose for a moment.
  const rest = () => { if (stage.grabbing) busyUntil = performance.now() + 2500; };
  canvas.addEventListener('pointerup', rest, { capture: true });
  canvas.addEventListener('pointercancel', rest, { capture: true });
  new MutationObserver(() => stage.setTheme(document.body.dataset.theme))
    .observe(document.body, { attributeFilter: ['data-theme'] });

  window.robot = stage;
  document.documentElement.classList.add('robot-live');
  enter(SPOTS[0]);
  choose();
}

// Wait for the page itself: the robot must not delay it.
if (document.readyState === 'complete') start();
else addEventListener('load', start, { once: true });
