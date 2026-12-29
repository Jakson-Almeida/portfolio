/**
 * Sculpts the robot and writes robot/assets/robot.mesh.   Run: npm run bake
 *
 * Every link is authored around the joint positions of kinematics.js, with
 * proportions measured on the reference photo (1 m = 326 px).
 * File: gzip( u32 jsonBytes | json | padding | per part: Int16 xyz+material,
 * Int8 normal+ao, Uint16 indices | decal ).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  Mesh, ready, sculpt, lathe, drum, bolt, boltCircle, block, occlusion, optimise, project,
  smin, smax, smooth, mix, extrude, box, cone, slot,
} from './sculpt.mjs';

const { abs, min, max, hypot, sin, PI } = Math;
await ready;

// Palette slots; colours live in robot/js/model.js.
const ORANGE = 0, CAST = 1, STEEL = 2, PLASTIC = 3, WHITE = 4, BRIGHT = 5, GAP = 6;

const X = [1, 0, 0], Y = [0, 1, 0], NY = [0, -1, 0], Z = [0, 0, 1];
const ARM_IN = -0.128, ARM_OUT = -0.292; // link arm thickness, along y
const parts = {};
const join = (...meshes) => meshes.reduce((m, o) => m.append(o), new Mesh());

/* ---------------------------------------------------------------- base */
{
  const chamfered = (x, y, a, c) => max(abs(x) - a, abs(y) - a, (abs(x) + abs(y) - c) * Math.SQRT1_2);
  const sdf = (x, y, z) => {
    const n = max(abs(x), abs(y)), t = min(abs(x), abs(y)); // same design on the 4 sides
    const a = mix(0.39, 0.368, smooth(0.04, 0.27, z));
    let d = extrude(chamfered(x, y, a, a * 1.62), z, 0.0, 0.268, 0.018);
    d = smin(d, extrude(chamfered(x, y, 0.408, 0.68), z, 0, 0.042, 0.01), 0.02);
    d = smax(d, -box(n - 0.4, t - 0.2, z - 0.15, 0.11, 0.075, 0.042, 0.022), 0.014);
    d = smax(d, -box(n - 0.42, t, z - 0.17, 0.1, 0.078, 0.14, 0.02), 0.014);
    d = smin(d, max(hypot(n - 0.33, t) - 0.045, z - 0.262, -z), 0.03);
    return smin(d, extrude(hypot(x, y) - 0.285, z, 0.2, 0.288, 0.008), 0.02);
  };
  const m = join(
    sculpt(sdf, [-0.43, -0.43, -0.02], [0.43, 0.43, 0.31], CAST, 0.008),
    drum([0, 0, 0], Z, 0.28, 0.352, 0.248, GAP, 48),
  );
  for (let i = 0; i < 30; i++) m.append(block([0.25, 0, 0.314], [0.016, 0.017, 0.026], CAST, (i / 30) * 2 * PI));
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    m.append(drum([sx * 0.352, sy * 0.262, 0.036], Z, 0, 0.018, 0.026, STEEL, 16));
    m.append(drum([sx * 0.262, sy * 0.352, 0.036], Z, 0, 0.018, 0.026, STEEL, 16));
    m.append(bolt([sx * 0.352, sy * 0.262, 0.054], Z, 0.015, 0.014, BRIGHT));
    m.append(bolt([sx * 0.262, sy * 0.352, 0.054], Z, 0.015, 0.014, BRIGHT));
  }
  parts.base = { mesh: m, floor: true };
}

/* ------------------------------------------- link 1: rotating column */
// Authored in base coordinates (A1 = 0); A2 crosses (0.35, 0.675).
const COUNTER = [-0.25, -0.212, 0.655]; // trunnion of the counterbalance
{
  const sdf = (x, y, z) => {
    const r = hypot(x, y);
    let d = extrude(r - 0.278, z, 0.35, 0.405, 0.012);
    d = smin(d, max(cone(x, y, z, [0.02, 0.03, 0.4], [0.06, 0.05, 0.6], 0.255, 0.2), 0.37 - z), 0.05);
    // Side profile: A2 hub blended into the shoulder.
    const hub = hypot(x - 0.35, z - 0.675) - 0.262;
    const shoulder = slot(x, z, 0.0, 0.5, 0.25, 0.56, 0.13, 0.17);
    d = smin(d, extrude(smin(hub, shoulder, 0.09), y, -0.092, 0.215, 0.035), 0.05);
    d = smin(d, extrude(hypot(x - 0.35, z - 0.675) - 0.15, y, 0.1, 0.262, 0.02), 0.04);
    // Rear arm that carries the counterbalance.
    d = smin(d, box(x + 0.2, y - 0.0, z - 0.575, 0.2, 0.125, 0.085, 0.03), 0.07);
    d = smin(d, box(x + 0.26, y + 0.085, z - 0.64, 0.085, 0.062, 0.075, 0.025), 0.03);
    return d;
  };
  const m = join(
    sculpt(sdf, [-0.44, -0.3, 0.33], [0.65, 0.31, 0.97], ORANGE, 0.008),
    // Reducer between column and link arm.
    drum([0.35, 0, 0.675], NY, 0.088, 0.128, 0.215, GAP, 48),
    drum([0.35, 0, 0.675], NY, 0.088, 0.108, 0.236, STEEL, 48),
    boltCircle([0.35, -0.0895, 0.675], NY, 0.248, 32, 0.0075, 0.008, STEEL),
    // A2 and A1 motors.
    drum([0.35, 0.25, 0.675], Y, 0, 0.03, 0.105, STEEL, 32),
    drum([0.35, 0.28, 0.675], Y, 0, 0.17, 0.082, PLASTIC, 28, 0.012),
    boltCircle([0.35, 0.28, 0.675], Y, 0.094, 8, 0.008, 0.008, BRIGHT),
    drum([-0.2, 0.05, 0.62], Z, 0, 0.05, 0.088, ORANGE, 32, 0.01),
    drum([-0.2, 0.05, 0.67], Z, 0, 0.13, 0.07, PLASTIC, 28, 0.012),
    // Counterbalance pin, stop block, hose clamp.
    drum(COUNTER, NY, -0.075, 0.066, 0.02, STEEL, 16),
    block([0.585, -0.07, 0.735], [0.022, 0.03, 0.013], WHITE),
    block([-0.3, -0.225, 0.475], [0.022, 0.045, 0.045], PLASTIC),
    block([-0.3, -0.15, 0.5], [0.014, 0.05, 0.014], STEEL),
    boltCircle([0, 0, 0.404], Z, 0.262, 20, 0.007, 0.007, STEEL),
  );
  parts.link1 = { mesh: m, map: ([x, y, z]) => [x, y, z - 0.675], dir: (v) => v };
}

/* ------------------------------------------------ link 2: link arm */
// Authored upright: x forward, z up from A2. Link frame = (z, y, -x).
const ROD = [-0.262, 0.0]; // counterbalance eye
{
  const mid = (ARM_IN + ARM_OUT) / 2;
  const arc = (x, z, cx, cz, radius, from, to) => { // distance to an arc centreline
    let a = Math.atan2(z - cz, x - cx) - from;
    a -= Math.floor((a + PI - (to - from) / 2) / (2 * PI)) * 2 * PI;
    a = min(to - from, max(0, a)) + from;
    return hypot(x - cx - radius * Math.cos(a), z - cz - radius * sin(a));
  };
  const sdf = (x, y, z) => {
    const r0 = hypot(x, z), r1 = hypot(x, z - 1.15);
    const web = slot(x, z, 0.0, 0.1, -0.012, 1.02, 0.168, 0.138);
    let outline = smin(web, r0 - 0.235, 0.16);
    outline = smin(outline, r1 - 0.178, 0.14);
    outline = smin(outline, slot(x, z, -0.1, 0.0, ROD[0], ROD[1], 0.09, 0.05), 0.05);
    // The web is slimmer than the two hubs.
    const slim = smooth(0.16, 0.34, z) * (1 - smooth(0.9, 1.06, z));
    let d = extrude(outline, y, ARM_OUT + 0.014 * slim, ARM_IN - 0.02 * slim, 0.036);

    const out = y - ARM_OUT; // depth measured from the outer face
    // Long lens-shaped pocket with a soft ridge inside.
    const lens = slot(x, z, -0.03, 0.36, -0.034, 0.86, 0.052, 0.036);
    d = smax(d, -max(lens, out - 0.036), 0.02);
    d = smin(d, max(slot(x, z, -0.03, 0.4, -0.034, 0.82, 0.02, 0.012), 0.022 - out, out - 0.06), 0.02);
    // Raised identification plates.
    d = smin(d, box(x + 0.02, out - 0.012, z - 0.235, 0.058, 0.014, 0.024, 0.006), 0.006);
    d = smin(d, box(x + 0.026, out - 0.012, z - 0.945, 0.05, 0.014, 0.022, 0.006), 0.006);
    // Hub cap, and the windows that let the hoses through.
    d = smin(d, extrude(r0 - 0.118, y, ARM_OUT - 0.012, ARM_OUT + 0.05, 0.01), 0.016);
    d = smax(d, -max(arc(x, z, 0, 0, 0.17, 1.75, 2.95) - 0.034, out - 0.12), 0.016);
    d = smax(d, -max(arc(x, z, 0, 1.15, 0.112, 1.2, 3.7) - 0.036, out - 0.13), 0.016);
    // Lightening pocket on the inner face.
    const inner = ARM_IN - y;
    return smax(d, -max(slot(x, z, -0.01, 0.38, -0.014, 0.84, 0.075, 0.06), inner - 0.06), 0.025);
  };
  const m = join(
    sculpt(sdf, [-0.36, -0.34, -0.28], [0.28, -0.09, 1.37], ORANGE, 0.0065),
    drum([0, 0, 0], NY, 0.3, 0.31, 0.06, ORANGE, 32),
    boltCircle([0, ARM_OUT - 0.011, 0], NY, 0.098, 12, 0.0085, 0.007, ORANGE),
    // Counterbalance eye, rubber stops on the back edge.
    drum([ROD[0], 0, ROD[1]], NY, 0.12, 0.302, 0.03, STEEL, 20),
    bolt([ROD[0], -0.302, ROD[1]], NY, 0.016, 0.01, BRIGHT),
    block([-0.158, mid, 0.98], [0.016, 0.028, 0.032], PLASTIC),
    block([-0.166, mid, 0.83], [0.016, 0.028, 0.032], PLASTIC),
  );
  const turn = ([x, y, z]) => [z, y, -x];
  parts.link2 = { mesh: m, map: turn, dir: turn };
}

/* ------------------------------------------------- link 3: forearm */
const AXIS = -0.041; // height of the A4 axis in the A3 frame
let forearm;
{
  const sdf = (x, y, z) => {
    let d = extrude(hypot(x, z) - 0.182, y, -0.092, 0.16, 0.03);
    // Bulky gearbox that tapers into the tube.
    d = smin(d, box(x - 0.05, y - 0.03, z + 0.03, 0.2, 0.118, 0.158, 0.06), 0.06);
    const t = min(1, max(0, (x - 0.08) / 0.62));
    const r = mix(0.176, 0.12, t * (1.55 - 0.55 * t));
    d = smin(d, max((hypot(y - 0.02 * (1 - t), z - AXIS - 0.004 * (1 - t)) - r) * 0.97, x - 0.8, 0.02 - x), 0.05);
    // Strengthening rib under the elbow, hose bracket on top, casting seam.
    d = smin(d, slot(x, z, 0.05, -0.15, 0.42, -0.12, 0.05, 0.02) + max(0, abs(y - 0.02) - 0.03), 0.05);
    d = smin(d, box(x - 0.2, y - 0.0, z - 0.125, 0.055, 0.05, 0.03, 0.012), 0.03);
    d = max(d, -(hypot(x - 0.615, hypot(y, z - AXIS) - 0.131) - 0.0045));
    return smin(d, extrude(hypot(y, z - AXIS) - 0.127, x, 0.755, 0.8, 0.006), 0.012);
  };
  const c = [0, 0, AXIS];
  forearm = join(
    sculpt(sdf, [-0.22, -0.22, -0.28], [0.83, 0.24, 0.22], ORANGE, 0.0065),
    drum([0, 0, 0], NY, 0.088, 0.128, 0.152, GAP, 48),
    drum([0, 0, 0], NY, 0.088, 0.106, 0.17, STEEL, 48),
    boltCircle([0, -0.09, 0], NY, 0.174, 26, 0.0065, 0.007, STEEL),
    // Wrist flange: dark joint line plus the ring of bolts of the photo.
    drum(c, X, 0.795, 0.815, 0.117, GAP, 48),
    drum(c, X, 0.812, 0.862, 0.128, ORANGE, 48, 0.006),
    boltCircle([0.755, 0, AXIS], [-1, 0, 0], 0.1225, 24, 0.0065, 0.007, STEEL),
    boltCircle([0.862, 0, AXIS], X, 0.115, 24, 0.007, 0.007, STEEL),
    drum(c, X, 0.858, 0.885, 0.1, GAP, 40),
    // A4-A6 motors behind the elbow.
    ...[[0.1, 0.045], [0.1, -0.105], [-0.02, -0.03]].flatMap(([y, z]) => [
      drum([-0.13, y, z], [-1, 0, 0], 0, 0.035, 0.062, STEEL, 24),
      drum([-0.165, y, z], [-1, 0, 0], 0, 0.13, 0.052, PLASTIC, 24, 0.01),
    ]),
    // Hose socket and the white stop seen next to the link arm.
    drum([0.205, 0, 0.165], [1, 0, 0.12], -0.06, 0.05, 0.044, PLASTIC, 24, 0.006),
    block([0.165, -0.098, 0.03], [0.026, 0.02, 0.014], WHITE),
  );
  parts.link3 = { mesh: forearm };
}

/* ------------------------------- links 4, 5, 6: in-line wrist (origin = wrist centre) */
{
  const sdf = (x, y, z) => {
    let d = extrude(hypot(y, z) - 0.112, x, -0.312, -0.262, 0.01);
    d = smin(d, max(cone(x, y, z, [-0.27, 0, 0], [-0.1, 0, 0], 0.062, 0.07), -0.3 - x), 0.05);
    // Fork: two cheeks around A5 joined behind it.
    const cheek = slot(x, z, -0.1, 0.0, 0.0, 0.0, 0.074, 0.088);
    const fork = extrude(cheek, y, -0.138, 0.138, 0.024);
    const mouth = max(hypot(max(0, -x - 0.0) * 0.98, z) - 0.098, abs(y) - 0.076);
    d = smin(d, smax(fork, -min(mouth, box(x - 0.1, y, z, 0.12, 0.076, 0.2, 0.01)), 0.012), 0.04);
    return smin(d, extrude(hypot(x, z) - 0.07, abs(y), 0.12, 0.147, 0.008), 0.012);
  };
  const m = join(sculpt(sdf, [-0.34, -0.17, -0.15], [0.12, 0.17, 0.15], ORANGE, 0.0055));
  for (const s of [-1, 1]) {
    m.append(boltCircle([0, s * 0.1465, 0], [0, s, 0], 0.055, 8, 0.0075, 0.006, STEEL));
    m.append(boltCircle([-0.1, s * 0.137, 0], [0, s, 0], 0.052, 5, 0.0075, 0.006, STEEL, PI * 0.0, PI));
  }
  m.append(boltCircle([-0.263, 0, 0], X, 0.092, 14, 0.0075, 0.008, STEEL));
  parts.link4 = { mesh: m };
}
{
  const sdf = (x, y, z) => {
    let d = extrude(hypot(x, z) - 0.086, y, -0.072, 0.072, 0.012);
    d = smin(d, max(cone(x, y, z, [0, 0, 0], [0.13, 0, 0], 0.07, 0.1), x - 0.13), 0.03);
    return smin(d, extrude(hypot(y, z) - 0.108, x, 0.1, 0.156, 0.012), 0.02);
  };
  parts.link5 = {
    mesh: join(
      sculpt(sdf, [-0.11, -0.13, -0.13], [0.18, 0.13, 0.13], ORANGE, 0.0055),
      boltCircle([0.1015, 0, 0], [-1, 0, 0], 0.095, 14, 0.0065, 0.006, STEEL),
      drum([0, 0, 0], X, 0.15, 0.162, 0.098, GAP, 40),
    ),
  };
  parts.link6 = {
    mesh: join(
      lathe([0, 0, 0], X, [
        [0.16, 0], [0.16, 0.108], [0.163, 0.112], [0.178, 0.112], [0.18, 0.108], [0.186, 0.108], [0.188, 0.112],
        [0.206, 0.112], [0.21, 0.108], [0.21, 0.092], [0.215, 0.09], [0.215, 0.052], [0.213, 0.05], [0.203, 0.05], [0.203, 0],
      ], CAST, 48),
      boltCircle([0.2145, 0, 0], X, 0.071, 11, 0.007, 0.0015, GAP),
      boltCircle([0.2095, 0, 0], X, 0.1, 20, 0.005, 0.004, STEEL),
      drum([0.215, 0, 0.071], X, -0.002, 0.004, 0.006, BRIGHT, 10, 0.001),
    ),
  };
}

/* ----------------------------------------- counterbalance (x points to the link arm) */
const BELLOWS = 0.3;
{
  const sdf = (x, y, z) => {
    let d = extrude(hypot(y, z) - 0.046, x, -0.2, 0.13, 0.006);
    d = smin(d, box(x + 0.03, y, z, 0.06, 0.055, 0.058, 0.014), 0.012);
    const ball = (s) => cone(x, y, s * z, [-0.085, 0, 0.122], [-0.005, 0, 0.112], 0.07, 0.054);
    d = smin(d, min(ball(1), ball(-1)), 0.01);
    return smin(d, box(x - 0.05, y, abs(z) - 0.06, 0.022, 0.028, 0.03, 0.008), 0.01);
  };
  parts.counter = {
    mesh: join(
      sculpt(sdf, [-0.23, -0.1, -0.2], [0.16, 0.1, 0.2], CAST, 0.0055),
      drum([0, 0, 0], X, -0.225, -0.185, 0.06, CAST, 32, 0.006),
      ...[-1, 1].map((s) => drum([-0.226, 0, s * 0.024], X, -0.003, 0.003, 0.013, STEEL, 14, 0.001)),
      drum([0.03, 0, 0], X, -0.004, 0.014, 0.051, BRIGHT, 32, 0.002),
      // Pressure gauge and valves.
      drum([0.05, -0.03, 0.088], NY, 0, 0.03, 0.026, BRIGHT, 20, 0.003),
      drum([0.05, -0.0605, 0.088], NY, 0, 0.001, 0.021, WHITE, 20, 0.0005),
      block([0.05, -0.0622, 0.092], [0.0015, 0.0005, 0.009], GAP),
      drum([0.09, -0.02, -0.07], NY, 0, 0.03, 0.011, BRIGHT, 12),
    ),
  };
  const folds = 11, profile = [[0, 0], [0, 0.036]];
  for (let i = 0; i < folds; i++) {
    profile.push([((i + 0.5) / folds) * BELLOWS, 0.054], [((i + 1) / folds) * BELLOWS, 0.037]);
  }
  parts.bellows = { mesh: lathe([0, 0, 0], X, [...profile, [BELLOWS, 0]], PLASTIC, 24) };
}

/* ---------------------------------------------------------------- export */
const header = { counter: { pivot: [COUNTER[0], COUNTER[1], COUNTER[2] - 0.675], rod: [ROD[1], COUNTER[1], -ROD[0]], front: 0.13, bellows: BELLOWS }, parts: [] };
const chunks = [];
let offset = 0;
const push = (array) => {
  const at = offset, bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
  offset += bytes.length + ((4 - (bytes.length % 4)) % 4);
  return at;
};
const i8 = (v) => Math.round(max(-1, min(1, v)) * 127);
let triangles = 0;

for (const [name, part] of Object.entries(parts)) {
  const ao = occlusion(part.mesh, { floor: part.floor });
  const local = part.map ? new Mesh().append(part.mesh, part.map, part.dir) : part.mesh;
  const m = optimise(local, ao);
  const count = m.mat.length, scale = m.pos.reduce((a, v) => max(a, abs(v)), 0);
  if (count > 65535) throw new Error(`${name}: too many vertices`);
  const pos = new Int16Array(count * 4), nor = new Int8Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      pos[i * 4 + k] = Math.round((m.pos[i * 3 + k] / scale) * 32767);
      nor[i * 4 + k] = i8(m.nor[i * 3 + k]);
    }
    pos[i * 4 + 3] = m.mat[i];
    nor[i * 4 + 3] = i8(m.ao[i]);
  }
  header.parts.push({ name, scale, vertices: count, indices: m.idx.length, pos: push(pos), nor: push(nor), idx: push(Uint16Array.from(m.idx)) });
  triangles += m.idx.length / 3;
  console.log(name.padEnd(8), String(count).padStart(6), 'vertices', String(m.idx.length / 3).padStart(6), 'triangles');
}

const decal = { pos: [], nor: [], uv: [], idx: [] };
for (const side of [-1, 1]) {
  const d = project(forearm, { x: 0.435, z: AXIS + 0.012, w: 0.345, h: 0.066, side, nx: 24 });
  const base = decal.pos.length / 3;
  decal.idx.push(...d.idx.map((i) => i + base));
  for (const k of ['pos', 'nor', 'uv']) decal[k].push(...d[k]);
}
header.decal = {
  vertices: decal.pos.length / 3, indices: decal.idx.length,
  pos: push(new Float32Array(decal.pos)), nor: push(new Float32Array(decal.nor)),
  uv: push(new Float32Array(decal.uv)), idx: push(new Uint16Array(decal.idx)),
};

const json = Buffer.from(JSON.stringify(header));
const pad = (4 - (json.length % 4)) % 4;
const size = Buffer.alloc(4);
size.writeUInt32LE(json.length + pad);
const raw = Buffer.concat([size, json, Buffer.alloc(pad, 32), ...chunks]);
const file = gzipSync(raw, { level: 9 });
mkdirSync(new URL('../../robot/assets/', import.meta.url), { recursive: true });
writeFileSync(new URL('../../robot/assets/robot.mesh', import.meta.url), file);
console.log(`${triangles} triangles, ${(raw.length / 1024).toFixed(0)} KB raw, ${(file.length / 1024).toFixed(0)} KB gzip`);
