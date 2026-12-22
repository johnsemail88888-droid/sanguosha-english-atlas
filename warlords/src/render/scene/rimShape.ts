// Display shape of the impassable mountain rim (render only).
//
// The generator raises the rim with (rim distance)², and its rounded-square
// distance reaches 1.24× the edge value at the map corners: the four corner
// peaks climb to 500–620 m within ~50 m of the boundary — sheer rock pillars
// that tower past the top of the frame on either side of every view, and
// through the fog read as pale columns standing in the sky (UX-18). Nobody can
// get there (the boundary walls stand at rim distance BOUNDARY), so the
// terrain the player SEES beyond the walls is capped by a slope-limited
// envelope: a steep foot like the rim's own cliffs along the edges, then
// ~30–45° flanks with spurs running outward, topping out around 100–150 m in
// the corners, where the skirt carries the range on outwards. Along the rim the
// envelope rises and falls in uneven spires, so the crest is a chain of peaks
// and saddles instead of the level top of a wall. Everything the
// player can reach — and the rim just beyond the walls, where pines stand —
// keeps the simulation's heights exactly; the display is never ABOVE the sim
// (camera collision and aim still use the sim heights, which can only be
// higher out there).
import type { MapData } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { BOUNDARY, MAP_HALF } from '../../sim/map/terrain';
import { fbm2, hash2, valueNoise2 } from '../core/noise';

/** Envelope parameters (metres; slope = rise per metre beyond the walls). */
export const RIM_SHAPE = {
  /** headroom over the boundary height where the envelope starts */
  lift: 8,
  /** height of the steep foot and the distance it rises over (1 − e^(−d/L)) */
  foot: 60,
  footLen: 8,
  /** flank slope beyond the foot, ± variation along the rim (spurs and gullies) */
  slope: 0.62,
  slopeVar: 0.4,
  /** spires along the rim: the envelope's share left in the saddles between two peaks, and the spacing of the peaks (m) */
  saddle: 0.2,
  spacing: 30,
  /** depth (share of the envelope) of the narrow gullies that groove the face */
  gully: 0.16,
  /** radius (m) around a prop standing out there within which the ground keeps the sim's height, and where that ends */
  pinIn: 3,
  pinOut: 9,
  /** soft-cap width: the sim height is kept exactly while it stays this far under the envelope */
  soft: 8,
  /** metres beyond the walls over which the display blends from the sim heights */
  blend: 3,
} as const;

/** The boundary walls' rim distance for this map (the generator's BOUNDARY, scaled to the map size). */
export function rimBoundary(map: Pick<MapData, 'size'>): number {
  return (BOUNDARY * (map.size / 2)) / MAP_HALF;
}

/**
 * Metres beyond the walls (≤ 0 inside the playable area): distance past the
 * octagon |x| ≤ b, |z| ≤ b, |x| + |z| ≤ b / 0.62 (the generator's rounded
 * square: rimDistance = max(|x|, |z|, 0.62 (|x| + |z|))).
 */
export function beyondWalls(x: number, z: number, b: number): number {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  return Math.max(ax - b, az - b, (ax + az - b / 0.62) / Math.SQRT2);
}

/** Envelope height at (x, z): Infinity inside the walls. */
export function rimEnvelope(map: MapData, x: number, z: number, b = rimBoundary(map)): number {
  const d = beyondWalls(x, z, b);
  if (d <= 0) return Infinity;
  // the point on the walls' contour straight towards the centre: its height is the base
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const e = Math.max(ax, az, 0.62 * (ax + az));
  const k = b / e;
  const bx = x * k;
  const bz = z * k;
  const base = terrainHeight(map, bx, bz);
  // spurs: everything below is noise of the contour point, constant along a line running
  // outward — so the rim breaks into peaks and saddles with ridges and gullies between
  const n = fbm2(bx * 0.03 + 17.3, bz * 0.03 - 5.1, 3);
  const ridge = 1 - Math.abs(2 * n - 1);
  const slope = RIM_SHAPE.slope + RIM_SHAPE.slopeVar * (ridge - 0.5);
  const lumps = 8 * (fbm2(x * 0.045 - 3.3, z * 0.045 + 8.8, 3) - 0.5);
  // (far out in the corners a spire would run on as a thin blade: it broadens into the range)
  const sp = spires(bx, bz);
  const wide = 0.75 * Math.min(1, Math.max(0, (d - 12) / 26));
  const rise = RIM_SHAPE.foot * (1 - Math.exp(-d / RIM_SHAPE.footLen)) + slope * d;
  return base + RIM_SHAPE.lift + rise * (sp + (0.72 - sp) * wide) + lumps * Math.min(1, d / 20);
}

/**
 * Share (≈ saddle … 1.1) of the envelope's rise at a contour point: sharp peaks of uneven
 * height and spacing, a shoulder here and there, and narrow gullies grooving the faces.
 */
function spires(bx: number, bz: number): number {
  const u = rimArc(bx, bz);
  const S = RIM_SHAPE.spacing;
  let best = 0;
  const i0 = Math.floor(u / S);
  for (let i = i0 - 1; i <= i0 + 1; i++) {
    const h = 0.55 + 0.45 * hash2(i, 71);
    const c = (i + 0.2 + 0.6 * hash2(i, 13)) * S;
    const w = S * (0.75 + 0.5 * hash2(i, 37));
    const t = Math.max(0, 1 - Math.abs(u - c) / w);
    // concave flanks: a peak, not a dome
    best = Math.max(best, h * (0.55 * t + 0.45 * t * t * t));
  }
  const g = Math.abs(2 * valueNoise2(u * 0.13 + 3.1, 4.7) - 1);
  return RIM_SHAPE.saddle + (1.12 - RIM_SHAPE.saddle) * best - RIM_SHAPE.gully * (1 - g) * (1 - g);
}

/** Arc length (m) of a contour point around the octagon of walls (continuous but for one spot in the west). */
function rimArc(bx: number, bz: number): number {
  const ax = Math.abs(bx);
  const az = Math.abs(bz);
  const b = Math.max(ax, az, 0.62 * (ax + az));
  const c = b / 0.62 - b; // the corners' cut starts here
  const cut = (b - c) * Math.SQRT2;
  const side = 2 * c;
  // position within the quadrant that starts in the middle of the +X side, turning towards +Z
  const inQuadrant = (p: number, q: number): number => {
    if (p >= b - 1e-6 && q <= c) return q;
    if (q >= b - 1e-6 && p <= c) return c + cut + (c - p);
    return c + Math.max(0, Math.min(cut, (q - c) * Math.SQRT2));
  };
  const Q = side + cut;
  if (bx >= 0 && bz >= 0) return inQuadrant(bx, bz);
  if (bx < 0 && bz >= 0) return Q + inQuadrant(bz, -bx);
  if (bx < 0) return 2 * Q + inQuadrant(-bx, -bz);
  return 3 * Q + inQuadrant(-bz, bx);
}

/** Props standing beyond the walls (pines, rocks): the ground under them keeps the sim's height. */
function rimPins(map: MapData, b: number): { x: number; z: number }[] {
  return map.props.filter((p) => beyondWalls(p.x, p.z, b) > -RIM_SHAPE.pinOut).map((p) => ({ x: p.x, z: p.z }));
}

/** Soft cap: identity while h ≤ cap − s, then eases (C¹) toward cap, never above it. */
export function softCap(h: number, cap: number, s: number): number {
  const t = cap - s;
  if (h <= t) return h;
  return t + s * (1 - Math.exp(-(h - t) / s));
}

/** Display heights (same layout as map.heights): the rim beyond the walls reshaped, the rest untouched. */
export function rimDisplayHeights(map: MapData): Float32Array {
  const n = map.res + 1;
  const cell = map.size / map.res;
  const half = map.size / 2;
  const b = rimBoundary(map);
  const out = Float32Array.from(map.heights);
  const pins = rimPins(map, b);
  for (let iz = 0; iz < n; iz++) {
    const z = -half + iz * cell;
    for (let ix = 0; ix < n; ix++) {
      const x = -half + ix * cell;
      const d = beyondWalls(x, z, b);
      if (d <= 0) continue;
      const k = iz * n + ix;
      const h = map.heights[k];
      const capped = softCap(h, rimEnvelope(map, x, z, b), RIM_SHAPE.soft);
      if (capped >= h) continue;
      let w = Math.min(1, d / RIM_SHAPE.blend);
      for (const p of pins) {
        const r = Math.hypot(p.x - x, p.z - z);
        if (r < RIM_SHAPE.pinOut) w = Math.min(w, Math.max(0, (r - RIM_SHAPE.pinIn) / (RIM_SHAPE.pinOut - RIM_SHAPE.pinIn)));
      }
      out[k] = h + (capped - h) * w * w * (3 - 2 * w);
    }
  }
  return out;
}

const cache = new WeakMap<MapData, MapData>();

/**
 * The map as the renderer draws its ground: a shallow copy with the reshaped
 * rim heights (cached per map). Only for visuals (terrain mesh, skirt, ground
 * splat, grass); gameplay-facing queries (camera collision, aim) keep `map`.
 */
export function displayMap(map: MapData): MapData {
  let d = cache.get(map);
  if (!d) {
    d = { ...map, heights: rimDisplayHeights(map) };
    cache.set(map, d);
  }
  return d;
}
