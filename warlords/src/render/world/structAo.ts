// Ambient occlusion of the built world, baked into vertex colours while the
// chunks are assembled: no runtime cost, so every quality tier has it, with or
// without the AI-art textures. Each prop is described by a handful of boxes in
// its own frame (its colliders, its neighbours' colliders, the overhanging roof
// shells) plus the ground under it; a vertex looks out along its normal at three
// distances and darkens by how much nearer the next surface is than open space
// would be (the usual distance-field occlusion). Corners, wall feet, eaves, gate
// passages, narrow alleys and the space under decks all come out of that one rule.
//
// The dark is not grey: occluded paint turns ink blue, and the foot of a sunlit
// wall picks up a little warm light from the ground.
import type { GeoBuilder } from '../core/geo';

/** Look-out distances (m) and their weights (sum ≈ 1: a vertex in a corner is fully occluded). */
const TAPS = [0.28, 0.95, 2.4] as const;
const WEIGHTS = [0.36, 0.36, 0.28] as const;
const REACH = TAPS[2];
/** Darkest multiplier a fully enclosed vertex gets. */
export const AO_FLOOR = 0.3;
/** Horizontal direction the low sun comes from (scene/lights.ts SUN_DIR, flattened). */
const SUN_X = -0.864;
const SUN_Z = 0.504;

/** Boxes (cx, cy, cz, hx, hy, hz) in a prop's local frame. */
export type AoBoxes = Float64Array;

/** Offsets of the boxes a far look-out came near to (the nearer ones can only meet these). */
const near = new Int32Array(64);

/**
 * Occlusion 0 (open) … 1 (enclosed) at a surface point with its normal: how much
 * closer than expected the scene is when stepping out along the normal.
 */
export function aoOcclusion(boxes: Float64Array, x: number, y: number, z: number, nx: number, ny: number, nz: number, ground: number): number {
  const n = boxes.length;
  const hits = near;
  let count = 0;
  let occ = 0;
  // farthest look-out first, against every box; nothing within its reach: the shorter ones are open too
  let px = x + nx * REACH;
  let py = y + ny * REACH;
  let pz = z + nz * REACH;
  let d2 = REACH * REACH;
  let d = py - ground;
  if (d < REACH) d2 = d > 0 ? d * d : 0;
  for (let i = 0; i < n; i += 6) {
    let qx = Math.abs(px - boxes[i]) - boxes[i + 3];
    if (qx >= REACH) continue;
    let qz = Math.abs(pz - boxes[i + 2]) - boxes[i + 5];
    if (qz >= REACH) continue;
    let qy = Math.abs(py - boxes[i + 1]) - boxes[i + 4];
    if (qy >= REACH) continue;
    if (qx < 0) qx = 0;
    if (qy < 0) qy = 0;
    if (qz < 0) qz = 0;
    const s = qx * qx + qy * qy + qz * qz;
    if (s >= REACH * REACH) continue;
    if (count < 64) hits[count++] = i;
    if (s < d2) d2 = s;
  }
  if (d2 >= REACH * REACH) return 0;
  occ = WEIGHTS[2] * (1 - Math.sqrt(d2) / REACH);
  for (let k = 0; k < 2; k++) {
    const h = k === 0 ? TAPS[0] : TAPS[1];
    px = x + nx * h;
    py = y + ny * h;
    pz = z + nz * h;
    d = py - ground;
    d2 = d >= h ? h * h : d > 0 ? d * d : 0;
    for (let j = 0; j < count; j++) {
      const i = hits[j];
      let qx = Math.abs(px - boxes[i]) - boxes[i + 3];
      if (qx >= h) continue;
      let qz = Math.abs(pz - boxes[i + 2]) - boxes[i + 5];
      if (qz >= h) continue;
      let qy = Math.abs(py - boxes[i + 1]) - boxes[i + 4];
      if (qx < 0) qx = 0;
      if (qy < 0) qy = 0;
      if (qz < 0) qz = 0;
      const s = qx * qx + qy * qy + qz * qz;
      if (s < d2) d2 = s;
    }
    if (d2 < h * h) occ += (k === 0 ? WEIGHTS[0] : WEIGHTS[1]) * (1 - Math.sqrt(d2) / h);
  }
  return occ;
}

/** Tint of a light multiplier k (1 open … AO_FLOOR): red goes first, blue last — ink-blue shade. */
export function aoTint(k: number, out: { r: number; g: number; b: number }): void {
  const s = Math.sqrt(k);
  out.r = k * (0.75 + 0.25 * k);
  out.g = k;
  out.b = k * 0.55 + s * 0.45;
}

const tint = { r: 1, g: 1, b: 1 };
let prevNx = NaN;
let prevNy = NaN;

/** Triangles under 0.09 m² take one look-out (their squared double area). */
const SMALL = 0.18 * 0.18;

/** The bake without boxes: only the ground closes in (small props standing in the open). */
function bakeGroundAo(gb: GeoBuilder, from: number, n: number, a: AoBake, flat: boolean, depth: number): void {
  const { pos, nrm, clr } = gb.arrays();
  const g0 = a.y + (flat ? a.ground[0] : (a.ground[0] + a.ground[1] + a.ground[2] + a.ground[3]) / 4);
  for (let q = from * 3; q < n * 3; q += 3) {
    const y = pos[q + 1] - g0;
    if (y >= REACH * 2) continue;
    const ny = nrm[q + 1];
    let occ = 0;
    for (let k = 0; k < 3; k++) {
      const d = y / TAPS[k] + ny;
      if (d < 1) occ += WEIGHTS[k] * (1 - (d > 0 ? d : 0));
    }
    if (occ > 0) {
      aoTint(1 - depth * occ, tint);
      clr[q] *= tint.r;
      clr[q + 1] *= tint.g;
      clr[q + 2] *= tint.b;
    }
    if (y < 3) {
      const sun = nrm[q] * SUN_X + nrm[q + 2] * SUN_Z;
      if (sun > 0.1) {
        const w = sun * (1 - Math.max(0, y) / 3);
        clr[q] *= 1 + 0.16 * w;
        clr[q + 1] *= 1 + 0.07 * w;
      }
    }
  }
}

export interface AoBake {
  /** prop position and yaw (as MapProp) */
  x: number;
  y: number;
  z: number;
  rot: number;
  /** ground height (local, relative to y) at the footprint corners (−x −z, +x −z, −x +z, +x +z) and the half extents */
  ground: readonly [number, number, number, number];
  hx: number;
  hz: number;
  boxes: AoBoxes;
  /** nothing stands over upward-facing faces: leave them alone */
  skyOpen: boolean;
  /** overall strength (1 = full) */
  strength: number;
}

/**
 * Darken the vertices `from`…end of a builder (world space, as GeoBuilder stores
 * them) in place.
 */
export function bakeStructAo(gb: GeoBuilder, from: number, a: AoBake): void {
  const n = gb.vertexCount;
  if (n <= from) return;
  const { pos, nrm, clr } = gb.arrays();
  const c = Math.cos(a.rot);
  const s = Math.sin(a.rot);
  const { boxes, ground, x: px, y: py, z: pz } = a;
  const count = boxes.length;
  const flat = ground[0] === ground[1] && ground[0] === ground[2] && ground[0] === ground[3];
  const ihx = 0.5 / Math.max(0.1, a.hx);
  const ihz = 0.5 / Math.max(0.1, a.hz);
  const depth = (1 - AO_FLOOR) * a.strength;
  // above this height (local) an upward-looking vertex sees nothing but sky
  let ceiling = Math.max(ground[0], ground[1], ground[2], ground[3]);
  for (let i = 0; i < count; i += 6) ceiling = Math.max(ceiling, boxes[i + 1] + boxes[i + 4]);
  let g = ground[0];
  /** light multiplier at vertex position (world) with a world normal; also leaves the ground height in `g` */
  const lightAt = (wx: number, wy: number, wz: number, nwx: number, ny: number, nwz: number): number => {
    const y = wy - py;
    const dx = wx - px;
    const dz = wz - pz;
    const x = dx * c - dz * s;
    const z = dx * s + dz * c;
    if (!flat) {
      const u = Math.min(1, Math.max(0, x * ihx + 0.5));
      const v = Math.min(1, Math.max(0, z * ihz + 0.5));
      g = (ground[0] * (1 - u) + ground[1] * u) * (1 - v) + (ground[2] * (1 - u) + ground[3] * u) * v;
    }
    if (ny >= 0 && y >= ceiling) return 1;
    const occ = aoOcclusion(boxes, x, y, z, nwx * c - nwz * s, ny, nwx * s + nwz * c, g);
    return 1 - depth * (occ > 1 ? 1 : occ);
  };
  if (count === 0) {
    bakeGroundAo(gb, from, n, a, flat, depth);
    return;
  }
  // two triangles of a quad share two corners: the previous triangle's results
  const prev = new Float64Array(4 * 3);
  prev.fill(NaN);
  const cur = [1, 1, 1];
  // the last small triangle's centroid, normal and result
  let lx = NaN;
  let ly = 0;
  let lz = 0;
  let lnx = 0;
  let lny = 0;
  let lnz = 0;
  let lk = 1;
  for (let i = from; i + 2 < n; i += 3) {
    const o = i * 3;
    const nwx = nrm[o];
    const ny = nrm[o + 1];
    const nwz = nrm[o + 2];
    if (a.skyOpen && ny > 0.3) continue;
    const ax = pos[o];
    const ay = pos[o + 1];
    const az = pos[o + 2];
    // twice the area, squared
    const ux = pos[o + 3] - ax;
    const uy = pos[o + 4] - ay;
    const uz = pos[o + 5] - az;
    const vx = pos[o + 6] - ax;
    const vy = pos[o + 7] - ay;
    const vz = pos[o + 8] - az;
    const kx = uy * vz - uz * vy;
    const ky = uz * vx - ux * vz;
    const kz = ux * vy - uy * vx;
    if (kx * kx + ky * ky + kz * kz < SMALL) {
      // nails, lattice bars, rafters, rope: one value for the whole triangle
      // (and the next bar a hand's breadth away takes its neighbour's)
      const mx = ax + (ux + vx) / 3;
      const my = ay + (uy + vy) / 3;
      const mz = az + (uz + vz) / 3;
      if (!(Math.abs(mx - lx) + Math.abs(my - ly) + Math.abs(mz - lz) < 0.4 && nwx * lnx + ny * lny + nwz * lnz > 0.95)) {
        lk = lightAt(mx, my, mz, nwx, ny, nwz);
        lx = mx;
        ly = my;
        lz = mz;
        lnx = nwx;
        lny = ny;
        lnz = nwz;
      }
      cur[0] = cur[1] = cur[2] = lk;
      prev[0] = NaN;
      prev[4] = NaN;
      prev[8] = NaN;
    } else {
      for (let v = 0; v < 3; v++) {
        const q = o + v * 3;
        const wx = pos[q];
        const wy = pos[q + 1];
        const wz = pos[q + 2];
        let k = -1;
        // (flat faces only: a round part's corners differ in normal, not in shade worth the look-up)
        for (let m = 0; m < 12; m += 4)
          if (prev[m] === wx && prev[m + 1] === wy && prev[m + 2] === wz && ny === prevNy && nwx === prevNx) {
            k = prev[m + 3];
            break;
          }
        cur[v] = k >= 0 ? k : lightAt(wx, wy, wz, nrm[q], nrm[q + 1], nrm[q + 2]);
      }
      for (let v = 0; v < 3; v++) {
        prev[v * 4] = pos[o + v * 3];
        prev[v * 4 + 1] = pos[o + v * 3 + 1];
        prev[v * 4 + 2] = pos[o + v * 3 + 2];
        prev[v * 4 + 3] = cur[v];
      }
      prevNx = nwx;
      prevNy = ny;
    }
    const sun = nwx * SUN_X + nwz * SUN_Z;
    for (let v = 0; v < 3; v++) {
      const q = o + v * 3;
      const k = cur[v];
      if (k < 0.999) {
        aoTint(k, tint);
        clr[q] *= tint.r;
        clr[q + 1] *= tint.g;
        clr[q + 2] *= tint.b;
      }
      // warm light off sunlit ground on the lower part of sun-facing walls
      const h = pos[q + 1] - py - g;
      if (h < 3 && sun > 0.1) {
        const w = sun * (1 - Math.max(0, h) / 3);
        clr[q] *= 1 + 0.16 * w;
        clr[q + 1] *= 1 + 0.07 * w;
      }
    }
  }
}
