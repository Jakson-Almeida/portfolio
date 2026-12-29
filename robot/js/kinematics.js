/**
 * Forward kinematics of the KUKA KR 210 R2700 extra.
 *
 * Pure math: no rendering dependency, runs in the browser and in Node.
 * The renderer places every link with the matrices computed here, so what the
 * tests verify is exactly what is drawn.
 *
 * Units: metres and radians. Base frame: x forward, y left, z up.
 * Matrices: 16 numbers, column-major (same layout as WebGL / three.js).
 *
 * Sources: link lengths, axis directions and flange from the ROS-Industrial
 * KR QUANTEC URDF; 1200 mm forearm, axis ranges and speeds from the KUKA
 * datasheet of the KR 210 R2700 extra.
 */

const RAD = Math.PI / 180;

/** `origin`: joint position in the parent link. `axis`: unit rotation axis. */
export const JOINTS = [
  { name: 'A1', origin: [0, 0, 0.675],      axis: [0, 0, -1], min: -185, max: 185, speed: 123 },
  { name: 'A2', origin: [0.35, 0, 0],       axis: [0, 1, 0],  min: -140, max: -5,  speed: 115 },
  { name: 'A3', origin: [1.15, 0, 0],       axis: [0, 1, 0],  min: -120, max: 155, speed: 112 },
  { name: 'A4', origin: [1.2, 0, -0.041],   axis: [-1, 0, 0], min: -350, max: 350, speed: 179 },
  { name: 'A5', origin: [0, 0, 0],          axis: [0, 1, 0],  min: -125, max: 125, speed: 172 },
  { name: 'A6', origin: [0, 0, 0],          axis: [-1, 0, 0], min: -350, max: 350, speed: 219 },
].map((j) => ({ ...j, min: j.min * RAD, max: j.max * RAD, speed: j.speed * RAD }));

export const DOF = JOINTS.length;

/** Distance from the wrist centre to the mounting flange, along link 6 x. */
export const FLANGE = 0.215;

/** Seconds an axis takes to reach full speed. Sets the acceleration limits. */
const RAMP = 0.45;
export const ACCEL = JOINTS.map((j) => j.speed / RAMP);

export const deg = (values) => values.map((v) => v * RAD);

export const clampJoint = (i, v) => Math.min(JOINTS[i].max, Math.max(JOINTS[i].min, v));

/** out = parent · Translate(origin) · Rotate(axis, angle); axis is ±x, ±y or ±z. */
function jointTransform(out, p, origin, axis, angle) {
  const [ox, oy, oz] = origin;
  for (let r = 0; r < 3; r++) {
    out[12 + r] = p[r] * ox + p[4 + r] * oy + p[8 + r] * oz + p[12 + r];
  }
  // The rotation mixes only the two columns that are not the axis.
  const k = axis[0] ? 0 : axis[1] ? 1 : 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle) * axis[k];
  const a = ((k + 1) % 3) * 4;
  const b = ((k + 2) % 3) * 4;
  for (let r = 0; r < 3; r++) {
    const pa = p[a + r];
    const pb = p[b + r];
    out[k * 4 + r] = p[k * 4 + r];
    out[a + r] = c * pa + s * pb;
    out[b + r] = c * pb - s * pa;
  }
  out[3] = out[7] = out[11] = 0;
  out[15] = 1;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Buffers for `forward`: frames[0] is the base, frames[1..6] the links. */
export const createFrames = () =>
  Array.from({ length: DOF + 1 }, () => Float64Array.from(IDENTITY));

/** Computes the pose of every link. Allocation-free: safe to call per frame. */
export function forward(q, frames) {
  for (let i = 0; i < DOF; i++) {
    jointTransform(frames[i + 1], frames[i], JOINTS[i].origin, JOINTS[i].axis, q[i]);
  }
  return frames;
}

/** Flange centre in base coordinates. */
export function tcpPosition(frames, out = [0, 0, 0]) {
  const m = frames[DOF];
  for (let r = 0; r < 3; r++) out[r] = m[12 + r] + m[r] * FLANGE;
  return out;
}

/**
 * Tool orientation as KUKA A, B, C (Euler Z-Y'-X''), in radians.
 * The tool z axis leaves the flange, i.e. it is link 6 x.
 */
export function tcpOrientation(frames) {
  const m = frames[DOF];
  // Tool columns: X = -link z, Y = link y, Z = link x.
  const nx = -m[8], ny = -m[9], nz = -m[10];
  const B = Math.atan2(-nz, Math.hypot(nx, ny));
  if (Math.hypot(nx, ny) < 1e-9) return [0, B, Math.atan2(-m[2], m[5])];
  return [Math.atan2(ny, nx), B, Math.atan2(m[6], m[2])];
}

/* ------------------------------------------------------------------ motion */

/** Quintic blend: zero velocity and acceleration at both ends. */
const blend = (u) => u * u * u * (10 + u * (6 * u - 15));
const PEAK_SPEED = 1.875;
const PEAK_ACCEL = 10 / Math.sqrt(3);

/**
 * Synchronised point-to-point move (KUKA "PTP"): all axes start and stop
 * together and the slowest one sets the duration, within speed/accel limits.
 */
export function planPTP(from, to, override = 1) {
  const start = Float64Array.from(from);
  const delta = Float64Array.from(to, (v, i) => clampJoint(i, v) - start[i]);
  let duration = 0;
  for (let i = 0; i < DOF; i++) {
    const d = Math.abs(delta[i]);
    duration = Math.max(
      duration,
      (d * PEAK_SPEED) / (JOINTS[i].speed * override),
      Math.sqrt((d * PEAK_ACCEL) / (ACCEL[i] * override * override)),
    );
  }
  return {
    duration,
    sample(t, out) {
      const s = duration ? blend(Math.min(1, Math.max(0, t / duration))) : 1;
      for (let i = 0; i < DOF; i++) out[i] = start[i] + delta[i] * s;
      return out;
    },
  };
}

/**
 * Moves q towards target within the speed/accel limits of each axis. Used for
 * live input, where the target changes at any moment. Returns true if moving.
 * `override` in (0, 1] slows the axes down, like the override of a real robot.
 */
export function trackJoints(q, v, target, dt, override = 1) {
  let moving = false;
  for (let i = 0; i < DOF; i++) {
    const err = target[i] - q[i];
    if (Math.abs(err) < 1e-5 && Math.abs(v[i]) < 1e-3) {
      q[i] = target[i];
      v[i] = 0;
      continue;
    }
    moving = true;
    const e = Math.abs(err);
    const want = Math.sign(err) * Math.min(JOINTS[i].speed * override, 9 * e, Math.sqrt(1.4 * ACCEL[i] * override * e));
    const dv = ACCEL[i] * override * dt;
    v[i] += Math.min(dv, Math.max(-dv, want - v[i]));
    const next = clampJoint(i, q[i] + v[i] * dt);
    if (next !== q[i] + v[i] * dt) v[i] = 0;
    q[i] = next;
  }
  return moving;
}
