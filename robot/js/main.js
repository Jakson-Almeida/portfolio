import { DOF, JOINTS, tcpOrientation } from './kinematics.js';
import { PHOTO_POSE, createStage } from './stage.js';

const DEG = 180 / Math.PI;
const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const params = new URLSearchParams(location.search);

const theme = params.get('theme') ?? localStorage.getItem('theme') ?? 'dark';
root.dataset.theme = theme;
root.classList.toggle('clean', params.has('clean'));

// On phones the panel would cover the robot: start collapsed.
if (matchMedia('(max-width: 640px)').matches) document.querySelector('.panel').open = false;

const rows = JOINTS.map((joint, i) => {
  const row = document.createElement('label');
  row.className = 'joint';
  row.innerHTML = `<span>${joint.name}</span>
    <input type="range" min="${Math.round(joint.min * DEG)}" max="${Math.round(joint.max * DEG)}" step="0.5" aria-label="${joint.name} angle in degrees">
    <output></output>`;
  $('joints').append(row);
  const [, input, output] = row.children;
  input.addEventListener('input', () => stage?.setJoint(i, input.value / DEG));
  row.addEventListener('pointerenter', () => stage?.highlight(i));
  row.addEventListener('pointerleave', () => stage?.highlight(-1));
  return { row, input, output, shown: '' };
});

const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

function update({ q, target, tcp, frames }) {
  for (let i = 0; i < DOF; i++) {
    const r = rows[i], text = `${(q[i] * DEG).toFixed(1)}°`;
    if (text !== r.shown) r.output.textContent = r.shown = text;
    if (document.activeElement !== r.input || stage?.mode !== 'manual') r.input.value = target[i] * DEG;
  }
  const abc = tcpOrientation(frames);
  ['x', 'y', 'z'].forEach((k, i) => setText($(k), (tcp[i] * 1000).toFixed(0)));
  ['a', 'b', 'c'].forEach((k, i) => setText($(k), (abc[i] * DEG).toFixed(1)));
}

function showMode(mode) {
  const playing = mode === 'auto';
  setText($('play'), playing ? 'Pause' : 'Play demo');
  $('play').setAttribute('aria-pressed', playing);
}

let stage;
try {
  stage = await createStage($('stage'), {
    model: new URL('../assets/robot.mesh', import.meta.url),
    theme,
    autoplay: !params.has('still') && !matchMedia('(prefers-reduced-motion: reduce)').matches,
    onUpdate: update,
    onMode: showMode,
  });
  showMode(stage.mode);
  window.robot = stage;
  root.classList.add('ready');
} catch (error) {
  console.error(error);
  $('message').textContent = 'This demo needs WebGL 2, which is not available in this browser.';
}

$('play').addEventListener('click', () => (stage.mode === 'auto' ? stage.pause() : stage.play()));
$('home').addEventListener('click', () => { stage.moveTo(PHOTO_POSE); stage.resetView(); });
$('clear').addEventListener('click', () => stage.clearTrail());
$('stage').addEventListener('jointhover', ({ detail }) => {
  rows.forEach((r, i) => r.row.classList.toggle('active', i === detail));
});
