/** Polyline with constant width in pixels and a fading tail (one draw call). */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, Vector2 } from 'three';

export class Ribbon {
  constructor({ capacity, width, dash = 0, fade = true }) {
    this.capacity = capacity;
    this.points = new Float32Array(capacity * 3);
    this.count = 0;
    this.travel = new Float32Array(capacity);
    const attribute = (n) => new BufferAttribute(new Float32Array(capacity * 2 * n), n).setUsage(DynamicDrawUsage);
    this.pos = attribute(3);
    this.dir = attribute(3);
    this.info = attribute(3); // side, age, travelled distance
    const index = [];
    for (let i = 0; i + 1 < capacity; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.pos);
    geometry.setAttribute('aDir', this.dir);
    geometry.setAttribute('aInfo', this.info);
    geometry.setIndex(index);
    this.uniforms = {
      uTail: { value: new Color() }, uHead: { value: new Color() }, uOpacity: { value: 1 },
      uView: { value: new Vector2(1, 1) }, uWidth: { value: width },
    };
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, side: DoubleSide,
      vertexShader: `
        attribute vec3 aDir;
        attribute vec3 aInfo;
        uniform vec2 uView;
        uniform float uWidth;
        varying vec3 vInfo;
        void main() {
          vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          vec4 b = projectionMatrix * modelViewMatrix * vec4(position + aDir * 0.01, 1.0);
          vec2 d = (b.xy / b.w - a.xy / a.w) * uView;
          float l = length(d);
          vec2 n = l > 1e-6 ? vec2(-d.y, d.x) / l : vec2(0.0);
          a.xy += n * aInfo.x * (uWidth + 1.0) / uView * a.w;
          gl_Position = a;
          vInfo = aInfo;
        }`,
      fragmentShader: `
        uniform vec3 uTail;
        uniform vec3 uHead;
        uniform float uOpacity;
        uniform float uWidth;
        varying vec3 vInfo;
        void main() {
          float edge = clamp((1.0 - abs(vInfo.x)) * (uWidth + 1.0) * 0.5, 0.0, 1.0);
          float alpha = edge * uOpacity${fade ? ' * vInfo.y * vInfo.y' : ''};
          ${dash ? `alpha *= smoothstep(0.35, 0.45, abs(fract(vInfo.z / ${dash.toFixed(3)}) - 0.5) * 2.0);` : ''}
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(mix(uTail, uHead, vInfo.y), alpha);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.upload();
  }

  clear() {
    this.count = 0;
    this.upload();
  }

  /** Appends a point; when full, the oldest one leaves. */
  push(x, y, z) {
    const p = this.points;
    if (this.count === this.capacity) {
      p.copyWithin(0, 3);
      this.travel.copyWithin(0, 1);
      this.count--;
    }
    const o = this.count * 3;
    p[o] = x; p[o + 1] = y; p[o + 2] = z;
    this.travel[this.count] = this.count
      ? this.travel[this.count - 1] + Math.hypot(x - p[o - 3], y - p[o - 2], z - p[o - 1]) : 0;
    this.count++;
  }

  /** Distance from the last point to (x, y, z). */
  gap(x, y, z) {
    const o = this.count * 3 - 3;
    return o < 0 ? Infinity : Math.hypot(x - this.points[o], y - this.points[o + 1], z - this.points[o + 2]);
  }

  upload() {
    const { points: p, count: n } = this;
    const pos = this.pos.array, dir = this.dir.array, info = this.info.array;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3;
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const l = 1 / (Math.hypot(dx, dy, dz) || 1);
      for (let s = 0; s < 2; s++) {
        const o = (i * 2 + s) * 3;
        pos[o] = p[i * 3]; pos[o + 1] = p[i * 3 + 1]; pos[o + 2] = p[i * 3 + 2];
        dir[o] = dx * l; dir[o + 1] = dy * l; dir[o + 2] = dz * l;
        info[o] = s * 2 - 1; info[o + 1] = n > 1 ? i / (n - 1) : 1; info[o + 2] = this.travel[i];
      }
    }
    for (const a of [this.pos, this.dir, this.info]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 6);
      a.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.mesh.visible = n > 1;
  }
}
