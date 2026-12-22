// The painted building blocks of every effect ("ink and gold"): a particle atlas
// and a tiling dry-brush texture, computed at load (no art files, no downloads).
//
// Particle atlas texels are DATA, not a picture:
//   R  shade   — paint value inside the shape (facets, folds, cloud undersides)
//   G  heat    — how much of the white-gold core the spot carries (flames, flashes)
//   B  bleed   — pigment gathered along the shape's edge (a wash dries dark at its rim)
//   A  density — how much ink sits there. The particle shader shows a texel while its
//                density is above a threshold that rises with the particle's age, so a
//                stroke breaks up into dry-brush streaks (飞白) as it dies instead of
//                fading like a soft blob.
import * as THREE from 'three';
import { fbm2, makeRand } from './noise';

/** Atlas layout: ATLAS_COLS × ATLAS_ROWS cells of ATLAS_CELL px. */
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
export const ATLAS_CELL = 128;

/** Glyphs of the seal cells, in cell order from SEAL_CELL0 (kingdoms first, then elements). */
export const SEAL_GLYPHS = ['魏', '蜀', '吴', '群', '火', '雷', '冰', '斩'] as const;
export const SEAL_CELL0 = 24;

// ── noise table (one fbm bake shared by every cell) ─────────────────────────
const NT = 256;
let table: Float32Array | null = null;
function noiseTable(): Float32Array {
  if (table) return table;
  const t = new Float32Array(NT * NT);
  let lo = 1;
  let hi = 0;
  for (let y = 0; y < NT; y++) {
    for (let x = 0; x < NT; x++) {
      const v = fbm2(x * 0.0625 + 3.7, y * 0.0625 + 9.1, 3);
      t[y * NT + x] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const k = 1 / (hi - lo);
  for (let i = 0; i < t.length; i++) t[i] = (t[i] - lo) * k;
  return (table = t);
}
/** Bilinear noise 0..1, about one feature per unit (mirrored at the table's edge: no seams). */
function nz(x: number, y: number): number {
  const t = table as Float32Array;
  const mir = (v: number): number => {
    const m = Math.abs(v * 16) % (NT * 2 - 2);
    return m > NT - 1 ? NT * 2 - 2 - m : m;
  };
  const u = mir(x + 5.3);
  const v = mir(y + 2.9);
  const ix = Math.min(NT - 2, Math.floor(u));
  const iy = Math.min(NT - 2, Math.floor(v));
  const fx = u - ix;
  const fy = v - iy;
  const o = iy * NT + ix;
  return (t[o] * (1 - fx) + t[o + 1] * fx) * (1 - fy) + (t[o + NT] * (1 - fx) + t[o + NT + 1] * fx) * fy;
}

const cl = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ss = (a: number, b: number, v: number): number => {
  const t = cl((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 1 inside, 0 outside, `w` wide, for a signed distance `d` (negative inside). */
const fill = (d: number, w = 0.03): number => 1 - ss(-w, w, d);
const seg = (x: number, y: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = cl(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
/** Signed distance to a convex polygon given counter-clockwise. */
function poly(x: number, y: number, p: readonly number[]): number {
  let d = -1e9;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    const ex = p[j] - p[i];
    const ey = p[j + 1] - p[i + 1];
    const l = Math.hypot(ex, ey);
    d = Math.max(d, ((x - p[i]) * ey - (y - p[i + 1]) * ex) / l);
  }
  return d;
}

/** One texel's result, written by the painters (no allocation per texel). */
const px = { s: 1, h: 0, b: 0, a: 0 };
type Painter = (x: number, y: number) => void;
const put = (a: number, s = 1, h = 0, b = 0): void => {
  px.a = a;
  px.s = s;
  px.h = h;
  px.b = b;
};

/** A wash filling a shape: `m` = its mask, `n` = where it dries out first; the rim keeps the pigment. */
const wash = (m: number, n: number, s = 1, h = 0): void => put(m * (0.32 + 0.68 * n), s, h, m > 0 ? 1 - ss(0.35, 0.95, m) : 0);

/** Cloud / dust puff: soft lumps melting into each other, lit from the upper left, torn into wisps at the rim. */
function puff(seed: number, lumps: number, spread: number, streak: number): Painter {
  const r = makeRand(seed);
  const c: number[] = [];
  for (let i = 0; i < lumps; i++) {
    const a = (i / (lumps - 1)) * Math.PI * 2 + r() * 0.8;
    const d = i === 0 ? 0 : spread * (0.7 + r() * 0.5);
    const rad = 0.2 + r() * 0.12;
    c.push(Math.cos(a) * d, Math.sin(a) * d * 0.85, 1 / (rad * rad));
  }
  return (x, y) => {
    const ax = nz(x * 1.3 + seed, y * 1.3 + 3) - 0.5;
    const ay = nz(x * 1.3 + 7, y * 1.3 - seed) - 0.5;
    const wx = x + ax * 0.55 + (nz(x * 4, y * 4 + seed) - 0.5) * 0.14;
    const wy = y + ay * 0.55 + (nz(x * 4 + seed, y * 4) - 0.5) * 0.14;
    let f = 0;
    let gx = 0;
    let gy = 0;
    for (let i = 0; i < c.length; i += 3) {
      const dx = wx - c[i];
      const dy = wy - c[i + 1];
      const e = Math.exp(-(dx * dx + dy * dy) * c[i + 2] * 0.55);
      f += e;
      gx += dx * e * c[i + 2];
      gy += dy * e * c[i + 2];
    }
    const n = nz(x * (2.4 - streak) + seed, y * (2.4 + streak * 3) - seed);
    const fade = 1 - ss(0.72, 0.98, Math.hypot(x, y));
    const cover = (f - 0.34 + (n - 0.5) * 0.3) * fade;
    // the light side, in two loose painted steps
    const light = 0.5 + ((gy - gx * 0.6) / (2.2 + Math.hypot(gx, gy))) * 0.55 + (n - 0.5) * 0.25;
    const step = 0.66 + 0.16 * ss(0.3, 0.55, light) + 0.24 * ss(0.55, 0.85, light);
    put(ss(0, 0.3, cover) * cl(0.12 + cover * 0.62 + n * 0.28), step, 0, 1 - ss(0.06, 0.42, cover));
  };
}

/** A brush stroke along x: wet head at +x, the bristles splitting apart and running dry towards −x. */
function stroke(seed: number, halfW: number, dry: number): Painter {
  return (x, y) => {
    const t = (x + 0.96) / 1.92; // 0 tail … 1 head
    if (t <= 0 || t >= 1) return put(0);
    const bend = Math.sin(t * 2.4 + seed) * 0.05;
    const w = halfW * (0.75 + 0.25 * ss(0, 0.8, t)) * Math.pow(cl((1 - t) * 7), 0.5) * (0.8 + 0.45 * nz(t * 5, seed));
    const v = (y - bend) / Math.max(w, 1e-3);
    // every bristle has its own reach
    const hair = nz(v * 4.2 + seed * 3, 1.7) * 0.5 + nz(v * 9.5 + seed, 5.2) * 0.5;
    const m = 1 - ss(0.86, 1.0, Math.abs(v) + (hair - 0.5) * 0.55 * (1.3 - t));
    const run = t - (hair - 0.12) * dry * 1.5 + (nz(t * 9, v * 9) - 0.5) * 0.34;
    const gap = ss(0.0, 0.1, run);
    put(m * gap * cl(0.3 + 0.6 * t + 0.3 * (0.6 - hair)), 0.82 + 0.3 * nz(t * 3, v * 6), ss(0.6, 0.95, t) * (1 - ss(0.1, 0.7, Math.abs(v))), 1 - ss(0.2, 0.6, 1 - Math.abs(v)));
  };
}

/** Ink dropped on paper: a blot, thrown spikes and satellites. */
function splat(seed: number, body: number, spikes: number, drops: number): Painter {
  const r = makeRand(seed);
  const sp: number[] = [];
  for (let i = 0; i < spikes; i++) sp.push(((i + r() * 0.7) / spikes) * Math.PI * 2, 0.1 + r() * 0.42, 5 + r() * 9);
  const dr: number[] = [];
  for (let i = 0; i < drops; i++) {
    const a = r() * Math.PI * 2;
    const d = body + 0.18 + r() * (0.78 - body);
    dr.push(Math.cos(a) * d, Math.sin(a) * d, 0.018 + r() * 0.05);
  }
  // outline radius by angle
  const N = 512;
  const rad = new Float32Array(N + 1);
  for (let k = 0; k <= N; k++) {
    const an = (k / N) * Math.PI * 2;
    let R = body * (0.8 + 0.42 * nz(Math.cos(an) * 1.7 + seed, Math.sin(an) * 1.7));
    for (let i = 0; i < sp.length; i += 3) {
      let d = Math.abs(an - sp[i]) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      R += sp[i + 1] * Math.exp(-d * d * sp[i + 2] * sp[i + 2]);
    }
    rad[k] = Math.min(R, 0.93);
  }
  return (x, y) => {
    const ra = Math.hypot(x, y);
    const u = ((Math.atan2(y, x) / (Math.PI * 2) + 1) % 1) * N;
    const k = Math.floor(u);
    let m = fill(ra - (rad[k] + (rad[k + 1] - rad[k]) * (u - k)), 0.035);
    for (let i = 0; i < dr.length; i += 3) m = Math.max(m, fill(Math.hypot(x - dr[i], y - dr[i + 1]) - dr[i + 2], 0.018));
    wash(m, cl(1.15 - ra) * (0.4 + 0.6 * nz(x * 3 + seed, y * 3)), 0.8 + 0.4 * nz(x * 2, y * 2 + seed));
  };
}

/** Edge distance of one lick (1 on its spine, 0 on its edge): root at (`cx`, −0.92), `h` tall, swaying with the noise. */
function lick(ax: number, ac: number, cx: number, h: number, w: number, seed: number): number {
  const t = (ax + 0.92) / h;
  if (t <= 0 || t >= 1) return -1;
  const spine = cx * (1 - 0.25 * t) + Math.sin(t * 4.2 + seed) * 0.13 * t + (nz(t * 2.4 + seed, seed) - 0.5) * 0.62 * t;
  // narrow foot, belly at a third, long thin tip
  const half = w * Math.pow(t * 3.2, 0.5) * Math.pow(1 - t, 1.15) * 1.25 * (0.75 + 0.5 * nz(t * 5 + seed, ac * 2.5));
  return 1 - Math.abs(ac - spine) / Math.max(half, 1e-3);
}

/** A flame: `ax` along it (−1 root … 1 tip), `ac` across. Three hard-edged paints, tearing into tatters as it dies. */
function tongue(ax: number, ac: number, seed: number, wide: number): void {
  let q = lick(ax, ac, 0, 1.84, wide, seed);
  q = Math.max(q, lick(ax, ac, -wide * 0.62, 1.12, wide * 0.55, seed + 3.1) * 0.8, lick(ax, ac, wide * 0.66, 1.34, wide * 0.55, seed + 6.7) * 0.8);
  if (q <= 0) return put(0);
  const t = (ax + 0.92) / 1.84;
  const n = nz(ax * 1.6 - seed, ac * 4);
  const core = q * (1.2 - t * 0.7) + (n - 0.5) * 0.3;
  const heat = ss(0.44, 0.51, core) * 0.35 + ss(0.8, 0.88, core) * 0.65;
  put(ss(0, 0.14, q) * cl(0.18 + 0.42 * q + 0.24 * (1 - t) + (n - 0.45) * 0.85), 0.7 + 0.3 * ss(0.14, 0.24, core), heat, 1 - ss(0.1, 0.3, q));
}

/** Four-point glint of gold leaf. */
const glint: Painter = (x, y) => {
  const r = Math.hypot(x, y);
  const c = 0.1;
  const k = c / (Math.abs(x) * Math.abs(y) * 7 + c * (0.25 + r * 0.75)) - 1.02;
  const m = ss(0, 0.3, k) * (1 - ss(0.72, 0.98, r));
  put(m * (1 - r * 0.5), 1, ss(0.35, 0.0, r), 0);
};

/** Muzzle / blast flash: uneven gold blades around a small hot heart — never a ball. */
function flare(seed: number, blades: number, heart: number): Painter {
  const r = makeRand(seed);
  const b: number[] = [];
  for (let i = 0; i < blades; i++) b.push(((i + (r() - 0.5) * 0.5) / blades) * Math.PI * 2, i % 2 ? 0.5 + r() * 0.2 : 0.8 + r() * 0.16, 0.085 + r() * 0.05);
  return (x, y) => {
    const ra = Math.hypot(x, y);
    let q = 0;
    for (let i = 0; i < b.length; i += 3) {
      const al = x * Math.cos(b[i]) + y * Math.sin(b[i]);
      if (al <= 0) continue;
      const ac = Math.abs(-x * Math.sin(b[i]) + y * Math.cos(b[i]));
      const t = al / b[i + 1];
      if (t >= 1) continue;
      q = Math.max(q, 1 - ac / (b[i + 2] * Math.pow(1 - t, 0.8) * (1 + 1.4 * Math.exp(-t * 5)) + 1e-4));
    }
    const h = 1 - ra / heart;
    const m = Math.max(ss(0, 0.35, q), ss(0, 0.3, h));
    put(m * cl(1.1 - ra * 0.75), 0.75 + 0.25 * cl(q + h), cl(ss(0, 0.8, h) + 0.5 * ss(0.4, 0.9, q) * (1 - ra)), 1 - ss(0.1, 0.5, Math.max(q, h)));
  };
}

/** A faceted chip: polygon with one bright and one dark face. */
const chip = (p: readonly number[], nx: number, ny: number, off: number): Painter => (x, y) => {
  const m = fill(poly(x, y, p), 0.03);
  const f = x * nx + y * ny + off + (nz(x * 4, y * 4) - 0.5) * 0.12;
  wash(m, 0.6 + 0.4 * nz(x * 3, y * 3), f > 0 ? 1.12 : 0.62);
};

/** Bristle texture of a drawn line shape: ink from a signed distance. */
const drawn = (d: number, x: number, y: number): void => {
  const n = nz(x * 2 + y * 5, y * 2 - x * 5);
  wash(fill(d + (nz(x * 5, y * 5) - 0.5) * 0.05, 0.03), 0.35 + 0.65 * n, 0.9 + 0.2 * n);
};

/** Painters by cell (see PT in ./textures); the seal cells are drawn from the glyph canvas. */
function painters(): Painter[] {
  const p: Painter[] = [];
  // 0 mote of gold dust: a bright grain with a short halo
  p[0] = (x, y) => {
    const r = Math.hypot(x, y);
    const c = cl(1 - r);
    put(c * c * 0.55 + ss(0.42, 0.1, r) * 0.45, 1, ss(0.3, 0.05, r));
  };
  p[1] = puff(11, 7, 0.36, 0);
  // 2 spark / ember: a needle when stretched, a chip of light when not
  p[2] = (x, y) => {
    const q = 1 - Math.pow(Math.abs(y) / 0.62, 1.1) - Math.pow(Math.abs(x) / 0.95, 2.2);
    put(ss(0, 0.45, q), 1, ss(0.35, 0.9, q), 0);
  };
  p[3] = splat(5, 0.36, 9, 12);
  // 4 heart, two brush strokes
  p[4] = (x, y) => {
    const X = x * 1.22;
    const Y = (y + 0.1) * 1.22 - Math.sqrt(Math.abs(X)) * 0.62;
    drawn((X * X + Y * Y - 0.68) * 0.55, x, y);
    px.s *= y - x * 0.4 > 0.12 ? 1.12 : 0.86;
  };
  p[5] = glint;
  // 6 ring: one turn of the brush (圆相), the tail runs dry
  p[6] = (x, y) => {
    const r = Math.hypot(x, y);
    const t = (Math.atan2(y, x) / (Math.PI * 2) + 1.28) % 1;
    const w = 0.055 + 0.06 * ss(0.05, 0.75, t);
    const v = (r - 0.8 - (nz(t * 4, 2) - 0.5) * 0.05) / w;
    const m = 1 - ss(0.75, 1.1, Math.abs(v));
    put(m * cl(ss(0, 0.45, t) * 0.85 + (nz(t * 3, v * 3.5 + 7) - 0.45) * 1.2), 1, 0, 1 - ss(0.2, 0.9, 1 - Math.abs(v)));
  };
  p[7] = (x, y) => tongue(y, x, 1.3, 0.5);
  // 8 snowflake: six quick strokes
  p[8] = (x, y) => {
    let d = 9;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const X = x * c + y * s;
      const Y = Math.abs(-x * s + y * c);
      if (X < 0) continue;
      d = Math.min(d, seg(X, Y, 0, 0, 0.84, 0) - 0.055 * (1.15 - X), seg(X, Y, 0.46, 0, 0.66, 0.17) - 0.035);
    }
    put(fill(d, 0.03) * (0.6 + 0.4 * nz(x * 4, y * 4)), 1, ss(0.3, 0, Math.hypot(x, y)));
  };
  // 9 petal: cupped, notched tip, a fold of shade
  p[9] = (x, y) => {
    const X = x * 0.88 + y * 0.48;
    const Y = -x * 0.48 + y * 0.88;
    const t = (Y + 0.8) / 1.6;
    const w = 0.5 * Math.sqrt(cl(t * 1.25)) * Math.pow(cl(1.04 - t), 0.42);
    const notch = 0.12 * Math.exp(-X * X * 90);
    const m = t > 0 && t < 1 ? fill(Math.max(Math.abs(X) - w, Y - 0.78 + notch), 0.035) : 0;
    wash(m, 0.7 + 0.3 * nz(x * 4, y * 4), 0.78 + 0.34 * ss(-0.1, 0.12, X + 0.1 * Math.sin(Y * 3)));
  };
  // 10 chevron: two strokes meeting at the bottom
  p[10] = (x, y) => drawn(Math.min(seg(x, y, -0.72, 0.36, 0.02, -0.42) - 0.15 - 0.05 * x, seg(x, y, 0.72, 0.4, 0, -0.42) - 0.13 + 0.05 * x), x, y);
  p[11] = chip([-0.22, 0.86, -0.52, -0.62, 0.02, -0.8, 0.56, -0.34], 0.94, 0.34, -0.02);
  p[12] = chip([-0.6, 0.42, -0.5, -0.5, 0.34, -0.6, 0.62, 0.1, 0.18, 0.62], 0.4, 0.9, -0.05);
  p[13] = puff(23, 6, 0.34, 0.9);
  // 14 bagua: eight trigrams inside a brushed ring
  p[14] = (x, y) => {
    const r = Math.hypot(x, y);
    let d = Math.min(Math.abs(r - 0.9) - 0.035, Math.abs(r - 0.36) - 0.02);
    const k = Math.round(Math.atan2(x, y) / (Math.PI / 4));
    const a = k * (Math.PI / 4);
    const X = x * Math.cos(a) - y * Math.sin(a);
    const Y = x * Math.sin(a) + y * Math.cos(a);
    const bits = [7, 3, 5, 1, 0, 4, 2, 6][(k + 8) % 8];
    for (let j = 0; j < 3; j++) {
      const yy = 0.5 + j * 0.12;
      const bar = Math.max(Math.abs(X) - 0.21, Math.abs(Y - yy) - 0.034);
      d = Math.min(d, (bits >> j) & 1 ? bar : Math.max(bar, 0.045 - Math.abs(X)));
    }
    // the taiji's S in the middle
    if (r < 0.34) {
      const s = Math.hypot(x, y - 0.165) < 0.165 ? 1 : Math.hypot(x, y + 0.165) < 0.165 ? -1 : x;
      const eye = Math.min(Math.hypot(x, y - 0.165), Math.hypot(x, y + 0.165)) - 0.05;
      d = Math.min(d, s > 0 ? -eye * 0.6 : Math.max(eye, 0));
    }
    put(fill(d, 0.016) * (0.55 + 0.45 * nz(x * 3, y * 3)), 1, 0, 0);
  };
  // 15 music note
  p[15] = (x, y) => {
    const head = Math.hypot((x + 0.22) * 0.8, y + 0.48 - (x + 0.22) * 0.3) - 0.2;
    drawn(Math.min(head, seg(x, y, 0.0, -0.42, 0.02, 0.7) - 0.05, seg(x, y, 0.02, 0.68, 0.46, 0.2) - 0.09 * (1.1 - x)), x, y);
  };
  p[16] = stroke(2.1, 0.23, 0.75);
  p[17] = splat(41, 0.44, 15, 20);
  p[18] = (x, y) => tongue(x, y, 4.7, 0.46);
  p[19] = flare(9, 7, 0.2);
  // 20 talisman: a torn strip of yellow paper, its red script as shade
  p[20] = (x, y) => {
    const tear = (nz(x * 6 + 3, 1) - 0.5) * 0.24;
    const d = Math.max(Math.abs(x + Math.sin(y * 2.2) * 0.05) - 0.36, y - 0.88, -0.82 + tear - y);
    let ink = Math.min(Math.abs(Math.abs(x) - 0.27) - 0.015, Math.max(Math.abs(y - 0.72) - 0.03, Math.abs(x) - 0.2), Math.max(Math.abs(y - 0.52) - 0.03, Math.abs(x) - 0.13));
    ink = Math.min(ink, seg(x, y, 0, 0.66, 0.02, 0.1) - 0.035, Math.abs(Math.hypot(x, (y - 0.1) * 0.9) - 0.13) - 0.03, seg(x, y, -0.15, -0.2, 0.15, -0.13) - 0.035, seg(x, y, 0.14, -0.13, -0.12, -0.42) - 0.035, seg(x, y, -0.12, -0.42, 0.16, -0.5) - 0.035);
    wash(fill(d, 0.03), 0.55 + 0.45 * nz(x * 3, y * 3 + 4), fill(ink, 0.02) > 0.5 ? 0.18 : 0.95 + 0.12 * nz(x * 5, y * 5));
  };
  // 21 bamboo leaf: a single pressed stroke
  p[21] = (x, y) => {
    const t = (x + 0.94) / 1.88;
    const w = 0.25 * Math.pow(cl(t * 1.6), 0.8) * Math.pow(cl(1 - t), 0.75) * 1.7;
    const Y = y + 0.16 * Math.sin(t * 3.1) - 0.08;
    const m = t > 0 && t < 1 ? fill(Math.abs(Y) - w, 0.025) : 0;
    wash(m, 0.65 + 0.35 * nz(t * 2, Y * 9), (Y > 0 ? 1.1 : 0.78) - 0.25 * Math.exp(-Y * Y * 900));
  };
  // 22 scorch: soot swept outwards by the blast
  p[22] = (x, y) => {
    const r = Math.hypot(x, y);
    const a = Math.atan2(y, x);
    const ray = nz(Math.cos(a) * 3.2 + 1, Math.sin(a) * 3.2) * 0.7 + nz(Math.cos(a) * 7, Math.sin(a) * 7 + r) * 0.3;
    const R = 0.42 + 0.56 * ray;
    put(ss(1.0, 0.35, r / R) * cl(1.15 - r * 0.7), 0.7 + 0.6 * nz(x * 3, y * 3), 0, 0);
  };
  // 23 splinter: a sliver of split wood
  p[23] = (x, y) => {
    const t = (x + 0.95) / 1.9;
    const w = 0.17 * Math.pow(cl(t * 2.4), 0.6) * Math.pow(cl(1.02 - t), 0.5) + 0.05 * (nz(t * 9, 3) - 0.5);
    const m = t > 0 && t < 1 ? fill(Math.abs(y + 0.1 * (t - 0.5)) - w, 0.03) : 0;
    wash(m, 0.6 + 0.4 * nz(t * 3, y * 8), nz(t * 2, y * 14) > 0.5 ? 1.12 : 0.7);
  };
  return p;
}

/** Seal: a brushed round-cornered frame with the glyph; `g` = glyph coverage 0..1 at (x, y). */
function seal(x: number, y: number, g: number): void {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const box = Math.hypot(Math.max(ax - 0.62, 0), Math.max(ay - 0.62, 0)) + Math.min(Math.max(ax, ay) - 0.62, 0);
  const wear = nz(x * 4 + 2, y * 4);
  const frame = fill(Math.abs(box - 0.2) - 0.04 - 0.03 * wear, 0.022);
  const inner = fill(Math.abs(box - 0.09) - 0.008, 0.014) * 0.7;
  const m = Math.max(frame, inner, ss(0.25, 0.6, g));
  put(m * cl(0.4 + wear * 0.75), 0.9 + 0.2 * wear, 0.25 * g, 0);
}

/** Pixels of the whole atlas (bottom row first, as WebGL wants it). `glyph(ch)` = coverage map of a seal glyph, or null. */
export function paintInkAtlas(glyph: (ch: string, size: number) => Float32Array | null): Uint8Array {
  noiseTable();
  const S = ATLAS_CELL;
  const W = ATLAS_COLS * S;
  const out = new Uint8Array(W * ATLAS_ROWS * S * 4);
  const list = painters();
  for (let c = 0; c < ATLAS_COLS * ATLAS_ROWS; c++) {
    const paint = list[c];
    const gl = c >= SEAL_CELL0 ? glyph(SEAL_GLYPHS[c - SEAL_CELL0] ?? '', S) : null;
    const ox = (c % ATLAS_COLS) * S;
    const oy = Math.floor(c / ATLAS_COLS) * S;
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const x = ((i + 0.5) / S) * 2 - 1;
        const y = ((j + 0.5) / S) * 2 - 1;
        if (paint) paint(x, y);
        else seal(x, y, gl ? gl[(S - 1 - j) * S + i] : 0);
        // nothing touches the cell's border (mip levels must not bleed into the neighbours)
        const guard = cl((1 - Math.max(Math.abs(x), Math.abs(y))) * 18);
        const o = ((oy + j) * W + ox + i) * 4;
        out[o] = cl(px.s * 0.8) * 255; // (stored at 0.8: facets may be brighter than the tint)
        out[o + 1] = cl(px.h) * 255;
        out[o + 2] = cl(px.b) * 255;
        out[o + 3] = cl(px.a) * guard * 255;
      }
    }
  }
  return out;
}

/** The atlas as a texture (linear data, mipmapped). */
export function buildInkAtlas(glyph: (ch: string, size: number) => Float32Array | null): THREE.DataTexture {
  const t = new THREE.DataTexture(paintInkAtlas(glyph), ATLAS_COLS * ATLAS_CELL, ATLAS_ROWS * ATLAS_CELL, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.name = 'inkAtlas';
  t.needsUpdate = true;
  return t;
}

// ── dry brush ───────────────────────────────────────────────────────────────
export const BRUSH_W = 256;
export const BRUSH_H = 64;

/** Bristle marks tiling along u (the stroke's length), v across it: R bristles, G blotches of a wash. */
export function paintBrush(): Uint8Array {
  noiseTable();
  const out = new Uint8Array(BRUSH_W * BRUSH_H * 4);
  const tau = Math.PI * 2;
  for (let j = 0; j < BRUSH_H; j++) {
    const v = j / BRUSH_H;
    // every bristle has its own load of ink
    const load = nz(v * 13, 3.3) * 0.6 + nz(v * 31, 8.1) * 0.4;
    for (let i = 0; i < BRUSH_W; i++) {
      const a = (i / BRUSH_W) * tau;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const run = nz(c * 0.9 + 4 + v * 7, s * 0.9 + 4 - v * 7);
      const grain = nz(c * 4 + 9 + v * 9, s * 4 + 9 + v * 9);
      const o = (j * BRUSH_W + i) * 4;
      out[o] = cl(load * 0.55 + run * 0.4 + grain * 0.15 - 0.05) * 255;
      out[o + 1] = cl(nz(c * 1.4 + 6, s * 1.4 + 6 + v * 1.5) * 0.7 + grain * 0.3) * 255;
      out[o + 2] = 0;
      out[o + 3] = 255;
    }
  }
  return out;
}

let brush: THREE.DataTexture | null = null;

/** Shared tiling dry-brush texture (rings, slashes, shells, pillars, beams). */
export function brushTexture(): THREE.DataTexture {
  if (brush) return brush;
  brush = new THREE.DataTexture(paintBrush(), BRUSH_W, BRUSH_H, THREE.RGBAFormat);
  brush.wrapS = THREE.RepeatWrapping;
  brush.wrapT = THREE.ClampToEdgeWrapping;
  brush.magFilter = THREE.LinearFilter;
  brush.minFilter = THREE.LinearFilter;
  brush.name = 'dryBrush';
  brush.needsUpdate = true;
  return brush;
}

/** Renderer teardown: free the GPU copy (and the old context with it); the painted pixels stay for the next match. */
export function releaseBrushTexture(): void {
  brush?.dispose();
}
