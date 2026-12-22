// One map thing at run time, and the geometry questions asked about it.
import type { MapThing } from '../../core/map';
import type { Vec3 } from '../../core/math';
import type { Entity, EntityId, ViewEntity } from '../../core/types';
import type { MaterialDef, ThingDef } from './materials';

export interface ThingRt {
  i: number;
  map: MapThing;
  def: ThingDef;
  mat: MaterialDef;
  /** its entity (kind 'thing'): what everybody sees */
  ent: Entity;
  dead: boolean;
  burning: boolean;
  /** open gate, drummed altar, played qin */
  opened: boolean;
  /** time until which it is wet */
  wetUntil: number;
  /** warmth towards MaterialDef.ignite */
  heat: number;
  /** warmed in this think: does not cool */
  warmed: boolean;
  /** who set it (or what set it) on fire: gets the credit */
  lighter: EntityId | undefined;
  /** metres its fire may still spread over the ground */
  reach: number;
  /** burning: since when, and seconds of fuel left */
  litAt: number;
  fuel: number;
  /** rounds stuck in it (straw) */
  kept: number;
  /** next time it may answer (gong, altar, stick cue) */
  readyAt: number;
  stickAt: number;
  smokeAt: number;
  /** a shot-down lantern on its way: fall speed */
  fall: number;
  /** things linked by iron or a gangplank, either way round */
  links: ThingRt[];
  /** things within 3 m, not linked */
  near: ThingRt[];
  /** ground cells it touches */
  cells: number[];
  /** has ever changed: synced to everybody from then on */
  touched: boolean;
  /** cached public view (null: build it again) */
  view: ViewEntity | null;
}

/** Things whose `y` is the top of a deck people stand on. */
export const isDeck = (t: MapThing): boolean => t.type === 'boat' || t.type === 'strawBoat' || t.type === 'ropeBridge';

/** Distance (m, on the ground) from (x, z) to the thing's footprint; 0 inside. */
export function footprintDist(t: MapThing, x: number, z: number): number {
  const dx = x - t.x;
  const dz = z - t.z;
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  const ox = Math.max(0, Math.abs(dx * c - dz * s) - t.sx / 2);
  const oz = Math.max(0, Math.abs(dx * s + dz * c) - t.sz / 2);
  return Math.sqrt(ox * ox + oz * oz);
}

/** Is a unit with its feet at `p` on the thing (on the deck, on top) or right against it (`margin` m)? */
export function touches(t: MapThing, p: Vec3, margin: number): boolean {
  const lo = isDeck(t) ? t.y - 0.4 : t.y - 1;
  const hi = isDeck(t) ? t.y + 2.6 : t.y + t.sy + 0.6;
  return p.y >= lo && p.y <= hi && footprintDist(t, p.x, p.z) <= margin;
}

/** Half extents of the footprint's axis-aligned box. */
export function halfExtent(t: MapThing): { x: number; z: number } {
  const c = Math.abs(Math.cos(t.rot));
  const s = Math.abs(Math.sin(t.rot));
  return { x: (c * t.sx + s * t.sz) / 2, z: (s * t.sx + c * t.sz) / 2 };
}

/** Distance along a ray to a sphere, or -1. */
export function raySphere(o: Vec3, d: Vec3, c: Vec3, r: number, max: number): number {
  const lx = c.x - o.x;
  const ly = c.y - o.y;
  const lz = c.z - o.z;
  const b = lx * d.x + ly * d.y + lz * d.z;
  const q = lx * lx + ly * ly + lz * lz - b * b;
  if (q > r * r) return -1;
  const t = b - Math.sqrt(r * r - q);
  return t >= 0 && t <= max ? t : -1;
}
