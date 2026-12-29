/**
 * Loads the baked robot and poses it. The whole machine shares one shader
 * program and costs one draw call per moving part.
 */
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, Group, InterleavedBuffer,
  InterleavedBufferAttribute, Matrix4, Mesh, MeshStandardMaterial, SRGBColorSpace, Vector2,
} from 'three';
import { DOF, createFrames, forward } from './kinematics.js';
import { Hoses } from './hoses.js';

/** Lettering on the forearm. */
const LABEL = 'JAKSON';

/** Palette slots written by tools/robot/bake.mjs: [colour, roughness, metalness]. */
const PALETTE = [
  ['#ea6a28', 0.34, 0.0],  // painted casting
  ['#222326', 0.42, 0.2],  // black casting
  ['#3a3c40', 0.38, 0.85], // dark steel
  ['#1b1c1f', 0.45, 0.0],  // black plastic
  ['#e8e8e4', 0.5, 0.0],   // white plastic
  ['#b9bcc2', 0.28, 1.0],  // bright steel
  ['#08090a', 0.8, 0.0],   // joint gaps
];
const PLASTIC = 3;

async function loadParts(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  let data = await response.arrayBuffer();
  const [a, b] = new Uint8Array(data, 0, 2);
  if (a === 0x1f && b === 0x8b) { // still gzipped: the server sent it as is
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    data = await new Response(stream).arrayBuffer();
  }
  const size = new DataView(data).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
  return { data, header, base: 4 + size };
}

const shared = {
  uColor: { value: PALETTE.map(([c]) => new Color(c)) },
  uSurface: { value: PALETTE.map(([, r, m]) => new Vector2(r, m)) },
};

/** Standard PBR material fed by per-vertex palette slot and baked occlusion. */
function robotMaterial() {
  const material = new MeshStandardMaterial();
  const glow = { value: 0 };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uGlow: glow });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aMat;
        attribute float aAo;
        uniform vec3 uColor[${PALETTE.length}];
        uniform vec2 uSurface[${PALETTE.length}];
        varying vec3 vTint;
        varying vec3 vSurface;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        int slot = int(aMat + 0.5);
        vTint = uColor[slot];
        vSurface = vec3(uSurface[slot], aAo);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGlow;
        varying vec3 vTint;
        varying vec3 vSurface;`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vTint;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
      .replace('#include <aomap_fragment>', `
        // Occlusion with coloured interreflection (Jimenez et al. 2016).
        float ao = vSurface.z;
        vec3 bounce = max(vec3(ao), ((ao * (2.0404 * vTint - 0.3324) - 4.7951 * vTint + 0.6417) * ao
          + 2.7552 * vTint + 0.6903) * ao);
        reflectedLight.indirectDiffuse *= bounce;
        reflectedLight.indirectSpecular *= ao * ao;
        reflectedLight.directDiffuse *= mix(vec3(1.0), bounce, 0.45);
        reflectedLight.directSpecular *= smoothstep(0.1, 0.7, ao);`)
      .replace('#include <emissivemap_fragment>', `
        float rim = 1.0 - abs(dot(normalize(vViewPosition), normal));
        totalEmissiveRadiance += uGlow * (vTint * 0.12 + vec3(0.1, 0.35, 0.6) * rim * rim);`);
  };
  material.customProgramCacheKey = () => 'robot';
  return { material, glow };
}

/** Block letters, drawn by hand so no font has to be downloaded. */
function labelTexture() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 768, height: 144 });
  const ctx = canvas.getContext('2d');
  const glyphs = { // [advance, outline]
    J: [84, 'M48 0H74V74Q74 100 48 100H24Q-2 100 -2 74V64H24V70Q24 78 32 78H40Q48 78 48 70Z'],
    A: [110, 'M34 0H68L104 100H76L70 82H32L26 100H-2ZM51 24L39 62H63Z'],
    K: [106, 'M0 0H26V38L64 0H98L52 47L102 100H67L26 57V100H0Z'],
    S: [103, 'M26 0H92V22H32Q26 22 26 28V33Q26 39 32 39H68Q94 39 94 63V76Q94 100 68 100H2V78H62Q68 78 68 72V67Q68 61 62 61H26Q0 61 0 37V24Q0 0 26 0Z'],
    O: [109, 'M26 0H74Q100 0 100 26V74Q100 100 74 100H26Q0 100 0 74V26Q0 0 26 0ZM34 22Q26 22 26 30V70Q26 78 34 78H66Q74 78 74 70V30Q74 22 66 22Z'],
    N: [100, 'M0 0H28L74 62V0H100V100H72L26 38V100H0Z'],
  };
  ctx.fillStyle = '#121315';
  const letters = [...LABEL].map((letter) => glyphs[letter]);
  const length = letters.reduce((sum, [advance]) => sum + advance, 0);
  ctx.setTransform(1.12, 0, 0, 1.16, (canvas.width - length * 1.12) / 2, 14);
  for (const [advance, outline] of letters) {
    ctx.fill(new Path2D(outline), 'evenodd');
    ctx.translate(advance, 0);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export async function createRobot(url) {
  const { data, header, base } = await loadParts(url);
  const group = new Group();
  group.rotation.x = -Math.PI / 2; // robot z-up to three.js y-up
  const frames = createFrames();
  const parts = {}, links = [];

  const add = (name, geometry, scale = 1) => {
    const { material, glow } = robotMaterial();
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return (parts[name] = { mesh, glow, scale: new Matrix4().makeScale(scale, scale, scale) });
  };

  for (const p of header.parts) {
    const geometry = new BufferGeometry();
    const pos = new InterleavedBuffer(new Int16Array(data, base + p.pos, p.vertices * 4), 4);
    const nor = new InterleavedBuffer(new Int8Array(data, base + p.nor, p.vertices * 4), 4);
    geometry.setAttribute('position', new InterleavedBufferAttribute(pos, 3, 0, true));
    geometry.setAttribute('aMat', new InterleavedBufferAttribute(pos, 1, 3, false));
    geometry.setAttribute('normal', new InterleavedBufferAttribute(nor, 3, 0, true));
    geometry.setAttribute('aAo', new InterleavedBufferAttribute(nor, 1, 3, true));
    geometry.setIndex(new BufferAttribute(new Uint16Array(data, base + p.idx, p.indices), 1));
    add(p.name, geometry, p.scale);
  }
  for (let i = 1; i <= DOF; i++) {
    parts[`link${i}`].mesh.userData.joint = i - 1;
    links.push(parts[`link${i}`].mesh);
  }

  const hoses = new Hoses(PLASTIC);
  add('hoses', hoses.geometry);

  const d = header.decal, decal = new BufferGeometry();
  const floats = (at, n) => new BufferAttribute(new Float32Array(data, base + at, d.vertices * n), n);
  decal.setAttribute('position', floats(d.pos, 3));
  decal.setAttribute('normal', floats(d.nor, 3));
  decal.setAttribute('uv', floats(d.uv, 2));
  decal.setIndex(new BufferAttribute(new Uint16Array(data, base + d.idx, d.indices), 1));
  const label = new Mesh(decal, new MeshStandardMaterial({
    map: labelTexture(), transparent: true, roughness: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  label.receiveShadow = true;
  label.matrixAutoUpdate = false;
  group.add(label);

  const local = new Matrix4(), stretch = new Matrix4();
  const place = (name, frame, offset) => {
    const { mesh, scale } = parts[name];
    mesh.matrix.fromArray(frame);
    if (offset) mesh.matrix.multiply(offset);
    mesh.matrix.multiply(scale);
    mesh.matrixWorldNeedsUpdate = true;
  };

  /** Counterbalance: the cylinder swings to follow its eye on the link arm. */
  const { pivot, rod, front, bellows } = header.counter;
  function placeCounter(a2) {
    const c = Math.cos(a2), s = Math.sin(a2);
    const dx = 0.35 + rod[0] * c + rod[2] * s - pivot[0];
    const dz = rod[2] * c - rod[0] * s - pivot[2];
    const length = Math.hypot(dx, dz), ux = dx / length, uz = dz / length;
    local.set(ux, 0, -uz, pivot[0], 0, 1, 0, pivot[1], uz, 0, ux, pivot[2], 0, 0, 0, 1);
    place('counter', frames[1], local);
    stretch.makeScale((length - front) / bellows, 1, 1).setPosition(front, 0, 0);
    place('bellows', frames[1], local.multiply(stretch));
  }

  return {
    group, links, frames,
    setHighlight(joint) {
      for (const mesh of links) parts[mesh.name].glow.value = mesh.userData.joint === joint ? 1 : 0;
    },
    pose(q) {
      forward(q, frames);
      place('base', frames[0]);
      for (let i = 1; i <= DOF; i++) place(`link${i}`, frames[i]);
      placeCounter(q[1]);
      hoses.update(q[1], q[2]);
      place('hoses', frames[1]);
      label.matrix.fromArray(frames[3]);
      label.matrixWorldNeedsUpdate = true;
    },
  };
}
