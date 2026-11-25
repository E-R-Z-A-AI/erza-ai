// The Home stage in three.js: ERZA's VRM model in her atmosphere, framed head and shoulders, turned by dragging, a full circle if you like.
// After a drag she turns back to face you; under reduced motion nothing moves on its own.

import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { settings } from '../../../shared/settings.ts';
import { erzaPulse, erzaState } from '../../voice/index.ts';
import { createAtmosphere } from './atmosphere.ts';
import { loadAvatar } from './avatar.ts';

const FOV = 24;
// How much of her the frame holds, in metres of height, and where the frame centres below her head.
const FRAME_HEIGHT = 0.72;
const BELOW_HEAD = 0.12;
const TILT = 0.3;

export interface Stage { dispose(): void }

export async function createStage(host: HTMLElement): Promise<Stage> {
  const avatar = await loadAvatar(settings.erzaModelUrl);
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'ERZA in 3D. Drag to turn her round.');
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', cursor: 'grab', touchAction: 'pan-y' });

  const scene = new Scene();
  const key = new DirectionalLight(0xfff1f3, 2.2);
  key.position.set(-1, 2, 2);
  const rim = new DirectionalLight(0xff3050, 2.6);
  rim.position.set(1.2, 1.5, -2);
  scene.add(new AmbientLight(0xffffff, 0.55), key, rim, avatar.root);

  const focus = avatar.head.clone().setY(avatar.head.y - BELOW_HEAD);
  const atmosphere = createAtmosphere(Math.round(settings.erzaEmberCount));
  atmosphere.group.position.copy(focus);
  atmosphere.group.scale.setScalar(FRAME_HEIGHT);
  scene.add(atmosphere.group);

  const camera = new PerspectiveCamera(FOV, 1, 0.05, 30);
  camera.position.set(focus.x, focus.y, focus.z + 1);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(focus);
  Object.assign(controls, {
    enableZoom: false, enablePan: false, enableDamping: true, dampingFactor: 0.08, rotateSpeed: 0.7,
    minPolarAngle: Math.PI / 2 - TILT, maxPolarAngle: Math.PI / 2 + TILT * 0.6,
  });
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let dragging = false, released = -Infinity;
  controls.addEventListener('start', () => { dragging = true; canvas.style.cursor = 'grabbing'; kick(); });
  controls.addEventListener('end', () => { dragging = false; released = performance.now(); canvas.style.cursor = 'grab'; });
  controls.addEventListener('change', () => { if (reduce.matches) render(performance.now()); });

  const fit = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const half = Math.tan((FOV * Math.PI) / 360);
    const distance = Math.max(FRAME_HEIGHT / 2 / half, FRAME_HEIGHT * 0.8 / 2 / (half * camera.aspect));
    camera.position.sub(focus).setLength(distance).add(focus);
    camera.updateProjectionMatrix();
    controls.update();
    render(performance.now());
  };

  const levels = { glow: 0, think: 0, listen: 0, blinkAt: performance.now() + 2500, blinkFrom: -1e9 };
  let prev = performance.now();
  const render = (now: number) => {
    const calm = reduce.matches;
    const t = calm ? 0 : now / 1000;
    const dt = Math.min(0.1, (now - prev) / 1000);
    prev = now;
    const state = erzaState();
    const ease = calm ? 1 : Math.min(1, dt * 4);
    const target = state === 'speaking' ? 0.5 + 0.5 * erzaPulse.level : state === 'thinking' ? 0.45 : state === 'listening' ? 0.3 : 0;
    levels.glow += (target - levels.glow) * ease;
    levels.think += ((state === 'thinking' ? 1 : 0) - levels.think) * ease;
    levels.listen += ((state === 'listening' ? 1 : 0) - levels.listen) * ease;
    const mouth = state === 'speaking' && !calm ? Math.min(1, 0.15 + erzaPulse.level * 1.2) * (0.6 + 0.4 * Math.sin(t * 18)) : 0;
    erzaPulse.level *= calm ? 1 : Math.exp(-dt * 6);
    if (!calm && now >= levels.blinkAt) { levels.blinkFrom = now; levels.blinkAt = now + settings.erzaBlinkSeconds * 1000 * (0.6 + 0.8 * Math.random()); }
    const lid = (now - levels.blinkFrom) / settings.erzaBlinkMs;
    const blink = lid >= 0 && lid < 1 ? 1 - Math.abs(2 * lid - 1) : 0;
    if (!calm && !dragging && now - released > settings.erzaReturnSeconds * 1000) {
      // Turned away, she comes back the short way round, then sways a little.
      const az = controls.getAzimuthalAngle();
      const want = 0.12 * Math.sin(t * 0.25);
      const step = Math.atan2(Math.sin(want - az), Math.cos(want - az)) * Math.min(1, dt * 1.6);
      camera.position.sub(focus).applyAxisAngle(camera.up, step).add(focus);
    }
    controls.update();
    avatar.update(calm ? 0 : dt, t, { blink, mouth, think: levels.think, listen: levels.listen }, camera);
    atmosphere.update(t, levels.glow, renderer.domElement.height / 1000, camera);
    rim.intensity = 2.6 + 2 * levels.glow;
    renderer.render(scene, camera);
  };

  let frame = 0, last = 0, visible = true;
  const loop = (now: number) => {
    frame = 0;
    if (!visible || document.hidden || reduce.matches) return;
    if (now - last >= 1000 / settings.erzaFps) { last = now; render(now); }
    frame = requestAnimationFrame(loop);
  };
  const kick = () => { if (!frame && !reduce.matches) frame = requestAnimationFrame(loop); };

  host.appendChild(canvas);
  const sized = new ResizeObserver(fit);
  sized.observe(host);
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; kick(); });
  seen.observe(host);
  document.addEventListener('visibilitychange', kick);
  const motion = () => { fit(); kick(); };
  reduce.addEventListener('change', motion);
  fit();
  kick();

  return {
    dispose() {
      cancelAnimationFrame(frame);
      sized.disconnect(); seen.disconnect();
      document.removeEventListener('visibilitychange', kick);
      reduce.removeEventListener('change', motion);
      controls.dispose();
      avatar.dispose(); atmosphere.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
