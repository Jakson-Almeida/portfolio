import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3, Euler } from 'three';
import {
  JOINTS, DOF, FLANGE, ACCEL, deg, forward, createFrames, tcpPosition, tcpOrientation,
  planPTP, trackJoints,
} from '../../robot/js/kinematics.js';

const frames = createFrames();
const tcp = (q) => tcpPosition(forward(q, frames), []);
const wrist = (q) => Array.from(forward(q, frames)[4].slice(12, 15));
const near = (a, b, eps = 1e-9) =>
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `[${a}] != [${b}]`));
const randomPose = () => JOINTS.map((j) => j.min + Math.random() * (j.max - j.min));

test('home pose (0,-90,90,0,0,0) matches the closed-form position', () => {
  near(tcp(deg([0, -90, 90, 0, 0, 0])), [0.35 + 1.2 + 0.215, 0, 0.675 + 1.15 - 0.041]);
});

test('reproduces the datasheet work envelope (wrist centre)', () => {
  // KR 210 R2700 extra brochure: A = 3026, B = 3451, C = 2696 mm.
  let reach = 0, top = -Infinity, bottom = Infinity;
  for (let a2 = -140; a2 <= -5; a2 += 0.5) {
    for (let a3 = -120; a3 <= 155; a3 += 0.5) {
      const [x, , z] = wrist(deg([0, a2, a3, 0, 0, 0]));
      reach = Math.max(reach, x);
      top = Math.max(top, z);
      bottom = Math.min(bottom, z);
    }
  }
  near([reach * 1000, top * 1000, (top - bottom) * 1000], [2696, 3026, 3451], 1);
});

test('axis directions follow the KUKA convention', () => {
  const home = deg([0, -90, 90, 0, 0, 0]);
  const moved = (i, d) => { const q = [...home]; q[i] += d; return tcp(q); };
  const p = tcp(home);
  assert.ok(moved(0, 0.1)[1] < p[1], 'A1+ turns clockwise seen from above');
  assert.ok(moved(1, 0.1)[2] < p[2], 'A2+ lowers the arm');
  assert.ok(moved(2, 0.1)[2] < p[2], 'A3+ lowers the forearm');
  assert.ok(moved(4, 0.1)[2] < p[2], 'A5+ lowers the tool');
  near(moved(3, 0.7), p); // in-line wrist: A4 and A6 do not move the flange
  near(moved(5, 0.7), p);
});

test('agrees with an independent matrix product (three.js)', () => {
  for (let n = 0; n < 500; n++) {
    const q = randomPose();
    const m = new Matrix4();
    JOINTS.forEach((j, i) => {
      m.multiply(new Matrix4().makeTranslation(...j.origin));
      m.multiply(new Matrix4().makeRotationAxis(new Vector3(...j.axis), q[i]));
    });
    const f = forward(q, frames);
    near(Array.from(f[DOF]), m.elements, 1e-12);
    near(tcpPosition(f, []), new Vector3(FLANGE, 0, 0).applyMatrix4(m).toArray(), 1e-12);

    // A, B, C must rebuild the tool orientation.
    const [A, B, C] = tcpOrientation(f);
    const tool = m.clone().multiply(new Matrix4().makeRotationY(Math.PI / 2));
    const abc = new Matrix4().makeRotationFromEuler(new Euler(C, B, A, 'ZYX'));
    tool.setPosition(0, 0, 0);
    near(abc.elements, tool.elements, 1e-9);
  }
});

test('PTP hits both ends, stays synchronised and within the limits', () => {
  for (let n = 0; n < 100; n++) {
    const a = randomPose(), b = randomPose();
    const move = planPTP(a, b);
    near(Array.from(move.sample(0, [])), a, 1e-12);
    near(Array.from(move.sample(move.duration, [])), b, 1e-12);
    const h = move.duration / 400;
    for (let k = 1; k < 400; k++) {
      const [p, c, x] = [-1, 0, 1].map((d) => move.sample((k + d) * h, []));
      for (let i = 0; i < DOF; i++) {
        assert.ok(Math.abs(x[i] - p[i]) / (2 * h) <= JOINTS[i].speed * 1.001);
        assert.ok(Math.abs(x[i] - 2 * c[i] + p[i]) / (h * h) <= ACCEL[i] * 1.001);
      }
    }
  }
});

test('live tracking converges without overshoot or limit violations', () => {
  for (let n = 0; n < 100; n++) {
    const q = randomPose(), target = randomPose(), start = [...q];
    const v = new Float64Array(DOF);
    let steps = 0;
    while (trackJoints(q, v, target, 1 / 60) && ++steps < 2000) {
      for (let i = 0; i < DOF; i++) {
        assert.ok(Math.abs(v[i]) <= JOINTS[i].speed + 1e-9);
        assert.ok(q[i] >= JOINTS[i].min && q[i] <= JOINTS[i].max);
        const over = (q[i] - target[i]) * Math.sign(target[i] - start[i]);
        assert.ok(over < 0.01, `axis ${i} overshoots ${over} rad`);
      }
    }
    assert.ok(steps < 2000, 'did not converge');
    near(q, target, 1e-4);
  }
});
