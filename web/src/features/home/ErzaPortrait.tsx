import { useEffect, useRef, useState } from 'react';
import { settings } from '../../shared/settings.ts';
import { cx } from '../../shared/ui.tsx';
import { erzaPulse, erzaState, useErzaState } from '../voice/index.ts';
import { createRenderer, PARTICLE_FLOATS, type Frame, type Particles } from './erzaGl.ts';

const RECORD = 7;
const BANDS = 4;
// Per kind (ink, hair, ember): resting opacity by brightness band.
const BAND_ALPHA = [[0.05, 0.1, 0.16, 0.24], [0.08, 0.16, 0.26, 0.4], [0.1, 0.16, 0.22, 0.3]];
const COLOURS = ['--portrait-line', '--portrait-hair', '--portrait-ember'];

let loading: Promise<Particles> | null = null;
let assembled = false;
function loadParticles(): Promise<Particles> {
  loading ??= fetch(settings.erzaParticlesUrl).then(async (response) => {
    if (!response.ok) throw new Error(`particles ${response.status}`);
    const view = new DataView(await response.arrayBuffer());
    const count = Math.floor(view.byteLength / RECORD);
    const data = new Float32Array(count * PARTICLE_FLOATS);
    for (let i = 0; i < count; i++) {
      const at = i * RECORD, o = i * PARTICLE_FLOATS;
      const kind = Math.min(2, view.getUint8(at + 5));
      const angle = view.getUint8(at + 6) / 255 * Math.PI * (kind === 2 ? 2 : 1);
      data[o] = view.getUint16(at, true) / 65535;
      data[o + 1] = view.getUint16(at + 2, true) / 65535;
      data[o + 2] = Math.cos(angle);
      data[o + 3] = Math.sin(angle);
      data[o + 4] = kind;
      data[o + 5] = BAND_ALPHA[kind][Math.min(BANDS - 1, view.getUint8(at + 4) >> 6)];
      // A fixed pseudo-random phase per particle, so the motion is the same on every visit.
      data[o + 6] = ((i * 2654435761) >>> 0) / 4294967296;
    }
    return { count, data };
  });
  loading.catch(() => { loading = null; });
  return loading;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image);
}

// Any CSS colour as [r, g, b]: a 2D context normalises it to #rrggbb.
function rgb(css: string): number[] {
  const g = document.createElement('canvas').getContext('2d');
  if (!g) return [255, 255, 255];
  g.fillStyle = css;
  const hex = String(g.fillStyle);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

// Occasional gentle gusts: two slow waves that only rarely crest together.
function gust(t: number): number {
  const n = 0.6 * Math.sin((2 * Math.PI * t) / settings.erzaGustSeconds) + 0.4 * Math.sin((2 * Math.PI * t) / (settings.erzaGustSeconds * 0.47) + 1.7);
  const x = Math.min(1, Math.max(0, (n - 0.45) / 0.55));
  return x * x * (3 - 2 * x);
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// ERZA as a drawing derived from the reference portrait: her hair moves in a light breeze and a layer of light lives on it.
// The still image paints first; the WebGL canvas takes over on its first frame. Still under reduced motion,
// paused when hidden or scrolled away, and the still image stays when WebGL2 is unavailable.
// She breathes and blinks at rest and shows listening, thinking or speaking from the shared voice state.
export function ErzaPortrait({ className }: { className?: string }) {
  const state = useErzaState();
  const poke = useRef<() => void>(() => {});
  useEffect(() => poke.current(), [state]);
  const frameBox = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = useRef<HTMLImageElement>(null);
  const [lit, setLit] = useState(() => assembled || window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const el = canvas.current, img = still.current, slot = frameBox.current;
    if (!el || !img || !slot) return;
    let renderer: ReturnType<typeof createRenderer> = null;
    let aspect = 1;
    let frame = 0;
    let visible = true;
    let last = 0;
    let started = 0;
    let gone = false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    // One frame object and one set of levels for the whole life of the portrait, so a frame allocates nothing.
    const levels = { listen: 0, think: 0, speak: 0, prev: 0, blinkAt: performance.now() + 2500, blinkFrom: -1e9 };
    const f: Frame = { t: 0, motion: 0, gust: 0, settle: 0, sweep: 0, alpha: 0, swayPx: 0, gustPx: 0, waveSeconds: 0, waveLength: 0, breath: 0, blink: 0, listen: 0, think: 0, speak: 0, glow: 0 };

    const draw = (now: number) => {
      if (!renderer) return;
      const calm = reduce.matches;
      const t = calm ? 0 : now / 1000;
      const settle = calm ? 1 : Math.min(1, (now - started) / settings.erzaAssembleMs);
      const wake = calm ? 0 : Math.min(1, Math.max(0, now - started - settings.erzaAssembleMs) / settings.erzaWakeMs);
      const current = erzaState();
      const step = calm ? 1 : Math.min(1, Math.max(0, now - levels.prev) / settings.erzaStateEaseMs);
      levels.prev = now;
      levels.listen += Math.min(step, Math.max(-step, (current === 'listening' ? 1 : 0) - levels.listen));
      levels.think += Math.min(step, Math.max(-step, (current === 'thinking' ? 1 : 0) - levels.think));
      levels.speak += Math.min(step, Math.max(-step, (current === 'speaking' ? 1 : 0) - levels.speak));
      erzaPulse.level *= calm ? 1 : Math.exp(-step * 6);
      const wobble = calm ? 0 : Math.sin(t * 3.2);
      const voice = calm ? 0.6 : 0.3 + 0.7 * erzaPulse.level + 0.1 * Math.sin(t * 4);
      if (!calm && now >= levels.blinkAt) { levels.blinkFrom = now; levels.blinkAt = now + settings.erzaBlinkSeconds * 1000 * (0.6 + 0.8 * Math.random()); }
      const lid = (now - levels.blinkFrom) / settings.erzaBlinkMs;
      const from = settings.erzaDrawingFrom;
      const motion = wake * wake * (3 - 2 * wake);
      f.t = t; f.settle = settle; f.gust = gust(t);
      f.motion = motion * (1 - 0.85 * levels.listen);
      f.sweep = calm ? -1 : ((t * 0.11) % 1.4) - 0.2;
      f.alpha = from + (1 - from) * (1 - (1 - settle) ** 2);
      f.swayPx = settings.erzaSwayPx; f.gustPx = settings.erzaGustPx; f.waveSeconds = settings.erzaWaveSeconds; f.waveLength = settings.erzaWaveLength;
      f.breath = calm ? 0 : motion * settings.erzaBreathPx * Math.sin((2 * Math.PI * t) / settings.erzaBreathSeconds);
      f.blink = lid >= 0 && lid < 1 ? 1 - Math.abs(2 * lid - 1) : 0;
      f.listen = levels.listen; f.think = levels.think; f.speak = levels.speak;
      f.glow = clamp01(levels.speak * voice + levels.think * (calm ? 0.3 : 0.2 + 0.12 * wobble) + levels.listen * 0.24);
      renderer.draw(f);
      img.style.visibility = 'hidden';
    };
    const loop = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      if (now - last >= 1000 / settings.erzaFps) { last = now; draw(now); }
      if (!reduce.matches) frame = requestAnimationFrame(loop);
    };
    const kick = () => { if (!frame) frame = requestAnimationFrame(loop); };
    poke.current = () => { if (!renderer) return; if (reduce.matches) draw(performance.now()); else kick(); };
    // The canvas takes the box object-contain gives the still image, so the browser places both the same way.
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const box = slot.getBoundingClientRect();
      const w = Math.min(box.width, box.height * aspect), h = w / aspect;
      Object.assign(el.style, { left: `${(box.width - w) / 2}px`, top: `${(box.height - h) / 2}px`, width: `${w}px`, height: `${h}px` });
      el.width = Math.max(1, Math.round(w * ratio));
      el.height = Math.max(1, Math.round(h * ratio));
      last = 0;
      draw(performance.now());
      if (!reduce.matches) kick();
    };
    const lost = (event: Event) => {
      event.preventDefault();
      renderer = null;
      img.style.visibility = '';
      setLit(true);
    };
    const sized = new ResizeObserver(() => { if (renderer) resize(); });
    sized.observe(slot);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible && renderer) kick(); });
    seen.observe(el);
    document.addEventListener('visibilitychange', kick);
    reduce.addEventListener('change', resize);
    el.addEventListener('webglcontextlost', lost);

    Promise.all([loadParticles(), loadImage(settings.erzaStillUrl), loadImage(settings.erzaHairMapsUrl)]).then(([particles, image, maps]) => {
      if (gone) return;
      const style = getComputedStyle(el);
      const colours = COLOURS.map((name) => rgb(style.getPropertyValue(name).trim()));
      aspect = image.naturalWidth / image.naturalHeight;
      try { renderer = createRenderer(el, image, maps, particles, colours); } catch { renderer = null; }
      // The canvas starts where the still image is: faded in on a first view, full otherwise.
      started = performance.now() - (assembled || reduce.matches ? settings.erzaAssembleMs : 0);
      assembled = true;
      setLit(true);
      if (renderer) resize();
    }, () => { if (!gone) setLit(true); });

    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      sized.disconnect(); seen.disconnect();
      document.removeEventListener('visibilitychange', kick);
      reduce.removeEventListener('change', resize);
      el.removeEventListener('webglcontextlost', lost);
      poke.current = () => {};
      renderer?.dispose();
    };
  }, []);

  return (
    <div ref={frameBox} className={cx('relative', className)}>
      <img ref={still} src={settings.erzaStillUrl} alt="" aria-hidden className="absolute inset-0 size-full object-contain" style={{ opacity: lit ? 1 : settings.erzaDrawingFrom, transition: `opacity ${settings.erzaAssembleMs}ms ease-out` }} />
      <canvas ref={canvas} role="img" aria-label={state === 'idle' ? 'Portrait of ERZA' : `Portrait of ERZA, ${state}`} className="absolute size-0 [--portrait-ember:rgb(255_72_92)] [--portrait-hair:rgb(255_150_162)] [--portrait-line:rgb(236_236_244)]" />
    </div>
  );
}
