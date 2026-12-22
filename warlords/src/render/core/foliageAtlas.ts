// The painted leaf atlas: every sprig, needle fan, willow strand and strip of
// bark of the vegetation, brushed stroke by stroke into ONE texture at load
// (plain arrays, no canvas and no file: the single-file build and the unit
// tests get the same one). Pure and deterministic.
//
// Channels are paint data, not colours — the species' pigment comes from the
// instance tint (core/foliageMaterial.ts):
//   r  value of the stroke (ink-dark underside … lit front leaf)
//   g  warmth (0: cool back leaf, 1: young leaf in the sun)
//   b  how much light the leaf lets through from behind
//   a  coverage; the mip chain keeps each cell's covered share at the alpha
//      test, so a far tree neither thins out nor clots into a card
import * as THREE from 'three';
import { fbm2, makeRand, valueNoise2 } from './noise';

export const FOLIAGE_ATLAS_SIZE = 1024;
/** alpha test of every foliage material */
export const FOLIAGE_ALPHA_TEST = 0.5;

export interface AtlasCell {
  /** texels, origin at the bottom left (v up) */
  x: number;
  y: number;
  w: number;
  h: number;
}

const cell = (x: number, y: number, w: number, h: number): AtlasCell => ({ x, y, w, h });

export const FOLIAGE_CELLS = {
  /** broadleaf boughs (槐, 枫, 花树) */
  broadA: cell(0, 512, 512, 512),
  broadB: cell(512, 768, 256, 256),
  /** the same bough in flower (petal clusters on bare twigs): blossom trees swap it in */
  blossom: cell(512, 512, 256, 256),
  /** bamboo sprays (个字 / 介字 strokes) */
  bambooA: cell(768, 768, 256, 256),
  bambooB: cell(768, 512, 256, 256),
  /** flat pads of needle fans (迎客松) */
  pineA: cell(0, 256, 512, 256),
  pineB: cell(0, 0, 512, 256),
  /** hanging willow curtains */
  willowA: cell(512, 0, 192, 512),
  willowB: cell(704, 0, 192, 512),
  bark: cell(896, 256, 128, 256),
  culm: cell(896, 0, 64, 256),
} as const;
export type FoliageCellName = keyof typeof FOLIAGE_CELLS;

const PROFILE_N = 128;
const profiles = new Map<number, Float32Array>();
/** Half-width of a leaf along its length (0 stem … 1 tip), widest (1) at `belly`. */
function leafProfile(belly: number): Float32Array {
  let p = profiles.get(belly);
  if (!p) {
    const e = Math.log(0.5) / Math.log(belly);
    p = Float32Array.from({ length: PROFILE_N + 1 }, (_, i) => Math.sin(Math.PI * Math.pow(i / PROFILE_N, e)));
    profiles.set(belly, p);
  }
  return p;
}

/** One painted cell: float rgba, premultiplication-free. */
class Brush {
  readonly px: Float32Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Float32Array(w * h * 4);
  }

  /** Lay one stroke of paint over a pixel. */
  private dab(i: number, cov: number, r: number, g: number, b: number): void {
    const p = this.px;
    const a0 = p[i + 3];
    const a1 = cov + a0 * (1 - cov);
    if (a1 <= 0) return;
    const k = cov / a1;
    p[i] += (r - p[i]) * k;
    p[i + 1] += (g - p[i + 1]) * k;
    p[i + 2] += (b - p[i + 2]) * k;
    p[i + 3] = a1;
  }

  /**
   * A leaf from (x, y) along `ang`: `len` long, `wid` half wide at its widest,
   * two-toned about the midrib with a fine ink contour. `belly` is where it is
   * widest (0 stem … 1 tip), `bend` curves it (radians over its length).
   */
  leaf(x: number, y: number, ang: number, len: number, wid: number, val: number, warm: number, thin: number, belly = 0.42, bend = 0): void {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const reach = len + 2;
    const m = 2;
    const pad = wid + Math.abs(bend) * len * 0.5 + m;
    const ex = x + dx * reach;
    const ey = y + dy * reach;
    const x0 = Math.max(m, Math.floor(Math.min(x, ex) - pad));
    const x1 = Math.min(this.w - 1 - m, Math.ceil(Math.max(x, ex) + pad));
    const y0 = Math.max(m, Math.floor(Math.min(y, ey) - pad));
    const y1 = Math.min(this.h - 1 - m, Math.ceil(Math.max(y, ey) + pad));
    const prof = leafProfile(belly);
    const wMax = wid + 0.5;
    const arc = bend * len * 0.5;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const px = i + 0.5 - x;
        const py = j + 0.5 - y;
        const u = (px * dx + py * dy) / len;
        if (u < -0.02 || u > 1.02) continue;
        const uc = Math.min(1, Math.max(0, u));
        const v = -px * dy + py * dx - arc * uc * uc;
        if (v > wMax || v < -wMax) continue;
        const half = wid * prof[(uc * PROFILE_N) | 0];
        const d = half - Math.abs(v);
        const cov = Math.min(1, Math.max(0, d + 0.5));
        if (cov <= 0) continue;
        // hand-painted: one half of the blade in shade, a light midrib, darker at the stem and on the contour
        let s = val * (0.8 + 0.24 * uc) * (v > 0 ? 1.07 : 0.88);
        if (wid > 4 && Math.abs(v) < 0.8) s += 0.1 * val;
        if (d < 1.4 && wid > 3) s *= 0.72;
        this.dab((j * this.w + i) * 4, cov, s, warm, thin);
      }
    }
  }

  /** A tapering stroke along a quadratic curve (twigs, stems). */
  twig(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, r0: number, r1: number, val: number): void {
    const n = Math.ceil(Math.hypot(cx - ax, cy - ay) / 2) + 1;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const q = 1 - t;
      const x = q * q * ax + 2 * q * t * bx + t * t * cx;
      const y = q * q * ay + 2 * q * t * by + t * t * cy;
      const r = r0 + (r1 - r0) * t;
      for (let j = Math.max(2, Math.floor(y - r - 1)); j <= Math.min(this.h - 3, Math.ceil(y + r + 1)); j++) {
        for (let i = Math.max(2, Math.floor(x - r - 1)); i <= Math.min(this.w - 3, Math.ceil(x + r + 1)); i++) {
          const d = r - Math.hypot(i + 0.5 - x, j + 0.5 - y);
          const cov = Math.min(1, Math.max(0, d + 0.5));
          if (cov > 0) this.dab((j * this.w + i) * 4, cov, val, 0.5, 0);
        }
      }
    }
  }

  /** Cover the whole cell (bark, culms). */
  fill(f: (u: number, v: number) => number): void {
    for (let j = 0; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        const o = (j * this.w + i) * 4;
        this.px[o] = f((i + 0.5) / this.w, (j + 0.5) / this.h);
        this.px[o + 1] = 0.5;
        this.px[o + 2] = 0;
        this.px[o + 3] = 1;
      }
    }
  }
}

/** A bough of broad leaves: tufts at several depths, each radiating from its twig, ragged at the rim. */
function paintBough(b: Brush, seed: number, tufts: number, leafLen: number, perTuft: number, fullness: number): void {
  const rand = makeRand(seed);
  const S = b.w;
  const c = S / 2;
  const spots: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < tufts; i++) {
    // sunflower spread, pulled into a loose, slightly flattened mass
    const t = Math.sqrt((i + 0.35) / tufts);
    const a = i * 2.39996 + seed;
    const r = t * S * fullness * (0.86 + rand() * 0.24);
    spots.push({ x: c + Math.cos(a) * r, y: c + Math.sin(a) * r * 0.86, z: rand() * 0.75 + (1 - t) * 0.25 });
  }
  // a few twigs behind the leaves
  for (let i = 1; i < spots.length; i += 2) {
    const p = spots[i];
    b.twig(c, c - S * 0.1, (c + p.x) / 2, (c + p.y) / 2 + S * 0.04, p.x, p.y, S * 0.008, S * 0.004, 0.3);
  }
  spots.sort((p, q) => p.z - q.z);
  spots.forEach((p, k) => {
    const depth = k / (spots.length - 1); // 0 back … 1 front
    const n = perTuft + Math.floor(rand() * 4);
    const out = Math.atan2(p.y - c, p.x - c);
    const far = Math.min(1, Math.hypot(p.x - c, p.y - c) / (S * fullness));
    const leaves: { a: number; l: number; o: number }[] = [];
    for (let i = 0; i < n; i++) {
      const spread = (i / n) * Math.PI * 2 + rand() * 0.7;
      // rim tufts lean outwards, all of them hang a little
      let a = spread;
      if (far > 0.55 && Math.cos(a - out) < -0.15) a = out + (rand() - 0.5) * 2.4;
      leaves.push({ a, l: leafLen * (0.72 + rand() * 0.5), o: rand() });
    }
    leaves.sort((x, y) => x.o - y.o);
    for (const lf of leaves) {
      const up = 0.5 + 0.5 * Math.sin(lf.a);
      const height = (p.y - c) / S + 0.5;
      const val = 0.36 + 0.34 * depth + 0.16 * up * (0.4 + 0.6 * depth) + 0.12 * height + (rand() - 0.5) * 0.1;
      const warm = 0.12 + 0.5 * depth + 0.25 * height + (rand() - 0.5) * 0.25;
      const st = leafLen * 0.16;
      b.leaf(p.x + Math.cos(lf.a) * st, p.y + Math.sin(lf.a) * st, lf.a - 0.12, lf.l, lf.l * (0.21 + rand() * 0.05), val, Math.min(1, Math.max(0, warm)), 0.35 + 0.65 * depth, 0.44, (rand() - 0.5) * 0.7);
    }
  });
}

/** A flowering bough: five-petalled blooms crowding dark twigs, buds at the rim. */
function paintBlossom(b: Brush, seed: number, n: number): void {
  const rand = makeRand(seed);
  const S = b.w;
  const c = S / 2;
  const blooms: { x: number; y: number; r: number; d: number }[] = [];
  for (let i = 0; i < n * 3; i++) {
    const t = Math.sqrt((i + 0.4) / (n * 3));
    const a = i * 2.39996;
    const r = t * S * 0.42 * (0.84 + rand() * 0.24);
    blooms.push({ x: c + Math.cos(a) * r, y: c + Math.sin(a) * r * 0.9, r: S * (0.031 + 0.021 * rand()) * (1.15 - 0.35 * t), d: rand() });
  }
  for (let i = 4; i < blooms.length; i += 6) {
    const p = blooms[i];
    b.twig(c, c - S * 0.12, (c + p.x) / 2, (c + p.y) / 2 + S * 0.05, p.x, p.y, S * 0.009, S * 0.004, 0.14);
  }
  blooms.sort((p, q) => p.d - q.d);
  for (const f of blooms) {
    const a0 = rand() * 6.28;
    const val = 0.62 + 0.26 * f.d + 0.12 * ((f.y - c) / S + 0.5);
    for (let k = 0; k < 5; k++) {
      const a = a0 + (k * Math.PI * 2) / 5;
      b.leaf(f.x, f.y, a, f.r * 1.15, f.r * 0.44, val + 0.05 * Math.sin(a), 0.35 + 0.5 * f.d, 0.6 + 0.4 * f.d, 0.62);
    }
    b.leaf(f.x - f.r * 0.2, f.y, 0, f.r * 0.4, f.r * 0.2, 0.34, 0.9, 0.2, 0.5);
  }
}

/** 迎客松: a flat cloud of needle fans on a dark bough, spiky above, level below. */
function paintPinePad(b: Brush, seed: number, fans: number): void {
  const rand = makeRand(seed);
  const { w, h } = b;
  const base = h * 0.3;
  const spots: { x: number; y: number; r: number; d: number }[] = [];
  for (let i = 0; i < fans; i++) {
    const row = i % 3; // back row high, front row low
    const t = (Math.floor(i / 3) + 0.5 + (rand() - 0.5) * 0.7 + row * 0.33) / Math.ceil(fans / 3);
    const x = w * (0.13 + 0.74 * Math.min(1.02, Math.max(-0.02, t)));
    const dome = Math.sqrt(Math.max(0, 1 - Math.pow((x / w - 0.5) / 0.46, 2)));
    const y = base + h * (0.02 + [0.36, 0.2, 0.03][row] * dome + (rand() - 0.5) * 0.05);
    spots.push({ x, y, r: h * (0.19 + 0.06 * dome + rand() * 0.04), d: row / 2 });
  }
  spots.sort((p, q) => p.d - q.d || q.y - p.y);
  for (const p of spots) {
    const n = 26;
    // dark heart of the fan first, light needles over it
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const t = (i + rand() * 0.8) / n;
        const a = -0.32 + t * (Math.PI + 0.64);
        const side = Math.abs(Math.cos(a));
        const len = p.r * (pass ? 0.98 : 0.82) * (0.8 + rand() * 0.3) * (Math.sin(a) < 0 ? 0.6 : 1);
        const up = Math.max(0, Math.sin(a));
        const val = pass ? 0.42 + 0.4 * up * (0.55 + 0.45 * (1 - p.d)) + 0.08 * (p.y / h) + rand() * 0.08 : 0.24 + 0.1 * up;
        b.leaf(p.x, p.y, a, len, h * (pass ? 0.0085 : 0.013), val, 0.15 + 0.6 * up * pass, 0.25 + 0.5 * pass, 0.4, (rand() - 0.5) * 0.25 - side * 0.05);
      }
    }
  }
}

/** Ink-bamboo sprays: fine twigs from the culm, each node a fan of three to five hanging blades (个 / 介). */
function paintBambooSpray(b: Brush, seed: number, nodes: number): void {
  const rand = makeRand(seed);
  const S = b.w;
  const twigs = [
    { x: S * 0.2, y: S * 0.66, mx: S * 0.48, my: S * 0.98, ex: S * 0.76, ey: S * 0.68 },
    { x: S * 0.24, y: S * 0.52, mx: S * 0.42, my: S * 0.66, ex: S * 0.62, ey: S * 0.48 },
  ];
  const blades: { x: number; y: number; a: number; l: number; d: number }[] = [];
  twigs.forEach((t, ti) => {
    b.twig(t.x, t.y, t.mx, t.my, t.ex, t.ey, S * 0.007, S * 0.003, 0.42);
    const n = nodes - ti;
    for (let k = 0; k < n; k++) {
      const u = (k + 0.7) / (n - 0.3);
      const q = 1 - u;
      const x = q * q * t.x + 2 * q * u * t.mx + u * u * t.ex;
      const y = q * q * t.y + 2 * q * u * t.my + u * u * t.ey;
      const m = 3 + Math.floor(rand() * 3);
      const lean = (u - 0.45) * 0.7;
      for (let i = 0; i < m; i++) {
        const a = -Math.PI / 2 + lean + ((i + 0.5) / m - 0.5) * 1.9 + (rand() - 0.5) * 0.22;
        const mid = 1 - Math.abs((i + 0.5) / m - 0.5) * 0.9;
        blades.push({ x, y, a, l: S * (0.27 + 0.13 * mid + rand() * 0.05), d: rand() });
      }
    }
  });
  blades.sort((p, q) => p.d - q.d);
  for (const l of blades) {
    const val = 0.42 + 0.42 * l.d + (rand() - 0.5) * 0.08;
    b.leaf(l.x, l.y, l.a, l.l, l.l * 0.088, val, 0.15 + 0.7 * l.d, 0.45 + 0.55 * l.d, 0.3, (rand() - 0.5) * 0.5);
  }
}

/** Willow: long whips falling from the top edge, narrow leaves hanging along them. */
function paintWillow(b: Brush, seed: number, whips: number): void {
  const rand = makeRand(seed);
  const { w, h } = b;
  const list = Array.from({ length: whips }, (_, i) => ({ x: w * (0.14 + (0.72 * (i + 0.5)) / whips) + (rand() - 0.5) * w * 0.08, len: h * (0.6 + rand() * 0.36), sway: (rand() - 0.5) * w * 0.16, d: rand() }));
  list.sort((p, q) => p.d - q.d);
  for (const s of list) {
    const top = h - 3;
    const at = (t: number): [number, number] => [s.x + Math.sin(t * 2.4) * s.sway, top - t * s.len];
    b.twig(...at(0), ...at(0.5), ...at(1), 1.3, 0.8, 0.42);
    const n = Math.floor(s.len / 13);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const [x, y] = at(t);
      for (const side of [-1, 1]) {
        if (rand() < 0.18) continue;
        const a = -Math.PI / 2 + side * (0.16 + rand() * rand() * 0.75);
        const len = w * (0.15 + 0.1 * rand()) * (1 - 0.35 * t);
        const val = 0.42 + 0.34 * s.d + 0.12 * (1 - t) + (rand() - 0.5) * 0.12;
        b.leaf(x, y - rand() * 6, a, len, w * 0.0135, val, 0.25 + 0.55 * s.d + 0.15 * t, 0.5 + 0.5 * s.d, 0.35, side * -0.35);
      }
    }
  }
}

function paintBark(u: number, v: number): number {
  // furrowed bark: long broken ridges winding up the trunk, ink in the cracks
  const warp = (valueNoise2(u * 3, v * 5) - 0.5) * 0.35;
  const s = Math.abs(((u * 5 + warp * 3 + fbm2(u * 9, v * 4, 2) * 0.9) % 1) - 0.5) * 2;
  const crack = Math.min(1, Math.max(0, (s - 0.1) / 0.35));
  const knot = fbm2(u * 14 + 3, v * 9, 3);
  return (0.34 + 0.4 * crack) * (0.72 + 0.56 * knot);
}

function paintCulm(u: number, v: number): number {
  const k = (v * 9) % 1; // nine joints per image
  const ring = Math.exp(-Math.pow((k - 0.07) / 0.045, 2));
  const bloom = Math.exp(-Math.pow((k - 0.2) / 0.07, 2)); // pale waxy band under the joint
  return 0.6 + 0.1 * Math.sin(u * Math.PI) - 0.36 * ring + 0.22 * bloom - 0.1 * k + (valueNoise2(u * 6, v * 60) - 0.5) * 0.08;
}

const PAINT: Record<FoliageCellName, (b: Brush) => void> = {
  broadA: (b) => paintBough(b, 5, 50, 39, 9, 0.42),
  broadB: (b) => paintBough(b, 11, 25, 26, 8, 0.4),
  blossom: (b) => paintBlossom(b, 23, 42),
  bambooA: (b) => paintBambooSpray(b, 3, 5),
  bambooB: (b) => paintBambooSpray(b, 8, 4),
  pineA: (b) => paintPinePad(b, 4, 21),
  pineB: (b) => paintPinePad(b, 9, 15),
  willowA: (b) => paintWillow(b, 6, 9),
  willowB: (b) => paintWillow(b, 14, 7),
  bark: (b) => b.fill(paintBark),
  culm: (b) => b.fill(paintCulm),
};

export interface FoliageLevel {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Alpha (0–255) that the share `want` of a cell's texels reaches, by histogram. */
function alphaAtShare(px: Float32Array, W: number, c: AtlasCell, want: number): number {
  const hist = new Uint32Array(256);
  for (let j = c.y; j < c.y + c.h; j++) for (let i = c.x; i < c.x + c.w; i++) hist[Math.min(255, Math.round(px[(j * W + i) * 4 + 3] * 255))]++;
  const goal = want * c.w * c.h;
  let n = 0;
  for (let a = 255; a > 0; a--) {
    n += hist[a];
    if (n >= goal) return a;
  }
  return 1;
}

/** Share of a cell's texels that pass the alpha test. */
function covered(px: Float32Array, W: number, c: AtlasCell): number {
  let n = 0;
  for (let j = c.y; j < c.y + c.h; j++) for (let i = c.x; i < c.x + c.w; i++) if (px[(j * W + i) * 4 + 3] >= FOLIAGE_ALPHA_TEST) n++;
  return n / (c.w * c.h);
}

let cache: FoliageLevel[] | null = null;

/** The painted atlas with its mip chain (level 0 = FOLIAGE_ATLAS_SIZE²). Painted once per page. */
export function foliageAtlasLevels(): FoliageLevel[] {
  if (cache) return cache;
  const N = FOLIAGE_ATLAS_SIZE;
  let px = new Float32Array(N * N * 4);
  const names = Object.keys(FOLIAGE_CELLS) as FoliageCellName[];
  const share = new Map<FoliageCellName, number>();
  for (const name of names) {
    const c = FOLIAGE_CELLS[name];
    const b = new Brush(c.w, c.h);
    PAINT[name](b);
    // empty texels take the cell's mean paint, so no dark fringe creeps in with filtering
    const src = b.px;
    let mr = 0;
    let mg = 0;
    let mb = 0;
    let wsum = 1e-6;
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      mr += src[i] * a;
      mg += src[i + 1] * a;
      mb += src[i + 2] * a;
      wsum += a;
    }
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] > 0) continue;
      src[i] = mr / wsum;
      src[i + 1] = mg / wsum;
      src[i + 2] = mb / wsum;
    }
    for (let j = 0; j < c.h; j++) px.set(src.subarray(j * c.w * 4, (j + 1) * c.w * 4), ((c.y + j) * N + c.x) * 4);
    share.set(name, covered(px, N, c));
  }
  const out: FoliageLevel[] = [];
  let W = N;
  for (;;) {
    const div = N / W;
    const data = new Uint8Array(W * W * 4);
    for (let i = 0; i < data.length; i++) {
      const v = px[i] * 255 + 0.5;
      data[i] = v > 255 ? 255 : v;
    }
    // alpha scaled per cell so its covered share survives the filtering
    if (div > 1) {
      for (const name of names) {
        const f = FOLIAGE_CELLS[name];
        const c = { x: f.x / div, y: f.y / div, w: f.w / div, h: f.h / div };
        if (c.w < 4 || c.h < 4) continue;
        const want = share.get(name)!;
        if (want > 0.995) continue;
        const k = Math.min(6, (FOLIAGE_ALPHA_TEST * 255 + 0.5) / alphaAtShare(px, W, c, want));
        for (let j = c.y; j < c.y + c.h; j++) for (let i = c.x; i < c.x + c.w; i++) data[(j * W + i) * 4 + 3] = Math.min(255, Math.round(px[(j * W + i) * 4 + 3] * k * 255));
      }
    }
    out.push({ data, width: W, height: W });
    if (W === 1) break;
    const H = W / 2;
    const next = new Float32Array(H * H * 4);
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < H; i++) {
        const o = (j * H + i) * 4;
        const p = (j * 2 * W + i * 2) * 4;
        const q = p + W * 4;
        const a0 = px[p + 3];
        const a1 = px[p + 7];
        const a2 = px[q + 3];
        const a3 = px[q + 7];
        const a = a0 + a1 + a2 + a3;
        // paint is weighted by its coverage (evenly where there is none)
        const e = a > 1e-4 ? 0 : 0.25;
        const n = a > 1e-4 ? 1 / a : 0;
        const w0 = a0 * n + e;
        const w1 = a1 * n + e;
        const w2 = a2 * n + e;
        const w3 = a3 * n + e;
        next[o] = px[p] * w0 + px[p + 4] * w1 + px[q] * w2 + px[q + 4] * w3;
        next[o + 1] = px[p + 1] * w0 + px[p + 5] * w1 + px[q + 1] * w2 + px[q + 5] * w3;
        next[o + 2] = px[p + 2] * w0 + px[p + 6] * w1 + px[q + 2] * w2 + px[q + 6] * w3;
        next[o + 3] = a / 4;
      }
    }
    px = next;
    W = H;
  }
  cache = out;
  return out;
}

/** GPU texture of the atlas (`skip` drops that many of the finest levels: 1 on phones). */
export function makeFoliageTexture(skip = 0): THREE.DataTexture {
  const levels = foliageAtlasLevels().slice(skip);
  const t = new THREE.DataTexture(levels[0].data, levels[0].width, levels[0].height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = 'foliageAtlas';
  t.mipmaps = levels as unknown as THREE.DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}
