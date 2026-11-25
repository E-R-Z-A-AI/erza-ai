// Barnes–Hut octree in pooled typed arrays, rebuilt every layout step without allocating.
// A leaf holds a chain of up to BUCKET bodies (any number past MAX_DEPTH, so coincident bodies never split forever).
const MAX_DEPTH = 20;
const BUCKET = 4;

export class Octree {
  private cap = 0;
  private count = 0;
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);
  private cz = new Float64Array(0);
  private half = new Float64Array(0);
  private mass = new Float64Array(0);
  private mx = new Float64Array(0);
  private my = new Float64Array(0);
  private mz = new Float64Array(0);
  private child = new Int32Array(0);
  private first = new Int32Array(0);
  private leaf = new Uint8Array(0);
  private held = new Int32Array(0);
  private next = new Int32Array(0);
  private stack = new Int32Array(0);
  private bx = new Float64Array(0);
  private by = new Float64Array(0);
  private bz = new Float64Array(0);
  private bm = new Float64Array(0);

  build(x: Float64Array, y: Float64Array, z: Float64Array, m: Float64Array, n: number): void {
    this.ensure(n);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) { lo = Math.min(lo, x[i], y[i], z[i]); hi = Math.max(hi, x[i], y[i], z[i]); }
    if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
    this.count = 0;
    const centre = (lo + hi) / 2;
    this.alloc(centre, centre, centre, Math.max((hi - lo) / 2, 1e-3) * 1.0001);
    for (let i = 0; i < n; i++) { this.bx[i] = x[i]; this.by[i] = y[i]; this.bz[i] = z[i]; this.bm[i] = m[i]; }
    for (let i = 0; i < n; i++) this.insert(i, x[i], y[i], z[i], m[i]);
    for (let c = 0; c < this.count; c++) if (this.mass[c]) { this.mx[c] /= this.mass[c]; this.my[c] /= this.mass[c]; this.mz[c] /= this.mass[c]; }
  }

  // Adds to (fx, fy, fz)[i] the pull of every other body: strength / d² along the line, cells far enough taken as one.
  apply(i: number, x: Float64Array, y: Float64Array, z: Float64Array, m: Float64Array, strength: number, theta2: number, minD2: number, out: { x: number; y: number; z: number }): void {
    const px = x[i];
    const py = y[i];
    const pz = z[i];
    let top = 0;
    this.stack[top++] = 0;
    while (top) {
      const c = this.stack[--top];
      const w = this.mass[c];
      if (!w) continue;
      const dx = this.mx[c] - px;
      const dy = this.my[c] - py;
      const dz = this.mz[c] - pz;
      const inv = 1 / Math.max(dx * dx + dy * dy + dz * dz, minD2);
      const h = this.half[c];
      const leaf = this.leaf[c] === 1;
      if (4 * h * h * inv < theta2 && !(leaf && Math.abs(px - this.cx[c]) <= h && Math.abs(py - this.cy[c]) <= h && Math.abs(pz - this.cz[c]) <= h)) {
        const f = strength * w * inv;
        out.x += dx * f; out.y += dy * f; out.z += dz * f;
      } else if (leaf) {
        for (let j = this.first[c]; j !== -1; j = this.next[j]) {
          if (j === i) continue;
          const ex = x[j] - px;
          const ey = y[j] - py;
          const ez = z[j] - pz;
          const f = (strength * m[j]) / Math.max(ex * ex + ey * ey + ez * ez, minD2);
          out.x += ex * f; out.y += ey * f; out.z += ez * f;
        }
      } else {
        const base = c * 8;
        for (let k = 0; k < 8; k++) { const ch = this.child[base + k]; if (ch !== -1) this.stack[top++] = ch; }
      }
    }
  }

  private insert(i: number, px: number, py: number, pz: number, w: number): void {
    let c = 0;
    for (let depth = 0; ; depth++) {
      this.mass[c] += w; this.mx[c] += px * w; this.my[c] += py * w; this.mz[c] += pz * w;
      if (this.leaf[c]) {
        const held = this.first[c];
        if (this.held[c] < BUCKET || depth >= MAX_DEPTH) { this.next[i] = held; this.first[c] = i; this.held[c]++; return; }
        // Split: the bodies already here move one level down, then this one continues.
        this.first[c] = -1;
        this.held[c] = 0;
        for (let j = held; j !== -1;) {
          const after = this.next[j];
          this.place(c, j);
          j = after;
        }
      }
      c = this.childFor(c, px, py, pz);
    }
  }

  private place(c: number, j: number): void {
    const target = this.childFor(c, this.bx[j], this.by[j], this.bz[j]);
    const w = this.bm[j];
    this.mass[target] += w; this.mx[target] += this.bx[j] * w; this.my[target] += this.by[j] * w; this.mz[target] += this.bz[j] * w;
    this.next[j] = this.first[target];
    this.first[target] = j;
    this.held[target]++;
  }

  private childFor(c: number, px: number, py: number, pz: number): number {
    const k = (px >= this.cx[c] ? 1 : 0) | (py >= this.cy[c] ? 2 : 0) | (pz >= this.cz[c] ? 4 : 0);
    let ch = this.child[c * 8 + k];
    if (ch === -1) {
      const h = this.half[c] / 2;
      ch = this.alloc(this.cx[c] + (k & 1 ? h : -h), this.cy[c] + (k & 2 ? h : -h), this.cz[c] + (k & 4 ? h : -h), h);
      this.child[c * 8 + k] = ch;
      this.leaf[c] = 0;
    }
    return ch;
  }

  private alloc(x: number, y: number, z: number, h: number): number {
    if (this.count === this.cap) this.grow(this.cap * 2);
    const c = this.count++;
    this.cx[c] = x; this.cy[c] = y; this.cz[c] = z; this.half[c] = h;
    this.mass[c] = 0; this.mx[c] = 0; this.my[c] = 0; this.mz[c] = 0;
    this.child.fill(-1, c * 8, c * 8 + 8);
    this.first[c] = -1;
    this.held[c] = 0;
    this.leaf[c] = 1;
    return c;
  }

  private ensure(n: number): void {
    if (this.next.length < n) {
      this.next = new Int32Array(n);
      this.bx = new Float64Array(n); this.by = new Float64Array(n); this.bz = new Float64Array(n); this.bm = new Float64Array(n);
    }
    if (this.cap < n * 4 + 8) this.grow(n * 4 + 8);
  }

  private grow(cap: number): void {
    const keep = <T extends Float64Array | Int32Array | Uint8Array>(a: T, size: number): T => { const b = new (a.constructor as new (n: number) => T)(size); b.set(a.subarray(0, Math.min(a.length, size))); return b; };
    this.cx = keep(this.cx, cap); this.cy = keep(this.cy, cap); this.cz = keep(this.cz, cap); this.half = keep(this.half, cap);
    this.mass = keep(this.mass, cap); this.mx = keep(this.mx, cap); this.my = keep(this.my, cap); this.mz = keep(this.mz, cap);
    this.child = keep(this.child, cap * 8); this.first = keep(this.first, cap); this.leaf = keep(this.leaf, cap); this.held = keep(this.held, cap); this.stack = keep(this.stack, cap * 8);
    this.cap = cap;
  }
}
