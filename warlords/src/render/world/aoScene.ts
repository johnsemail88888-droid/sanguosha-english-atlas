// What the baked occlusion (structAo.ts) of a prop sees: its own colliders, the
// big solid boxes standing next to it, its overhanging roofs (PropCtx.ao) and
// the ground (or the water) under it.
import type { MapData, MapProp, PropType } from '../../core/map';
import {
  GATE_HALL_H,
  HOUSE_WALL_FRAC,
  PALACE_BASE,
  WT_POST_H,
  propColliders,
} from '../../sim/map/props';
import type { PropCtx } from './propkit';
import { bakeStructAo } from './structAo';

/** A solid box of the map with its bounding radius. */
export interface SolidBox {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  rot: number;
  r: number;
}

/** Props whose shape is worth the full bake; the rest only darken towards the ground. */
const FULL: ReadonlySet<PropType> = new Set<PropType>(['wall', 'gateTower', 'palace', 'house', 'pavilion', 'watchtower', 'bridge', 'dock', 'ship', 'ruin', 'stairs']);
/** Props with nothing to bake (a flat field; banner poles are a few pixels wide). */
const NONE: ReadonlySet<PropType> = new Set<PropType>(['farmField', 'banner']);

/** The map's box colliders big enough to shade a neighbour. */
export function solidBoxes(map: MapData): SolidBox[] {
  const out: SolidBox[] = [];
  for (const k of map.colliders) {
    if (k.kind !== 'box' || Math.min(k.hx, k.hz) < 0.25 || Math.max(k.hx, k.hz) < 0.7) continue;
    out.push({ x: k.cx, y: k.cy, z: k.cz, hx: k.hx, hy: k.hy, hz: k.hz, rot: k.rot, r: Math.hypot(k.hx, k.hz) });
  }
  return out;
}

/** Height (local) from which a prop's own colliders stand in for its roof: the roof builders describe that better. */
function eaveHeight(p: MapProp): number {
  switch (p.type) {
    case 'house':
      return p.variant === 2 ? 0.52 * HOUSE_WALL_FRAC * p.sy : HOUSE_WALL_FRAC * p.sy;
    case 'gateTower':
      return p.sy + GATE_HALL_H;
    case 'palace':
      return PALACE_BASE + 0.4 * (p.sy - PALACE_BASE);
    case 'pavilion':
      return 0.3 + 0.55 * p.sy;
    case 'watchtower':
      return p.sy + WT_POST_H;
    default:
      return Infinity;
  }
}

/** How far a neighbour can stand and still be seen by the bake (m). */
const NEAR = 2.6;

/** Bake the occlusion of the prop a builder has just added (from the given vertex counts on). */
export function bakePropAo(c: PropCtx, fromOpaque: number, fromCloth: number, solids: readonly SolidBox[]): void {
  const { p } = c;
  if (NONE.has(p.type)) return;
  const full = FULL.has(p.type) && !(p.type === 'wall' && p.variant === 3); // (a palisade is all round stakes in the open)
  const boxes: number[] = [];
  const hx = p.sx / 2;
  const hz = p.sz / 2;
  if (full) {
    const eave = eaveHeight(p) - 0.02;
    const cs = Math.cos(p.rot);
    const sn = Math.sin(p.rot);
    for (const k of propColliders(p)) {
      const box = k.kind === 'box';
      const y0 = (box ? k.cy - k.hy : k.y0) - p.y;
      if (y0 >= eave) continue;
      const wx = (box ? k.cx : k.x) - p.x;
      const wz = (box ? k.cz : k.z) - p.z;
      const x = wx * cs - wz * sn;
      const z = wx * sn + wz * cs;
      if (box) {
        // (a hall's box may run up into its roof: cut it at the eave)
        const top = Math.min(k.cy + k.hy - p.y, eave === Infinity ? Infinity : eave + 0.02);
        boxes.push(x, (y0 + top) / 2, z, k.hx, (top - y0) / 2, k.hz);
      } else boxes.push(x, (k.y0 + k.y1) / 2 - p.y, z, k.r * 0.85, (k.y1 - k.y0) / 2, k.r * 0.85);
    }
    const own = boxes.length;
    const reach = Math.hypot(hx, hz) + NEAR;
    for (const k of solids) {
      const wx = k.x - p.x;
      const wz = k.z - p.z;
      if (Math.abs(wx) > reach + k.r || Math.abs(wz) > reach + k.r) continue;
      const x = wx * cs - wz * sn;
      const z = wx * sn + wz * cs;
      // axis-aligned neighbours only (the city's grid): quarter turns swap the extents
      const q = (k.rot - p.rot) / (Math.PI / 2);
      const qi = Math.round(q);
      if (Math.abs(q - qi) > 0.03) continue;
      const kx = qi & 1 ? k.hz : k.hx;
      const kz = qi & 1 ? k.hx : k.hz;
      if (Math.abs(x) > hx + kx + NEAR || Math.abs(z) > hz + kz + NEAR) continue;
      // inside the prop's own footprint: its own boxes (already there)
      if (Math.abs(x) + kx <= hx + 0.01 && Math.abs(z) + kz <= hz + 0.01) continue;
      // (own roof boxes, wider than the footprint)
      if (Math.abs(x) < 0.02 && Math.abs(z) < 0.02 && k.y - p.y > 0) continue;
      boxes.push(x, k.y - p.y, z, kx, k.hy, kz);
      if (boxes.length - own > 6 * 24) break;
    }
    for (const v of c.ao) boxes.push(v);
  }
  const water = p.type === 'bridge' || p.type === 'dock' || p.type === 'ship' ? c.map.waterLevel - p.y : -Infinity;
  const g = (x: number, z: number): number => Math.max(water, c.groundAt(x, z));
  const bake = { x: p.x, y: p.y, z: p.z, rot: p.rot, ground: [g(-hx, -hz), g(hx, -hz), g(-hx, hz), g(hx, hz)] as const, hx, hz, boxes: Float64Array.from(boxes), strength: full ? 1 : 0.85, skyOpen: false };
  bakeStructAo(c.b, fromOpaque, bake);
  // (a single roof's slopes face open sky; only storeyed roofs shade one another)
  if (full) bakeStructAo(c.cloth, fromCloth, { ...bake, skyOpen: c.ao.length <= 6 });
}
