// The portrait in WebGL2: one quad that warps the drawing by the hair maps, then her particles as one batch of points.
// The canvas is laid out exactly over the image's frame, so the quad fills it.
// The maps (see scripts/build-erza-portrait.py): R sway weight, G/B strand orientation as a doubled-angle vector, A distance from the scalp.

import { program, uniforms } from '../../shared/gl.ts';

export interface Particles { count: number; data: Float32Array }
export interface Frame {
  t: number; motion: number; gust: number; settle: number; sweep: number; alpha: number;
  swayPx: number; gustPx: number; waveSeconds: number; waveLength: number;
  // Living state: breath rise in portrait pixels, eyelid closed 0..1, how far into listening / thinking / speaking (each 0..1), halo strength 0..1.
  breath: number; blink: number; listen: number; think: number; speak: number; glow: number;
}
export interface Renderer { draw(frame: Frame): void; dispose(): void }

// Per particle: x, y (0..1 of the frame), direction x, y, kind, resting opacity, phase.
export const PARTICLE_FLOATS = 7;

const SWAY = `
uniform sampler2D uMaps;
uniform vec2 uSize;
uniform float uT, uMotion, uGust, uSwayPx, uGustShare, uWaveW, uWaveK, uBreath;
// Wind pushes sideways; a strand gives only across its own length, so the push is projected off the strand direction.
vec2 sway(vec2 uv) {
  vec4 m = texture(uMaps, uv);
  vec2 o = m.gb * 2.0 - 1.0;
  float s = m.a * 2.0 - 1.0;
  float a = s * uWaveK - uT * uWaveW + uv.x * 2.4;
  float wave = 0.62 * sin(a) + 0.38 * sin(a * 1.83 - uT * uWaveW * 0.61 + 2.1);
  vec2 push = vec2(wave * (1.0 + 0.6 * uGust) + 0.3 + uGust * uGustShare, 0.3 * sin(a * 0.7 + 1.3));
  mat2 across = 0.5 * mat2(1.0 - o.x, -o.y, -o.y, 1.0 + o.x);
  return across * push * (m.r * uSwayPx * uMotion) + vec2(0.0, -uBreath * (1.0 - uv.y));
}`;

const QUAD_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos; gl_Position = vec4(aPos.x * 2.0 - 1.0, 1.0 - aPos.y * 2.0, 0.0, 1.0); }`;

const QUAD_FS = `#version 300 es
precision highp float;
${SWAY}
uniform sampler2D uImage;
uniform float uAlpha, uBlink, uGlow;
uniform vec3 uHalo;
in vec2 vUv;
out vec4 color;
// Her eyes in the drawing, as a share of the frame; a lid comes down over each, from the top.
const vec2 EYE_L = vec2(0.499, 0.279), EYE_R = vec2(0.684, 0.318), EYE_SIZE = vec2(0.047, 0.0155);
float lid(vec2 uv, vec2 c) {
  float inside = 1.0 - smoothstep(0.8, 1.0, length((uv - c) / EYE_SIZE));
  float edge = c.y - EYE_SIZE.y + uBlink * 2.0 * EYE_SIZE.y;
  return inside * (1.0 - smoothstep(edge - 0.003, edge + 0.003, uv.y));
}
void main() {
  vec2 uv = vUv - sway(vUv) / uSize;
  vec4 c = texture(uImage, uv) * uAlpha;
  float shut = uBlink > 0.0 ? max(lid(uv, EYE_L), lid(uv, EYE_R)) : 0.0;
  c.rgb = mix(c.rgb, vec3(0.11, 0.11, 0.12) * c.a, shut);
  vec2 q = (vUv - vec2(0.5, 0.42)) / vec2(0.4, 0.36);
  float h = uGlow * 0.55 * exp(-dot(q, q));
  color = c + vec4(uHalo * h, h) * (1.0 - c.a);
}`;

// Travel and dot size are in portrait pixels; the glint is a band sweeping down the frame.
const POINTS_VS = `#version 300 es
precision highp float;
${SWAY}
in vec2 aPos, aDir;
in vec3 aInfo;
uniform float uSettle, uSweep, uDevice, uListen, uThink, uSpeak;
out float vAlpha;
flat out int vKind;
void main() {
  int kind = int(aInfo.x + 0.5);
  float phase = aInfo.z, fade = 1.0, size = 2.0;
  vec2 p = aPos * uSize;
  float calm = 1.0 - 0.7 * uListen;
  vec2 head = uSize * vec2(0.5, 0.42);
  if (kind == 0) {
    p += aDir * sin(uT * 0.6 + phase * 6.283) * 2.2;
  } else if (kind == 1) {
    float f = fract(uT * 0.22 + phase);
    p += aDir * (f - 0.5) * 12.6 * calm;
    fade = sin(3.14159 * f);
    size = 2.7;
  } else {
    float f = fract(uT * 0.16 + phase);
    p += (aDir * f * 60.0 + vec2(sin(uT * 0.9 + phase * 40.0) * 6.0 * f, -f * f * 26.0)) * calm;
    fade = pow(sin(3.14159 * f), 1.5) * (0.75 + 0.25 * sin(uT * 5.0 + phase * 90.0));
    size = 2.4 - f;
  }
  if (kind == 2) {
    float turn = uThink * 6.283 * fract(uT * 0.1 * (0.6 + 0.8 * fract(phase * 7.0)));
    vec2 d = p - head;
    p = head + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * d;
  }
  p = mix(p, head + (p - head) * 0.88, uListen);
  p += sway(aPos);
  float spread = pow(1.0 - uSettle, 3.0) * 162.0;
  p += vec2(cos(phase * 6.283), sin(phase * 10.68)) * spread;
  float glint = max(0.0, 1.0 - abs(aPos.y - uSweep) * 14.0);
  vec2 at = p / uSize;
  gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
  gl_PointSize = size * 2.6 * (1.0 + glint + 0.4 * uSpeak) * uDevice;
  float lift = 1.0 + 0.5 * uListen + 0.4 * uThink * sin(uT * 3.2 + phase * 6.283) + (1.4 * uSpeak + 1.2 * uThink) * float(kind == 2);
  vAlpha = min(1.0, aInfo.y * (1.0 + 1.5 * (1.0 - uSettle)) * fade * (1.0 + 1.6 * glint) * lift);
  vKind = kind;
}`;

const POINTS_FS = `#version 300 es
precision mediump float;
uniform vec3 uColours[3];
in float vAlpha;
flat in int vKind;
out vec4 color;
void main() {
  float a = vAlpha * (1.0 - smoothstep(0.35, 1.0, length(gl_PointCoord - 0.5) * 2.0));
  color = vec4(uColours[vKind] * a, a);
}`;

function texture(gl: WebGL2RenderingContext, unit: number, image: HTMLImageElement, premultiply: boolean, mipmap: boolean) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
}

// Null when WebGL2 is unavailable; the caller keeps the still image.
export function createRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement, maps: HTMLImageElement, particles: Particles, colours: number[][]): Renderer | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true });
  if (!gl) return null;
  const quad = program(gl, QUAD_VS, QUAD_FS);
  const points = program(gl, POINTS_VS, POINTS_FS);
  texture(gl, 0, image, true, true);
  texture(gl, 1, maps, false, false);
  const size = [image.naturalWidth, image.naturalHeight];

  const quadVao = gl.createVertexArray();
  gl.bindVertexArray(quadVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const qPos = gl.getAttribLocation(quad, 'aPos');
  gl.enableVertexAttribArray(qPos);
  gl.vertexAttribPointer(qPos, 2, gl.FLOAT, false, 0, 0);

  const pointsVao = gl.createVertexArray();
  gl.bindVertexArray(pointsVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, particles.data, gl.STATIC_DRAW);
  const stride = PARTICLE_FLOATS * 4;
  for (const [name, n, at] of [['aPos', 2, 0], ['aDir', 2, 2], ['aInfo', 3, 4]] as const) {
    const loc = gl.getAttribLocation(points, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, at * 4);
  }
  gl.bindVertexArray(null);

  const uq = uniforms(gl, quad), up = uniforms(gl, points);
  for (const [p, u] of [[quad, uq], [points, up]] as const) {
    gl.useProgram(p);
    gl.uniform1i(u('uMaps'), 1);
    gl.uniform2f(u('uSize'), size[0], size[1]);
  }
  gl.useProgram(quad);
  gl.uniform1i(uq('uImage'), 0);
  gl.uniform3fv(uq('uHalo'), colours[2].map((c) => c / 255));
  gl.useProgram(points);
  gl.uniform3fv(up('uColours'), colours.flat().map((c) => c / 255));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  return {
    draw(f) {
      const { width, height } = canvas;
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const [p, u] of [[quad, uq], [points, up]] as const) {
        gl.useProgram(p);
        gl.uniform1f(u('uT'), f.t);
        gl.uniform1f(u('uMotion'), f.motion);
        gl.uniform1f(u('uGust'), f.gust);
        gl.uniform1f(u('uSwayPx'), f.swayPx);
        gl.uniform1f(u('uGustShare'), f.gustPx / f.swayPx);
        gl.uniform1f(u('uWaveW'), (2 * Math.PI) / f.waveSeconds);
        gl.uniform1f(u('uWaveK'), (2 * Math.PI) / f.waveLength);
        gl.uniform1f(u('uBreath'), f.breath);
      }
      gl.useProgram(quad);
      gl.uniform1f(uq('uAlpha'), f.alpha);
      gl.uniform1f(uq('uBlink'), f.blink);
      gl.uniform1f(uq('uGlow'), f.glow);
      gl.bindVertexArray(quadVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.useProgram(points);
      gl.uniform1f(up('uSettle'), f.settle);
      gl.uniform1f(up('uSweep'), f.sweep);
      gl.uniform1f(up('uListen'), f.listen);
      gl.uniform1f(up('uThink'), f.think);
      gl.uniform1f(up('uSpeak'), f.speak);
      gl.uniform1f(up('uDevice'), width / size[0]);
      gl.bindVertexArray(pointsVao);
      gl.drawArrays(gl.POINTS, 0, particles.count);
    },
    // Only once the canvas has left the page: a remount of the same canvas (React's strict mode) gets this context back.
    dispose() { if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
