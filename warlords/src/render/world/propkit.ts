// Shared context + small building blocks for prop builders.
import * as THREE from 'three';
import type { MapData, MapProp } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { GeoBuilder, PRIM, col, lowBuildDetail, mixCol, shade, trs, type ColorLike } from '../core/geo';
import { hashString, makeRand } from '../core/noise';
import type { CamOccluderSink } from '../camera/camOccluders';
import { ARCH } from '../palette';
import { SURF, packSurf, type SurfId } from '../core/structureMaterial';

export interface PropCtx {
  /** opaque builder, already pushed into the prop's local frame (origin at x, y, z; rotated by rot) */
  b: GeoBuilder;
  /** double-sided builder (cloth, sails, paper), same frame */
  cloth: GeoBuilder;
  /** unlit glow builder (lanterns, embers), same frame */
  glow: GeoBuilder;
  p: MapProp;
  map: MapData;
  rand: () => number;
  /** terrain height at a prop-local point, relative to p.y */
  groundAt(lx: number, lz: number): number;
  /** world position of a local point */
  toWorld(lx: number, ly: number, lz: number): THREE.Vector3;
  /** camera-only occluder boxes (roof shells, under dock decks); null when not collected */
  occ: CamOccluderSink | null;
  /** extra solid boxes (cx, cy, cz, hx, hy, hz; prop-local) the baked occlusion should see besides the prop's colliders */
  ao: number[];
}

/**
 * hipRoof options every building roof should pass: the shell goes into the
 * double-sided builder (a camera that ends up inside it sees a lit ceiling, not
 * a black / see-through face) and its volume is registered as a camera occluder.
 */
export function roofExtras(c: PropCtx): { shell: GeoBuilder; occ: CamOccluderSink | null; ao: number[] } {
  return { shell: c.cloth, occ: c.occ, ao: c.ao };
}

export function makePropCtx(
  b: GeoBuilder,
  cloth: GeoBuilder,
  glow: GeoBuilder,
  p: MapProp,
  map: MapData,
  occ: CamOccluderSink | null = null,
): PropCtx {
  const c = Math.cos(p.rot);
  const s = Math.sin(p.rot);
  const seed = hashString(`${p.type}|${p.x.toFixed(2)}|${p.z.toFixed(2)}`);
  return {
    b,
    cloth,
    glow,
    p,
    map,
    rand: makeRand(seed),
    occ,
    ao: [],
    groundAt(lx, lz) {
      const wx = p.x + lx * c + lz * s;
      const wz = p.z - lx * s + lz * c;
      return terrainHeight(map, wx, wz) - p.y;
    },
    toWorld(lx, ly, lz) {
      return new THREE.Vector3(p.x + lx * c + lz * s, p.y + ly, p.z - lx * s + lz * c);
    },
  };
}

export const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/**
 * Surface (texture layer) of the geometry added to the opaque builder from now
 * on — AI-art mode projects that structure texture onto it; the procedural
 * look ignores it. `yawOffset` turns horizontal-face mapping (deck planks,
 * paving courses) relative to the prop's local X axis.
 */
export function surf(c: PropCtx, id: SurfId, yawOffset = 0): void {
  c.b.extra = packSurf(id, c.p.rot + yawOffset);
}

/** Run `fn` with plain (untextured) surfaces on `b`, then restore the previous surface. */
export function plain<T>(b: GeoBuilder, fn: () => T): T {
  const prev = b.extra;
  b.extra = SURF.plain;
  try {
    return fn();
  } finally {
    b.extra = prev;
  }
}

export { SURF };

/** Axis-aligned local box given min/max corners. */
export function boxMM(b: GeoBuilder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: ColorLike): void {
  b.boxAt((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), color);
}

/** Run `fn` with another surface on `b`, then restore the previous one. */
export function withSurf<T>(b: GeoBuilder, extra: number, fn: () => T): T {
  const prev = b.extra;
  b.extra = extra;
  try {
    return fn();
  } finally {
    b.extra = prev;
  }
}
const LACQUER = packSurf(SURF.lacquer);

/** Deterministic 0..1 noise of a local position (paint wear per vertex; cheap, no state). */
export function wearNoise(x: number, y: number, z: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

const _q = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];

/** Flat rectangle in a plane of constant z, facing ±Z; the top edge may take another colour. */
export function panel(b: GeoBuilder, x0: number, y0: number, x1: number, y1: number, z: number, color: ColorLike, facing = -1, topColor: ColorLike = color): void {
  const lo = col(color);
  const hi = col(topColor);
  if (facing < 0) b.quadC(x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z, lo, lo, hi, hi);
  else b.quadC(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, lo, lo, hi, hi);
}

/**
 * A board standing proud of a wall plane at z (thickness t towards `facing`):
 * front and its two long edges only — the wall hides the rest. 6 triangles.
 */
export function strip(b: GeoBuilder, x0: number, y0: number, x1: number, y1: number, z: number, t: number, color: ColorLike, facing = -1): void {
  const c = col(color);
  const f = z + facing * t;
  panel(b, x0, y0, x1, y1, f, c, facing);
  const e = facing < 0 ? 1 : 0;
  if (y1 - y0 > x1 - x0) {
    // upright: left and right edges
    const [a, d] = e ? [f, z] : [z, f];
    b.quadC(x0, y0, a, x0, y0, d, x0, y1, d, x0, y1, a, c, c, c, c);
    b.quadC(x1, y0, d, x1, y0, a, x1, y1, a, x1, y1, d, c, c, c, c);
  } else {
    // lying: top and bottom edges
    const [a, d] = e ? [z, f] : [f, z];
    b.quadC(x0, y1, a, x1, y1, a, x1, y1, d, x0, y1, d, c, c, c, c);
    b.quadC(x0, y0, d, x1, y0, d, x1, y0, a, x0, y0, a, c, c, c, c);
  }
}

/** Heights of the vertex rows of a wall: close together at its foot and under its eave, where the shade changes. */
export function wallRows(y0: number, y1: number, foot = true, head = true): number[] {
  const h = y1 - y0;
  if (lowBuildDetail()) return h > 1.6 && foot ? [y0, y0 + Math.min(0.9, h * 0.3), y1] : [y0, y1];
  const out = [y0];
  if (foot && h > 1.2) out.push(y0 + Math.min(0.4, h * 0.2));
  if (foot && h > 2.6) out.push(y0 + Math.min(1.3, h * 0.45));
  if (head && h > 1.8) out.push(y1 - Math.min(1.0, h * 0.3));
  if (head && h > 1.2) out.push(y1 - Math.min(0.3, h * 0.15));
  out.push(y1);
  return out;
}

/**
 * Upright wall face from (x0, z0) to (x1, z1) (its front is on the right-hand
 * side of that walk seen from above… the normal is t × up), as a vertex grid:
 * rows at `ys`, columns every `seg` metres, paint wear per vertex.
 */
export function wallFace(b: GeoBuilder, x0: number, z0: number, x1: number, z1: number, ys: readonly number[], color: ColorLike, seg = 3, wear = 0.08, topColor: ColorLike = color): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = lowBuildDetail() ? Math.max(1, Math.round(len / (seg * 2.5))) : Math.max(1, Math.round(len / seg));
  const c0 = col(color);
  const c1 = col(topColor);
  const rows = ys.length - 1;
  const span = Math.max(1e-6, ys[rows] - ys[0]);
  const at = (out: THREE.Color, i: number, j: number): THREE.Color => {
    out.copy(c0);
    if (c1 !== c0) out.lerp(c1, (ys[j] - ys[0]) / span);
    return out.multiplyScalar(1 - wear + 2 * wear * wearNoise(x0 + i * 1.7, ys[j] * 3.1, z0 + i * 0.9));
  };
  for (let i = 0; i < n; i++) {
    const ax = x0 + ((x1 - x0) * i) / n;
    const az = z0 + ((z1 - z0) * i) / n;
    const bx = x0 + ((x1 - x0) * (i + 1)) / n;
    const bz = z0 + ((z1 - z0) * (i + 1)) / n;
    for (let j = 0; j < rows; j++) {
      b.quadC(ax, ys[j], az, bx, ys[j], bz, bx, ys[j + 1], bz, ax, ys[j + 1], az, at(_q[0], i, j), at(_q[1], i + 1, j), at(_q[2], i + 1, j + 1), at(_q[3], i, j + 1));
    }
  }
}

/** The four upright faces of a local box as wall grids (no top, no bottom). */
export function boxWalls(b: GeoBuilder, x0: number, z0: number, x1: number, z1: number, ys: readonly number[], color: ColorLike, seg = 3, wear = 0.08, topColor: ColorLike = color): void {
  wallFace(b, x1, z0, x0, z0, ys, color, seg, wear, topColor); // −Z
  wallFace(b, x0, z0, x0, z1, ys, color, seg, wear, topColor); // −X
  wallFace(b, x0, z1, x1, z1, ys, color, seg, wear, topColor); // +Z
  wallFace(b, x1, z1, x1, z0, ys, color, seg, wear, topColor); // +X
}

/** Horizontal rectangle at height y as a vertex grid, facing up (or down). */
export function floorFace(b: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y: number, color: ColorLike, seg = 3, up = true, wear = 0.05): void {
  const k = lowBuildDetail() ? 2.5 : 1;
  const nx = Math.max(1, Math.round((x1 - x0) / (seg * k)));
  const nz = Math.max(1, Math.round((z1 - z0) / (seg * k)));
  const c = col(color);
  const at = (out: THREE.Color, i: number, j: number): THREE.Color => out.copy(c).multiplyScalar(1 - wear + 2 * wear * wearNoise(i * 1.3 + x0, y, j * 2.1 + z0));
  for (let i = 0; i < nx; i++) {
    const ax = x0 + ((x1 - x0) * i) / nx;
    const bx = x0 + ((x1 - x0) * (i + 1)) / nx;
    for (let j = 0; j < nz; j++) {
      const az = z0 + ((z1 - z0) * j) / nz;
      const bz = z0 + ((z1 - z0) * (j + 1)) / nz;
      if (up) b.quadC(ax, y, bz, bx, y, bz, bx, y, az, ax, y, az, at(_q[0], i, j + 1), at(_q[1], i + 1, j + 1), at(_q[2], i + 1, j), at(_q[3], i, j));
      else b.quadC(ax, y, az, bx, y, az, bx, y, bz, ax, y, bz, at(_q[0], i, j), at(_q[1], i + 1, j), at(_q[2], i + 1, j + 1), at(_q[3], i, j + 1));
    }
  }
}

/** Run `fn` in a sub-frame of the prop pushed on both the solid and the glow builder. */
export function inFrame(c: PropCtx, m: THREE.Matrix4, fn: () => void): void {
  c.b.push(m);
  c.glow.push(m);
  try {
    fn();
  } finally {
    c.b.pop();
    c.glow.pop();
  }
}

/** Red lacquered column on a stone drum, with a painted neck and a bracket (斗拱) cap. */
export function pillar(b: GeoBuilder, x: number, y0: number, z: number, r: number, h: number, color: ColorLike = ARCH.lacquer): void {
  plain(b, () => {
    b.cylAt(x, y0, z, r * 1.42, 0.16, ARCH.stoneLight, 8, 0.86);
    b.extra = LACQUER;
    const y1 = y0 + 0.14;
    const top = y0 + h - 0.24;
    const neck = lowBuildDetail() ? 0 : 0.5;
    const foot = Math.min(0.7, h * 0.25);
    const c = col(color);
    b.add(PRIM.cylSmooth(8), trs(x, y1 + foot / 2, z, 0, 0, 0, r, foot, r), shade(c, 0.86));
    b.add(PRIM.cylSmooth(8), trs(x, (y1 + foot + top - neck) / 2, z, 0, 0, 0, r, top - neck - y1 - foot, r), c);
    if (neck) {
      b.add(PRIM.cylSmooth(8), trs(x, top - neck + 0.03, z, 0, 0, 0, r * 1.04, 0.06, r * 1.04), ARCH.gold);
      b.add(PRIM.cylSmooth(8), trs(x, top - 0.25 + 0.04, z, 0, 0, 0, r * 1.02, 0.4, r * 1.02), ARCH.malachite);
    }
    b.extra = SURF.plain;
    b.boxAt(x, y0 + h - 0.3, z, r * 2.2, 0.14, r * 2.2, ARCH.azurite);
    b.boxAt(x, y0 + h - 0.12, z, r * 2.7, 0.24, r * 2.7, ARCH.malachite);
  });
}

/** Lamp-lit paper: a banked amber, brightest low down where the lamp stands. */
const LIT_LO = mixCol(ARCH.paperLit, '#3a1808', 0.5);
const LIT_HI = mixCol(ARCH.paperLit, '#2a1208', 0.8);

/**
 * Lattice window / door panel on a wall plane facing −Z (local), centred at (x, y),
 * front plane at z. Positive `facing` flips it to face +Z. With `glow` the paper
 * is lamp-lit from inside (unlit builder in the same frame).
 */
export function lattice(b: GeoBuilder, x: number, y: number, z: number, w: number, h: number, frame: ColorLike, facing = -1, paper: ColorLike = ARCH.paperDim, glow: GeoBuilder | null = null, pitch = 0.28): void {
  plain(b, () => {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y0 = y - h / 2;
    const y1 = y + h / 2;
    const zp = z + facing * 0.012;
    if (glow) panel(glow, x0, y0, x1, y1, zp, LIT_LO, facing, LIT_HI);
    else panel(b, x0, y0, x1, y1, zp, paper, facing, shade(paper, 0.72));
    const fc = col(frame);
    const t = 0.07;
    if (lowBuildDetail()) {
      // (low detail: a frame board behind the paper and a cross, no grid bars)
      panel(b, x0 - t, y0 - t, x1 + t, y1 + t, z + facing * 0.006, fc, facing);
      panel(b, x0, y - t / 2, x1, y + t / 2, z + facing * 0.03, fc, facing);
      panel(b, x - t / 2, y0, x + t / 2, y1, z + facing * 0.03, fc, facing);
      return;
    }
    strip(b, x0 - t, y1, x1 + t, y1 + t, z, 0.055, fc, facing);
    strip(b, x0 - t, y0 - t, x1 + t, y0, z, 0.075, fc, facing);
    strip(b, x0 - t, y0, x0, y1, z, 0.055, fc, facing);
    strip(b, x1, y0, x1 + t, y1, z, 0.055, fc, facing);
    const nx = Math.max(2, Math.round(w / pitch));
    const ny = Math.max(2, Math.round(h / pitch));
    const zb = z + facing * 0.034;
    for (let i = 1; i < nx; i++) panel(b, x0 + (i * w) / nx - 0.016, y0, x0 + (i * w) / nx + 0.016, y1, zb, fc, facing);
    for (let j = 1; j < ny; j++) panel(b, x0, y0 + (j * h) / ny - 0.016, x1, y0 + (j * h) / ny + 0.016, zb + facing * 0.004, fc, facing);
  });
}

/** Double door (front plane at z facing −Z) with gold studs; `open` swings the leaves inward (visual). */
export function door(b: GeoBuilder, x: number, y0: number, z: number, w: number, h: number, color: ColorLike, open = false, facing = -1): void {
  plain(b, () => {
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    // frame
    strip(b, x0 - 0.24, y0 + h, x1 + 0.24, y0 + h + 0.24, z, 0.1, ARCH.woodDark, facing);
    strip(b, x0 - 0.24, y0, x0, y0 + h, z, 0.08, ARCH.woodDark, facing);
    strip(b, x1, y0, x1 + 0.24, y0 + h, z, 0.08, ARCH.woodDark, facing);
    if (open) {
      panel(b, x0, y0, x1, y0 + h, z + facing * 0.01, '#1a1410', facing); // dark opening
      return;
    }
    b.extra = LACQUER;
    const c = col(color);
    // two leaves, shaded into the dark seam between them; the lintel shades the top
    const lo = shade(c, 0.85);
    const hi = shade(c, 0.6);
    panel(b, x0, y0, x - 0.015, y0 + h, z + facing * 0.04, lo, facing, hi);
    panel(b, x + 0.015, y0, x1, y0 + h, z + facing * 0.04, lo, facing, hi);
    b.extra = SURF.plain;
    panel(b, x - 0.015, y0, x + 0.015, y0 + h, z + facing * 0.041, '#160d09', facing);
    if (lowBuildDetail()) return; // (low detail: no studs / rings)
    for (const sgn of [-1, 1]) {
      const lx = x + (sgn * w) / 4;
      for (let r = 0; r < 4; r++)
        for (let k = 0; k < 2; k++) b.add(PRIM.coneOpen(4), trs(lx - w / 8 + (k * w) / 4, y0 + h * (0.25 + r * 0.17), z + facing * 0.06, facing * (Math.PI / 2), 0, 0, 0.045, 0.045, 0.045), ARCH.gold);
      b.add(PRIM.torus(0.24, 3, 6), trs(x + sgn * 0.12, y0 + h * 0.5, z + facing * 0.07, 0, 0, 0, 0.075), ARCH.gold);
    }
  });
}

const LAMP_LO = new THREE.Color('#ffb060');
const LAMP_MID = new THREE.Color('#ff6a2c');
const LAMP_HI = new THREE.Color('#a82a14');

/** Hanging red lantern (glow body into ctx.glow, caps into b). */
export function lantern(c: PropCtx, x: number, y: number, z: number, r = 0.22): void {
  plain(c.b, () => {
    // the silk is brightest where the flame stands and dark at the ribs' ends
    const t = new THREE.Color();
    c.glow.addWith(PRIM.sphere(8, 5), trs(x, y, z, 0, 0, 0, r, r * 1.1, r), (_x, ly) => (ly < -0.1 ? t.copy(LAMP_MID).lerp(LAMP_HI, Math.min(1, (-0.1 - ly) * 0.9)) : t.copy(LAMP_LO).lerp(LAMP_HI, Math.min(1, (ly + 0.1) * 1.05))));
    c.b.add(PRIM.cyl(6, 0.8), trs(x, y + r * 1.05, z, 0, 0, 0, r * 0.55, 0.09, r * 0.55), ARCH.gold);
    c.b.add(PRIM.cyl(6, 1.2, true), trs(x, y - r * 1.08, z, 0, 0, 0, r * 0.45, 0.08, r * 0.45), ARCH.gold);
    c.b.pole(V(x, y + r, z), V(x, y + r + 0.35, z), 0.014, ARCH.woodDark, 3);
    // tassel
    c.b.add(PRIM.coneOpen(5), trs(x, y - r * 1.12 - 0.17, z, 0, 0, 0, r * 0.26, 0.3, r * 0.26), '#b8281c');
  });
}

/**
 * 彩画: a painted tie beam seen from its broad side(s). Per bay: gold-edged end
 * caps, azurite and malachite fields, a red heart panel with a gold lozenge.
 * The beam itself is a plain box; the painting is laid on the faces that show.
 */
export function paintedBeam(b: GeoBuilder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, bay: number, faces: 'front' | 'both' = 'both', base: ColorLike = ARCH.malachite): void {
  boxMM(b, x0, y0, z0, x1, y1, z1, base);
  if (lowBuildDetail()) return;
  const h = y1 - y0;
  const e = Math.min(0.05, h * 0.12);
  const n = Math.max(1, Math.round((x1 - x0) / bay));
  const w = (x1 - x0) / n;
  // (fractions of half a bay, from the column towards the middle)
  const cuts = [0, 0.05, 0.22, 0.26, 0.44, 0.48, 1];
  const cols: ColorLike[] = [ARCH.gold, ARCH.azurite, ARCH.gold, ARCH.malachite, ARCH.gold, ARCH.lacquer];
  for (const f of faces === 'both' ? [-1, 1] : [-1]) {
    const z = f < 0 ? z0 - 0.006 : z1 + 0.006;
    for (let i = 0; i < n; i++) {
      const a = x0 + i * w;
      for (let k = 0; k < cols.length - 1; k++) {
        const u0 = (cuts[k] * w) / 2;
        const u1 = (cuts[k + 1] * w) / 2;
        const cc = shade(cols[k], k === 1 && i % 2 ? 1.25 : 1);
        panel(b, a + u0, y0 + e, a + u1, y1 - e, z, cc, f, shade(cc, 0.8));
        panel(b, a + w - u1, y0 + e, a + w - u0, y1 - e, z, cc, f, shade(cc, 0.8));
      }
      panel(b, a + (cuts[5] * w) / 2, y0 + e, a + w - (cuts[5] * w) / 2, y1 - e, z, cols[5], f, shade(cols[5], 0.8));
      const mx = a + w / 2;
      const my = (y0 + y1) / 2;
      const rx = w * 0.16;
      const ry = h * 0.3;
      const zz = z + f * 0.004;
      const g = col(ARCH.gold);
      if (f < 0) b.quadC(mx, my - ry, zz, mx - rx, my, zz, mx, my + ry, zz, mx + rx, my, zz, g, g, g, g);
      else b.quadC(mx, my - ry, zz, mx + rx, my, zz, mx, my + ry, zz, mx - rx, my, zz, g, g, g, g);
    }
    panel(b, x0, y0, x1, y0 + e, z, ARCH.gold, f);
    panel(b, x0, y1 - e, x1, y1, z, ARCH.goldDark, f);
  }
}

/**
 * 斗拱: a row of bracket sets along X carrying the eave, standing on y0 at the
 * plane z and stepping out towards `facing`; alternating azurite and malachite
 * with gold edges. High up only (nothing here is at player height).
 */
export function brackets(b: GeoBuilder, x0: number, x1: number, y0: number, z: number, h: number, facing: number, spacing: number): void {
  if (lowBuildDetail()) return;
  const n = Math.max(1, Math.round((x1 - x0) / spacing));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const c = i % 2 ? ARCH.azurite : ARCH.malachite;
    const c2 = i % 2 ? ARCH.malachite : ARCH.azurite;
    // stepped arms: block, long arm, cap — wider and further out as they rise
    step3(b, x, y0, 0.13, h * 0.34, z, 0.14, c, facing);
    step3(b, x, y0 + h * 0.34, 0.33, h * 0.3, z, 0.3, c2, facing);
    step3(b, x, y0 + h * 0.64, 0.44, h * 0.36, z, 0.46, c, facing);
  }
}
/** One bracket block: front, underside and the two cheeks (8 triangles); gold lower lip through the vertex colours. */
function step3(b: GeoBuilder, x: number, y: number, hw: number, h: number, z: number, out: number, color: ColorLike, facing: number): void {
  const c = col(color);
  const lip = mixCol(c, ARCH.gold, 0.55);
  const f = z + facing * out;
  panel(b, x - hw, y, x + hw, y + h, f, lip, facing, c);
  const dk = shade(c, 0.6);
  const [a, d] = facing < 0 ? [f, z] : [z, f];
  b.quadC(x - hw, y, a, x + hw, y, a, x + hw, y, d, x - hw, y, d, dk, dk, dk, dk);
  b.quadC(x - hw, y, a, x - hw, y, d, x - hw, y + h, d, x - hw, y + h, a, lip, lip, c, c);
  b.quadC(x + hw, y, d, x + hw, y, a, x + hw, y + h, a, x + hw, y + h, d, lip, lip, c, c);
}

/** Slight per-prop colour jitter. */
export function jitter(c: PropCtx, color: ColorLike, amt = 0.08): THREE.Color {
  return col(color).clone().multiplyScalar(1 - amt + c.rand() * amt * 2);
}

export { mixCol, shade, col, trs, PRIM };
