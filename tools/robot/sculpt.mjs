/**
 * Small modelling kit used by bake.mjs.
 *
 * Castings are signed distance fields (smooth unions give the fillets of real
 * cast iron), polygonised with surface nets and simplified. Machined parts and
 * bolts are explicit low-poly lathes. Ambient occlusion is ray traced.
 */
import { BufferAttribute, BufferGeometry, Ray, Vector3, DoubleSide } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const { abs, min, max, hypot, sqrt, cos, sin, PI } = Math;

/* ------------------------------------------------- distance field toolkit */

export const smin = (a, b, k) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
};
export const smax = (a, b, k) => -smin(-a, -b, k);
export const smooth = (a, b, x) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a, b, t) => a + (b - a) * t;

/** Prism of a 2D distance `d` between w0 and w1 with edges rounded by r. */
export const extrude = (d, w, w0, w1, r) => {
  const a = d + r;
  const b = abs(w - (w0 + w1) / 2) - (w1 - w0) / 2 + r;
  return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - r;
};
export const box = (x, y, z, hx, hy, hz, r) => {
  const a = abs(x) - hx + r, b = abs(y) - hy + r, c = abs(z) - hz + r;
  return min(max(a, b, c), 0) + hypot(max(a, 0), max(b, 0), max(c, 0)) - r;
};
/** Segment a-b with radius going from ra to rb. */
export const cone = (x, y, z, a, b, ra, rb) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = min(1, max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return hypot(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t);
};
/** 2D version of `cone`. */
export const slot = (x, z, ax, az, bx, bz, ra, rb = ra) =>
  cone(x, 0, z, [ax, 0, az], [bx, 0, bz], ra, rb);

/* ------------------------------------------------------------ mesh buffer */

export class Mesh {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.mat = [];
    this.idx = [];
  }
  get count() { return this.mat.length; }
  vertex(p, n, mat) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.mat.push(mat);
    return this.count - 1;
  }
  append(other, map = (v) => v, mapDir = map) {
    const base = this.count;
    for (let i = 0; i < other.count; i++) {
      this.vertex(map(other.pos.slice(i * 3, i * 3 + 3)), mapDir(other.nor.slice(i * 3, i * 3 + 3)), other.mat[i]);
    }
    for (const i of other.idx) this.idx.push(base + i);
    return this;
  }
}

/* ------------------------------------------------------------ surface nets */

/** Polygonises `sdf` inside [lo, hi] with cell size h, then simplifies it. */
export function sculpt(sdf, lo, hi, mat, h = 0.007, error = 0.0009) {
  const n = lo.map((l, i) => Math.ceil((hi[i] - l) / h) + 1);
  const [nx, ny, nz] = n;
  const val = new Float32Array(nx * ny * nz);
  const at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    val[at(i, j, k)] = sdf(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  }
  const grad = (p, e) => {
    const g = [0, 1, 2].map((a) => {
      const u = [...p], v = [...p];
      u[a] += e; v[a] -= e;
      return (sdf(...u) - sdf(...v)) / (2 * e);
    });
    return g;
  };

  const pos = [], nor = [], idx = [];
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, hits = 0;
    for (let a = 0; a < 3; a++) for (let e = 0; e < 4; e++) {
      const o = [0, 0, 0];
      o[(a + 1) % 3] = e & 1;
      o[(a + 2) % 3] = e >> 1;
      const v0 = val[at(i + o[0], j + o[1], k + o[2])];
      const q = [...o];
      q[a] = 1;
      const v1 = val[at(i + q[0], j + q[1], k + q[2])];
      if (v0 < 0 === v1 < 0) continue;
      o[a] = v0 / (v0 - v1);
      sx += o[0]; sy += o[1]; sz += o[2]; hits++;
    }
    if (!hits) continue;
    const p = [lo[0] + (i + sx / hits) * h, lo[1] + (j + sy / hits) * h, lo[2] + (k + sz / hits) * h];
    for (let s = 0; s < 3; s++) { // pull the vertex onto the exact surface
      const d = sdf(...p), g = grad(p, h * 0.1), l = max(0.25, g[0] ** 2 + g[1] ** 2 + g[2] ** 2);
      for (let a = 0; a < 3; a++) p[a] -= max(-h, min(h, (d * g[a]) / l));
    }
    const g = grad(p, h * 0.25), l = hypot(...g) || 1;
    cell[at(i, j, k)] = pos.length / 3;
    pos.push(...p);
    nor.push(g[0] / l, g[1] / l, g[2] / l);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const inside = val[at(i, j, k)] < 0;
    const step = [1, nx, nx * ny], c = at(i, j, k);
    for (let a = 0; a < 3; a++) {
      if (inside === val[c + step[a]] < 0) continue;
      const u = step[(a + 1) % 3], v = step[(a + 2) % 3];
      const q = [cell[c - u - v], cell[c - v], cell[c], cell[c - u]];
      if (inside) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
  }

  const [small] = MeshoptSimplifier.simplifyWithAttributes(
    new Uint32Array(idx), new Float32Array(pos), 3, new Float32Array(nor), 3, [0.02, 0.02, 0.02],
    null, 0, error, ['ErrorAbsolute'],
  );
  const mesh = new Mesh();
  mesh.pos = pos; mesh.nor = nor;
  mesh.mat = new Array(pos.length / 3).fill(mat);
  mesh.idx = Array.from(small);
  return compact(mesh);
}

function compact(mesh) {
  const out = new Mesh(), map = new Map();
  for (const i of mesh.idx) {
    if (!map.has(i)) {
      map.set(i, out.vertex(mesh.pos.slice(i * 3, i * 3 + 3), mesh.nor.slice(i * 3, i * 3 + 3), mesh.mat[i]));
    }
    out.idx.push(map.get(i));
  }
  return out;
}

/* ---------------------------------------------------------- explicit parts */

/** Orthonormal frame [u, v, dir]. */
function frameOf(dir) {
  const l = hypot(...dir), d = dir.map((c) => c / l);
  const ref = abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let u = cross(ref, d);
  const lu = hypot(...u);
  u = u.map((c) => c / lu);
  return [u, cross(d, u), d];
}

/**
 * Revolves [[along, radius], ...] around `dir` from `c`. Corners sharper than
 * ~35 degrees stay crisp, the rest is shaded smooth.
 */
export function lathe(c, dir, profile, mat, seg = 40) {
  const mesh = new Mesh();
  const [u, v, d] = frameOf(dir);
  const pts = profile.filter((p, i) => !i || hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1]) > 1e-6);
  const face = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const da = pts[i + 1][0] - pts[i][0], dr = pts[i + 1][1] - pts[i][1], l = hypot(da, dr);
    face.push([-dr / l, da / l]);
  }
  const blend = (a, b) => {
    if (!a || !b || a[0] * b[0] + a[1] * b[1] < 0.82) return null;
    const s = [a[0] + b[0], a[1] + b[1]], l = hypot(...s);
    return [s[0] / l, s[1] / l];
  };
  const ring = ([a, r], [na, nr]) => {
    const first = mesh.count;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * 2 * PI, cu = cos(t), cv = sin(t);
      mesh.vertex(
        [0, 1, 2].map((k) => c[k] + d[k] * a + (u[k] * cu + v[k] * cv) * r),
        [0, 1, 2].map((k) => d[k] * na + (u[k] * cu + v[k] * cv) * nr), mat,
      );
    }
    return first;
  };
  for (let i = 0; i < face.length; i++) {
    const A = ring(pts[i], blend(face[i - 1], face[i]) ?? face[i]);
    const B = ring(pts[i + 1], blend(face[i], face[i + 1]) ?? face[i]);
    for (let s = 0; s < seg; s++) {
      if (pts[i][1] > 1e-6) mesh.idx.push(A + s, A + s + 1, B + s);
      if (pts[i + 1][1] > 1e-6) mesh.idx.push(A + s + 1, B + s + 1, B + s);
    }
  }
  return mesh;
}

/** Closed cylinder with chamfered rims. */
export const drum = (c, dir, a0, a1, r, mat, seg = 40, ch = 0.004) =>
  lathe(c, dir, [[a0, 0], [a0, r - ch], [a0 + ch, r], [a1 - ch, r], [a1, r - ch], [a1, 0]], mat, seg);

/** Bolt head without the hidden bottom face. */
export const bolt = (c, dir, r, h, mat) =>
  lathe(c, dir, [[0, r], [h * 0.75, r], [h, r * 0.72], [h, 0]], mat, 6);

export function boltCircle(c, dir, radius, n, r, h, mat, from = 0, to = 2 * PI) {
  const mesh = new Mesh(), [u, v] = frameOf(dir);
  const steps = to - from > 6.28 ? n : n - 1;
  for (let i = 0; i < n; i++) {
    const t = from + ((to - from) * i) / steps;
    mesh.append(bolt([0, 1, 2].map((k) => c[k] + (u[k] * cos(t) + v[k] * sin(t)) * radius), dir, r, h, mat));
  }
  return mesh;
}

/** Flat-shaded box rotated by `turn` around z at the origin. */
export function block(c, hs, mat, turn = 0) {
  const mesh = new Mesh(), cs = cos(turn), sn = sin(turn);
  const rot = ([x, y, z]) => [x * cs - y * sn, x * sn + y * cs, z];
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const n = [0, 0, 0];
    n[a] = s;
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, r]) => {
      const o = [...c];
      o[a] += s * hs[a];
      o[(a + 1) % 3] += p * hs[(a + 1) % 3];
      o[(a + 2) % 3] += r * hs[(a + 2) % 3];
      return mesh.vertex(rot(o), rot(n), mat);
    });
    if (s > 0) mesh.idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    else mesh.idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
  }
  return mesh;
}

/* ------------------------------------------------------- ambient occlusion */

const bvhOf = (mesh) => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(mesh.pos), 3));
  g.setIndex(new BufferAttribute(new Uint32Array(mesh.idx), 1));
  return new MeshBVH(g);
};

/** Per-vertex openness in [0, 1]. `floor` adds a ground plane at z = 0. */
export function occlusion(mesh, { rays = 96, reach = 0.3, floor = false } = {}) {
  const bvh = bvhOf(mesh), ray = new Ray(), ao = new Float32Array(mesh.count);
  const n = new Vector3(), t = new Vector3(), b = new Vector3();
  for (let i = 0; i < mesh.count; i++) {
    n.fromArray(mesh.nor, i * 3).normalize();
    t.set(abs(n.x) < 0.8 ? 1 : 0, abs(n.x) < 0.8 ? 0 : 1, 0).cross(n).normalize();
    b.crossVectors(n, t);
    let open = 0;
    for (let r = 0; r < rays; r++) {
      const u = (r + 0.5) / rays, phi = r * 2.399963, s = sqrt(u);
      ray.direction.set(0, 0, 0)
        .addScaledVector(t, s * cos(phi)).addScaledVector(b, s * sin(phi)).addScaledVector(n, sqrt(1 - u));
      ray.origin.fromArray(mesh.pos, i * 3).addScaledVector(n, 0.0025);
      const hit = bvh.raycastFirst(ray, DoubleSide);
      let d = hit ? hit.distance : Infinity;
      if (floor && ray.direction.z < 0) d = min(d, ray.origin.z / -ray.direction.z);
      open += min(1, d / reach) ** 0.7;
    }
    ao[i] = open / rays;
  }
  return ao;
}

/** Projects a w×h quad grid along +y or -y onto the mesh (for decals). */
export function project(mesh, { x, z, w, h, side, nx = 16, nz = 5, lift = 0.0012 }) {
  const bvh = bvhOf(mesh), out = { pos: [], nor: [], uv: [], idx: [] };
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / nz, px = x + (u - 0.5) * w, pz = z + (v - 0.5) * h;
    const hit = bvh.raycastFirst(new Ray(new Vector3(px, side, pz), new Vector3(0, -side, 0)), DoubleSide);
    if (!hit) throw new Error('decal misses the surface');
    const n = hit.face.normal;
    if (n.y * side < 0) n.negate();
    out.pos.push(px + n.x * lift, hit.point.y + n.y * lift, pz + n.z * lift);
    out.nor.push(n.x, n.y, n.z);
    out.uv.push(side < 0 ? u : 1 - u, v);
    if (i < nx && j < nz) {
      const a = j * (nx + 1) + i, q = [a, a + 1, a + nx + 2, a + nx + 1];
      out.idx.push(...(side < 0 ? [q[0], q[1], q[2], q[0], q[2], q[3]] : [q[0], q[2], q[1], q[0], q[3], q[2]]));
    }
  }
  return out;
}

/** Reorders triangles and vertices for the GPU caches. */
export function optimise(mesh, ao) {
  const idx = new Uint32Array(mesh.idx);
  const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, true);
  const out = { pos: new Float32Array(unique * 3), nor: new Float32Array(unique * 3), mat: new Uint8Array(unique), ao: new Float32Array(unique), idx };
  for (let i = 0; i < mesh.count; i++) {
    const j = remap[i];
    if (j === 0xffffffff) continue;
    for (let k = 0; k < 3; k++) {
      out.pos[j * 3 + k] = mesh.pos[i * 3 + k];
      out.nor[j * 3 + k] = mesh.nor[i * 3 + k];
    }
    out.mat[j] = mesh.mat[i];
    out.ao[j] = ao[i];
  }
  return out;
}

export const ready = Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
