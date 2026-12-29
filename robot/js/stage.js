/**
 * Stage: renderer, light, camera, input and motion for one robot in one canvas.
 *
 * Kept cheap by design: a frame is only drawn when something changed, nothing
 * runs while the canvas is off screen or the tab is hidden, and the resolution
 * drops by itself when the GPU cannot keep up.
 */
import {
  BoxGeometry, CanvasTexture, Color, DirectionalLight, Mesh, MeshBasicMaterial, NeutralToneMapping,
  PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Raycaster, Scene, ShadowMaterial,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { DOF, JOINTS, clampJoint, createFrames, deg, forward, planPTP, tcpPosition, trackJoints } from './kinematics.js';
import { createRobot } from './model.js';
import { Ribbon } from './ribbon.js';

/** Pose of the reference photo. */
export const PHOTO_POSE = deg([0, -112, 93, 0, -10, 0]);

/** Demo program: a loop of PTP moves, pausing `wait` seconds at each point. */
const PROGRAM = [
  { q: deg([-38, -78, 92, 0, 52, 0]), wait: 0.25 },
  { q: deg([-38, -62, 98, 0, 54, 90]), wait: 0.45 },
  { q: deg([-20, -98, 96, 40, -30, 40]), wait: 0 },
  { q: deg([42, -84, 74, -30, 48, -60]), wait: 0.2 },
  { q: deg([58, -58, 84, 0, 64, 0]), wait: 0.45 },
  { q: deg([24, -118, 118, 60, 40, 120]), wait: 0 },
  { q: PHOTO_POSE, wait: 1.4 },
];

const THEMES = {
  dark: { pool: '96,125,170', poolAlpha: 0.34, contact: 0.8, shadow: 0.55, env: 0.62, key: 2.1, head: '#22d3ee', tail: '#3b82f6', plan: '#94a3b8' },
  light: { pool: '148,163,184', poolAlpha: 0.2, contact: 0.55, shadow: 0.3, env: 0.8, key: 2.0, head: '#0891b2', tail: '#2563eb', plan: '#475569' },
};

/** Photo studio made of a few glowing panels, prefiltered once for reflections. */
function studio(renderer) {
  const scene = new Scene();
  scene.background = new Color(0.16, 0.17, 0.2);
  const panel = (w, h, d, x, y, z, light) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color: new Color(light, light, light * 1.03) }));
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  panel(8, 0.1, 4, 0, 7, 0, 7);      // overhead softbox
  panel(0.1, 6, 3.5, -7, 3.5, 3, 5);  // left strip
  panel(0.1, 5, 1.6, 7, 3, -2, 6);    // right rim
  panel(7, 4, 0.1, -1, 3, 8, 3.2);   // front fill
  panel(20, 0.1, 20, 0, -2.5, 0, 0.2);
  const pmrem = new PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.03).texture;
  pmrem.dispose();
  return texture;
}

/** Pool of light plus contact shadow under the base. */
function floorTexture(theme) {
  const size = 512, canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d');
  const radial = (r, stops) => {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, r * size);
    stops.forEach(([at, colour]) => g.addColorStop(at, colour));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  };
  const p = (k) => `rgba(${theme.pool},${theme.poolAlpha * k})`;
  radial(0.5, [[0, p(1)], [0.35, p(0.62)], [0.7, p(0.16)], [1, p(0)]]);
  radial(0.092, [[0, `rgba(0,0,0,${theme.contact})`], [0.6, `rgba(0,0,0,${theme.contact * 0.85})`], [1, 'rgba(0,0,0,0)']]);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Camera of the standalone page. `window`: metres that must stay visible. */
const DEFAULT_VIEW = { yaw: 0.36, pitch: 0.1, focus: [0.42, 1.12, 0], window: [3.4, 3], floor: true };

/**
 * `embed` is for a canvas inside a scrolling page: the wheel and vertical
 * swipes keep scrolling it, and the flange leaves no trail.
 */
export async function createStage(canvas, {
  model, theme = 'dark', autoplay = true, embed = false, override = 1, view = {},
  onUpdate = () => {}, onMode = () => {}, onFrame = () => {},
}) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.environment = studio(renderer);
  const robot = await createRobot(model);
  scene.add(robot.group);

  const key = new DirectionalLight('#fff4e6', 2.4);
  key.position.set(-3.2, 5.4, 3.9);
  key.target.position.set(0.5, 0.9, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 2.5;
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.0006;
  Object.assign(key.shadow.camera, { left: -2.7, right: 2.7, top: 2.7, bottom: -2.7, near: 1, far: 12 });
  const rim = new DirectionalLight('#bcd7ff', 0.9);
  rim.position.set(3, 3, -5);
  scene.add(key, key.target, rim);

  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const pool = new Mesh(plane, new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
  pool.scale.setScalar(6.4);
  pool.renderOrder = -2;
  const shade = new Mesh(plane, new ShadowMaterial({ depthWrite: false }));
  shade.scale.setScalar(12);
  shade.position.y = 0.001;
  shade.receiveShadow = true;
  shade.renderOrder = -1;
  scene.add(pool, shade);

  const trail = new Ribbon({ capacity: 520, width: 3 });
  const plan = new Ribbon({ capacity: 96, width: 1.4, dash: 0.05, fade: false });
  plan.uniforms.uOpacity.value = 0.75;
  robot.group.add(trail.mesh, plan.mesh);

  /* ------------------------------------------------------------- state */
  const q = Float64Array.from(PHOTO_POSE), velocity = new Float64Array(DOF), target = Float64Array.from(q);
  const tcp = [0, 0, 0], scratch = createFrames(), sample = new Float64Array(DOF), point = [0, 0, 0];
  let mode = 'manual', move = null, clock = 0, step = 0, dirty = true;

  /* ------------------------------------------------------------ camera */
  const camera = new PerspectiveCamera(26, 1, 0.5, 30);
  let home = { ...DEFAULT_VIEW, ...view };
  const orbit = { yaw: home.yaw, pitch: home.pitch, zoom: 1, vYaw: 0, vPitch: 0 };
  const focus = new Vector3(...home.focus);
  let fit = 6;
  function placeCamera() {
    const d = fit / orbit.zoom, c = Math.cos(orbit.pitch);
    camera.position.set(
      focus.x + d * Math.sin(orbit.yaw) * c, focus.y + d * Math.sin(orbit.pitch), focus.z + d * Math.cos(orbit.yaw) * c,
    );
    camera.lookAt(focus);
  }

  /* -------------------------------------------------------- resolution */
  let quality = 1, width = 1, height = 1;
  function resize() {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * quality);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const half = Math.tan((camera.fov * Math.PI) / 360);
    fit = Math.max(home.window[1] / 2 / half, home.window[0] / 2 / (half * camera.aspect));
    camera.updateProjectionMatrix();
    for (const r of [trail, plan]) r.uniforms.uView.value.set(width, height);
    placeCamera();
    dirty = true;
    wake();
  }

  /* ------------------------------------------------------------ motion */
  function startMove(goal) {
    move = planPTP(q, goal);
    clock = 0;
    plan.clear();
    for (let i = 0; i < 96; i++) { // preview: forward kinematics along the move
      tcpPosition(forward(move.sample((i / 95) * move.duration, sample), scratch), point);
      plan.push(...point);
    }
    plan.upload();
  }
  function setMode(next) {
    if (next === mode) return;
    mode = next;
    velocity.fill(0);
    target.set(q);
    move = null;
    plan.clear();
    onMode(mode);
  }
  /** Advances the joints; returns true while there is anything to animate. */
  function advance(dt) {
    if (mode === 'manual') return trackJoints(q, velocity, target, dt, override);
    if (!move) startMove(PROGRAM[step].q);
    clock += dt;
    move.sample(clock, q);
    if (mode === 'goto' && clock >= move.duration) setMode('manual');
    else if (mode === 'auto' && clock >= move.duration + PROGRAM[step].wait) {
      step = (step + 1) % PROGRAM.length;
      startMove(PROGRAM[step].q);
    }
    return true;
  }
  function applyPose() {
    robot.pose(q);
    tcpPosition(robot.frames, tcp);
    if (!embed && trail.gap(...tcp) > 0.01) {
      trail.push(...tcp);
      trail.upload();
    }
    renderer.shadowMap.needsUpdate = true;
    onUpdate({ q, target: mode === 'manual' ? target : q, tcp, frames: robot.frames });
  }

  /* -------------------------------------------------------------- loop */
  let frame = 0, last = 0, onScreen = true, slow = 0, timed = 0;
  const stats = { frames: 0, cpu: 0 };
  function tick(now) {
    frame = 0;
    const elapsed = now - last;
    const dt = Math.min(0.05, elapsed / 1000 || 0.016);
    last = now;
    const begin = performance.now();
    const moving = advance(dt);
    if (moving || dirty) applyPose();
    if (grab) refreshGrab();
    const coasting = Math.abs(orbit.vYaw) + Math.abs(orbit.vPitch) > 1e-4;
    if (coasting && !pointers.size) {
      turn(orbit.vYaw, orbit.vPitch);
      const damp = Math.exp(-6 * dt);
      orbit.vYaw *= damp;
      orbit.vPitch *= damp;
    }
    if (hoverAt) updateHover();
    renderer.render(scene, camera);
    onFrame();
    stats.frames++;
    stats.cpu = performance.now() - begin;
    dirty = false;
    if (moving || coasting) {
      adapt(elapsed);
      wake();
    } else last = 0;
  }
  function wake() {
    if (!frame && onScreen && !document.hidden) frame = requestAnimationFrame(tick);
  }
  /** Lowers the resolution when 40 consecutive frames average below ~40 fps. */
  function adapt(elapsed) {
    if (elapsed > 250) return;
    slow += elapsed;
    if (++timed < 40) return;
    if (slow / timed > 25 && quality > 0.5) {
      quality = Math.max(0.5, quality * 0.8);
      resize();
    }
    slow = timed = 0;
  }

  /* ------------------------------------------------------------- input */
  const pointers = new Map(), ray = new Raycaster(), ndc = new Vector2();
  let grab = null, hoverAt = null, hovered = -1, pinch = 0;
  const pick = (x, y) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2);
    scene.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(robot.links, false)[0];
  };
  function highlight(joint) {
    if (joint === hovered) return;
    hovered = joint;
    robot.setHighlight(joint);
    canvas.style.cursor = joint < 0 ? 'grab' : 'pointer';
    canvas.dispatchEvent(new CustomEvent('jointhover', { detail: joint }));
    wake();
  }
  function updateHover() {
    const hit = pick(...hoverAt);
    hoverAt = null;
    highlight(hit ? hit.object.userData.joint : -1);
  }
  function turn(dx, dy) {
    orbit.yaw += dx;
    orbit.pitch = Math.min(1.35, Math.max(0.02, orbit.pitch + dy));
    placeCamera();
  }

  // Dragging a link: the grabbed point can only move along the circle around
  // its joint axis, so project that motion on screen and follow the pointer.
  const world = new Vector3(), axis = new Vector3(), arm = new Vector3(), ahead = new Vector3();
  const toPixels = (v) => { v.project(camera); v.x *= width / 2; v.y *= -height / 2; return v; };
  function refreshGrab() {
    const { joint, local } = grab, mesh = robot.links[joint];
    scene.updateMatrixWorld();
    world.copy(local).applyMatrix4(mesh.matrixWorld);
    const f = robot.frames[joint + 1], a = JOINTS[joint].axis;
    axis.set(
      f[0] * a[0] + f[4] * a[1] + f[8] * a[2], f[1] * a[0] + f[5] * a[1] + f[9] * a[2], f[2] * a[0] + f[6] * a[1] + f[10] * a[2],
    ).transformDirection(robot.group.matrixWorld);
    arm.set(f[12], f[13], f[14]).applyMatrix4(robot.group.matrixWorld).sub(world).negate();
    ahead.crossVectors(axis, arm).multiplyScalar(0.01).add(world);
    toPixels(ahead);
    toPixels(world);
    grab.jx = (ahead.x - world.x) * 100;
    grab.jy = (ahead.y - world.y) * 100;
  }
  function dragJoint(dx, dy) {
    const { joint, jx, jy } = grab;
    const gain = (dx * jx + dy * jy) / (jx * jx + jy * jy + 900);
    target[joint] = clampJoint(joint, target[joint] + Math.max(-0.35, Math.min(0.35, gain)));
  }

  canvas.style.touchAction = embed ? 'pan-y' : 'none';
  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    orbit.vYaw = orbit.vPitch = 0;
    if (pointers.size > 1) { grab = null; pinch = 0; return; }
    const hit = pick(e.clientX, e.clientY);
    if (hit) {
      const { joint } = hit.object.userData;
      setMode('manual');
      grab = { joint, local: hit.object.worldToLocal(hit.point.clone()), jx: 0, jy: 0 };
      refreshGrab();
      highlight(joint);
    }
    canvas.style.cursor = 'grabbing';
    wake();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') { hoverAt = [e.clientX, e.clientY]; wake(); }
      return;
    }
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    p[0] = e.clientX; p[1] = e.clientY;
    if (pointers.size > 1) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch && !embed) zoom(d / pinch);
      pinch = d;
    } else if (grab) dragJoint(dx, dy);
    else {
      orbit.vYaw = -dx * 0.006;
      orbit.vPitch = dy * 0.005;
      turn(orbit.vYaw, orbit.vPitch);
    }
    wake();
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    grab = null;
    pinch = 0;
    if (e.pointerType !== 'mouse') highlight(-1);
    canvas.style.cursor = hovered < 0 ? 'grab' : 'pointer';
    wake();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { hoverAt = null; if (!grab) highlight(-1); });
  function zoom(k) {
    orbit.zoom = Math.min(2.6, Math.max(0.6, orbit.zoom * k));
    placeCamera();
    wake();
  }
  if (!embed) canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.001)); }, { passive: false });

  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; last = 0; wake(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { last = 0; wake(); });

  /* --------------------------------------------------------------- api */
  const stage = {
    canvas, scene, camera, orbit, renderer, stats,
    get mode() { return mode; },
    get quality() { return quality; },
    get tcp() { return [...tcp]; },
    get joints() { return Array.from(q); },
    /** Live target for one joint (radians); the axis follows at its real speed. */
    setJoint(i, value) {
      setMode('manual');
      target[i] = clampJoint(i, value);
      wake();
    },
    /** Live target for all joints; ignored while the visitor holds a link. */
    aim(goal) {
      if (grab) return;
      setMode('manual');
      goal.forEach((v, i) => { target[i] = clampJoint(i, v); });
      wake();
    },
    get grabbing() { return !!grab; },
    /** Synchronised PTP move to a pose. */
    moveTo(goal) {
      setMode('manual');
      setMode('goto');
      startMove(goal);
      wake();
    },
    /** Jumps to a pose without animating. */
    jumpTo(goal) {
      setMode('manual');
      goal.forEach((v, i) => { q[i] = target[i] = clampJoint(i, v); });
      velocity.fill(0);
      dirty = true;
      wake();
    },
    play() { setMode('auto'); wake(); },
    pause() { setMode('manual'); wake(); },
    clearTrail() { trail.clear(); dirty = true; wake(); },
    showTrail(on) { trail.uniforms.uOpacity.value = on ? 1 : 0; plan.uniforms.uOpacity.value = on ? 0.75 : 0; wake(); },
    highlight,
    resetView() { Object.assign(orbit, { yaw: home.yaw, pitch: home.pitch, zoom: 1, vYaw: 0, vPitch: 0 }); placeCamera(); wake(); },
    /** Reframes the robot, e.g. when the canvas moves to another place. */
    setView(next) {
      home = { ...DEFAULT_VIEW, ...next };
      focus.set(...home.focus);
      pool.visible = shade.visible = home.floor;
      stage.resetView();
      resize();
    },
    setTheme(name) {
      const t = THEMES[name] ?? THEMES.dark;
      pool.material.map?.dispose();
      pool.material.map = floorTexture(t);
      pool.material.needsUpdate = true;
      shade.material.opacity = t.shadow;
      scene.environmentIntensity = t.env;
      key.intensity = t.key;
      trail.uniforms.uHead.value.set(t.head);
      trail.uniforms.uTail.value.set(t.tail);
      plan.uniforms.uHead.value.set(t.plan);
      plan.uniforms.uTail.value.set(t.plan);
      wake();
    },
    /** Joint index of the link under a client position, or -1. */
    pick(x, y) { return pick(x, y)?.object.userData.joint ?? -1; },
    /** Position of the flange in CSS pixels: the hook for page elements. */
    tcpOnScreen() {
      world.set(...tcp).applyMatrix4(robot.group.matrixWorld);
      toPixels(world);
      return [world.x + width / 2, world.y + height / 2];
    },
    /** Centre and pixels per metre of something mounted `offset` metres ahead of the flange. */
    mountOnScreen(offset) {
      const f = robot.frames[DOF];
      world.set(...tcp.map((v, i) => v + f[i] * offset)).applyMatrix4(robot.group.matrixWorld);
      const depth = -ahead.copy(world).applyMatrix4(camera.matrixWorldInverse).z;
      toPixels(world);
      return { x: world.x + width / 2, y: world.y + height / 2, scale: (camera.projectionMatrix.elements[5] * height) / 2 / depth };
    },
  };
  pool.visible = shade.visible = home.floor;
  stage.setTheme(theme);
  resize();
  if (autoplay) stage.play();
  return stage;
}
