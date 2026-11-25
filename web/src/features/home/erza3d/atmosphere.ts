// What surrounds her: a halo behind her head, embers rising and motes drifting in depth, and slow fog.

import { AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Points, ShaderMaterial, type Camera, type Material } from 'three';

function softDisc(stops: [number, string][]): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [at, colour] of stops) grad.addColorStop(at, colour);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

const SPARK_VS = `
attribute vec3 aSeed;
uniform float uT, uHeight, uRise, uSize, uPixel, uStir;
varying float vFade, vHeat;
void main() {
  vec3 p = position;
  float f = fract(aSeed.x + uT * uRise * (0.6 + 0.8 * aSeed.y));
  p.y += (f - 0.5) * uHeight;
  p.x += sin(uT * 0.7 + aSeed.z * 40.0) * 0.06 * (1.0 + uStir);
  p.z += cos(uT * 0.5 + aSeed.y * 30.0) * 0.06;
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  vFade = pow(sin(3.14159 * f), 1.4) * (0.7 + 0.3 * sin(uT * 6.0 + aSeed.z * 90.0));
  vHeat = aSeed.y;
  gl_PointSize = uSize * (0.5 + aSeed.z) * uPixel / -view.z;
  gl_Position = projectionMatrix * view;
}`;

const SPARK_FS = `
uniform vec3 uCool, uHot;
uniform float uBright;
varying float vFade, vHeat;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vFade * uBright * (1.0 - smoothstep(0.0, 1.0, d));
  gl_FragColor = vec4(mix(uCool, uHot, vHeat) * a, a);
}`;

function sparks(count: number, radius: number, height: number, rise: number, size: number, cool: string, hot: string, bright: number) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2, r = radius * Math.sqrt(Math.random());
    pos.set([Math.cos(angle) * r, 0, Math.sin(angle) * r * 0.7], i * 3);
    seed.set([Math.random(), Math.random(), Math.random()], i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new BufferAttribute(seed, 3));
  const material = new ShaderMaterial({
    vertexShader: SPARK_VS, fragmentShader: SPARK_FS, transparent: true, depthWrite: false, blending: AdditiveBlending,
    uniforms: {
      uT: { value: 0 }, uHeight: { value: height }, uRise: { value: rise }, uSize: { value: size }, uPixel: { value: 1 }, uStir: { value: 0 },
      uCool: { value: new Color(cool) }, uHot: { value: new Color(hot) }, uBright: { value: bright },
    },
  });
  return new Points(geometry, material);
}

export interface Atmosphere { group: Group; update(t: number, glow: number, pixelHeight: number, camera: Camera): void; dispose(): void }

export function createAtmosphere(emberCount: number): Atmosphere {
  const group = new Group();
  const owned: { dispose(): void }[] = [];

  const haloTexture = softDisc([[0, 'rgba(255,90,110,0.9)'], [0.35, 'rgba(220,30,60,0.35)'], [1, 'rgba(0,0,0,0)']]);
  const haloMaterial = new MeshBasicMaterial({ map: haloTexture, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.5 });
  const halo = new Mesh(new PlaneGeometry(1.5, 1.5), haloMaterial);
  halo.position.set(0.05, 0.14, -0.35);
  group.add(halo);

  const fogTexture = softDisc([[0, 'rgba(160,20,45,0.5)'], [0.6, 'rgba(90,10,40,0.18)'], [1, 'rgba(0,0,0,0)']]);
  const fogs = [[-0.5, -0.25, -0.6, 1.6], [0.55, -0.1, -0.75, 1.9], [0, -0.45, -0.4, 2.2]].map(([x, y, z, s]) => {
    const m = new Mesh(new PlaneGeometry(s, s * 0.6), new MeshBasicMaterial({ map: fogTexture, transparent: true, depthWrite: false, opacity: 0.35 }));
    m.position.set(x, y, z);
    group.add(m);
    return m;
  });

  const embers = sparks(emberCount, 0.85, 1.5, 0.07, 26, '#ff2d4a', '#ffb070', 0.9);
  const motes = sparks(Math.round(emberCount * 0.6), 1.1, 1.4, 0.015, 12, '#ffd6dc', '#ffffff', 0.35);
  group.add(embers, motes);

  for (const m of [halo, ...fogs, embers, motes]) owned.push(m.geometry, m.material as Material);
  owned.push(haloTexture, fogTexture);

  return {
    group,
    update(t, glow, pixelHeight, camera) {
      for (const m of [halo, ...fogs]) m.quaternion.copy(camera.quaternion);
      haloMaterial.opacity = 0.42 + 0.06 * Math.sin(t * 0.8) + 0.45 * glow;
      halo.scale.setScalar(1 + 0.12 * glow);
      fogs.forEach((m, i) => { m.position.x += Math.sin(t * 0.05 + i * 2) * 0.0004; });
      for (const p of [embers, motes]) {
        const u = (p.material as ShaderMaterial).uniforms;
        u.uT.value = t; u.uPixel.value = pixelHeight; u.uStir.value = glow;
      }
    },
    dispose() { for (const o of owned) o.dispose(); },
  };
}
