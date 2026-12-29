/**
 * The two corrugated hoses. They bend with A2 and A3, so their centrelines are
 * rebuilt from the joint angles, in the frame of link 1 (A1 just carries them).
 */
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Sphere, Vector3 } from 'three';

const { PI, sin, cos, sqrt, max, min, hypot } = Math;
const SIDES = 9;
const LOWER = { rings: 210, radius: 0.031 };
const UPPER = { rings: 132, radius: 0.034 };
const DENSE = 120;

const mix = (a, b, t) => a + (b - a) * t;

/** Centripetal-ish Catmull-Rom through `pts`, resampled at even arc length. */
function centreline(pts, rings, out) {
  const dense = [], length = [0];
  const last = pts.length - 1;
  for (let i = 0; i <= DENSE; i++) {
    const s = (i / DENSE) * last, k = min(last - 1, Math.floor(s)), t = s - k;
    const a = pts[max(0, k - 1)], b = pts[k], c = pts[k + 1], d = pts[min(last, k + 2)];
    dense.push([0, 1, 2].map((j) => b[j] + 0.5 * t * (c[j] - a[j]
      + t * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + t * (3 * (b[j] - c[j]) + d[j] - a[j])))));
    if (i) {
      const p = dense[i - 1], q = dense[i];
      length.push(length[i - 1] + hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
    }
  }
  for (let i = 0, k = 0; i < rings; i++) {
    const want = (i / (rings - 1)) * length[DENSE];
    while (k < DENSE - 1 && length[k + 1] < want) k++;
    const t = (want - length[k]) / (length[k + 1] - length[k] || 1);
    for (let j = 0; j < 3; j++) out[i * 3 + j] = mix(dense[k][j], dense[k + 1][j], t);
  }
}

export class Hoses {
  constructor(plasticSlot) {
    const rings = LOWER.rings + UPPER.rings, count = rings * SIDES;
    this.geometry = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
    this.nor = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
    const mat = new Float32Array(count).fill(plasticSlot), ao = new Float32Array(count), idx = [];
    for (let r = 0; r < rings; r++) for (let s = 0; s < SIDES; s++) {
      ao[r * SIDES + s] = r & 1 ? 1 : 0.35; // dark grooves read as corrugation
      if (r === rings - 1 || r === LOWER.rings - 1) continue;
      const a = r * SIDES + s, b = r * SIDES + ((s + 1) % SIDES);
      idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
    this.geometry.setAttribute('position', this.pos);
    this.geometry.setAttribute('normal', this.nor);
    this.geometry.setAttribute('aMat', new BufferAttribute(mat, 1));
    this.geometry.setAttribute('aAo', new BufferAttribute(ao, 1));
    this.geometry.setIndex(idx);
    this.geometry.boundingSphere = new Sphere(new Vector3(0.2, 0, 0.5), 2.2);
    this.line = new Float32Array(max(LOWER.rings, UPPER.rings) * 3);
  }

  update(a2, a3) {
    if (a2 === this.a2 && a3 === this.a3) return;
    this.a2 = a2;
    this.a3 = a3;
    const lean = a2 + PI / 2, pitch = a2 + a3;
    const arm = (x, y, z) => [0.35 + x * cos(lean) + z * sin(lean), y, z * cos(lean) - x * sin(lean)];
    const elbow = arm(0, 0, 1.15);
    const forearm = (x, y, z) => [
      elbow[0] + x * cos(pitch) + z * sin(pitch), y, elbow[2] + z * cos(pitch) - x * sin(pitch),
    ];
    const around = (c, angle, r, y) => [c[0] + r * cos(angle), y, c[2] + r * sin(angle)];

    // Lower hose: out of the link arm window, around A2, back to the column.
    const hub = [0.35, 0, 0];
    const from = 3.0 - lean, to = max(from + 0.25, 3.95);
    centreline([
      around(hub, 2.0 - lean, 0.165, -0.225),
      around(hub, 2.55 - lean, 0.172, -0.255),
      around(hub, from, 0.2, -0.318),
      around(hub, mix(from, to, 0.5), 0.245, -0.335),
      around(hub, to, 0.27, -0.325),
      [-0.06, -0.29, -0.225],
      [-0.3, -0.265, -0.2],
      [-0.45, -0.25, -0.165],
      [-0.485, -0.19, -0.09],
      [-0.4, -0.1, -0.07],
    ], LOWER.rings, this.line);
    this.sweep(0, LOWER);

    // Upper hose: wraps the elbow; when the arm opens, the slack bulges out.
    const start = 3.75 - lean, end = 0.98 - pitch, wrap = start - end;
    const slack = min(0.15, max(0, (2.6 - wrap) * 0.07));
    const lap = (t, r, y) => around(elbow, start - wrap * t, r + slack * sin(PI * t), y);
    centreline([
      lap(0, 0.108, -0.225),
      lap(0.16, 0.118, -0.25),
      lap(0.36, 0.165, -0.262),
      lap(0.58, 0.222, -0.2),
      lap(0.8, 0.246, -0.105),
      forearm(0.08, -0.018, 0.182),
      forearm(0.16, 0, 0.162),
    ], UPPER.rings, this.line);
    this.sweep(LOWER.rings, UPPER);

    this.pos.needsUpdate = this.nor.needsUpdate = true;
  }

  sweep(firstRing, { rings, radius }) {
    const l = this.line, pos = this.pos.array, nor = this.nor.array;
    let o = firstRing * SIDES * 3;
    let ux = 0, uy = 1, uz = 0;
    for (let i = 0; i < rings; i++) {
      const a = max(0, i - 1) * 3, b = min(rings - 1, i + 1) * 3;
      let tx = l[b] - l[a], ty = l[b + 1] - l[a + 1], tz = l[b + 2] - l[a + 2];
      const tl = 1 / (hypot(tx, ty, tz) || 1);
      tx *= tl; ty *= tl; tz *= tl;
      // Carry the previous reference vector along, so the tube never twists.
      const d = ux * tx + uy * ty + uz * tz;
      ux -= d * tx; uy -= d * ty; uz -= d * tz;
      const ul = 1 / (sqrt(ux * ux + uy * uy + uz * uz) || 1);
      ux *= ul; uy *= ul; uz *= ul;
      const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
      const r = i & 1 ? radius : radius * 0.86;
      for (let s = 0; s < SIDES; s++, o += 3) {
        const c = RING[s * 2], n = RING[s * 2 + 1];
        const nx = ux * c + vx * n, ny = uy * c + vy * n, nz = uz * c + vz * n;
        nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
        pos[o] = l[i * 3] + nx * r; pos[o + 1] = l[i * 3 + 1] + ny * r; pos[o + 2] = l[i * 3 + 2] + nz * r;
      }
    }
  }
}

const RING = Array.from({ length: SIDES * 2 }, (_, i) => {
  const t = ((i >> 1) / SIDES) * 2 * PI;
  return i & 1 ? sin(t) : cos(t);
});
