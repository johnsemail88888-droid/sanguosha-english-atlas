// Map things: the volumes they stand on / hide behind, and the grid of ground materials. Shared by the
// sim (collision, reactions), the generators and the renderer. Anything a thing loses when it breaks is
// taken out of the collision world by its MapThing.col range.
import type { Collider, GroundGrid, GroundMaterial, MapData, MapProp, MapThing, PropType } from '../../core/map';
import type { ViewEntity } from '../../core/types';
import { VF_DEAD, VF_OPENED } from '../../core/types';
import { GROUND, GROUND_CELL } from '../../core/map';
import { propColliders } from '../map/props';
import { setRange } from '../physics';
import type { CollisionWorld } from '../physics';

/** Things that are built like an existing prop (same mesh proportions, same volumes). */
export const THING_AS_PROP: Partial<Record<MapThing['type'], { type: PropType; variant: number }>> = {
  boat: { type: 'ship', variant: 3 },
  strawBoat: { type: 'ship', variant: 2 },
  crate: { type: 'crateStack', variant: 0 },
  tent: { type: 'tent', variant: 0 },
  banner: { type: 'banner', variant: 0 },
  brazier: { type: 'brazier', variant: 0 },
  ropeBridge: { type: 'bridge', variant: 1 },
};

export function thingAsProp(t: MapThing): MapProp | null {
  const as = THING_AS_PROP[t.type];
  return as ? { type: as.type, variant: as.variant, x: t.x, y: t.y, z: t.z, rot: t.rot, sx: t.sx, sy: t.sy, sz: t.sz, color: t.color } : null;
}

export function thingColliders(t: MapThing): Collider[] {
  const p = thingAsProp(t);
  if (p) return propColliders(p);
  const box = (sy = t.sy): Collider => ({ kind: 'box', cx: t.x, cy: t.y + sy / 2, cz: t.z, hx: t.sx / 2, hy: sy / 2, hz: t.sz / 2, rot: t.rot });
  const cyl = (r: number, h = t.sy): Collider => ({ kind: 'cyl', x: t.x, z: t.z, r, y0: t.y, y1: t.y + h });
  switch (t.type) {
    case 'hay':
    case 'gate':
    case 'dam':
    case 'altar':
    case 'qin':
      return [box()];
    case 'strawMan':
      return [cyl(0.35)];
    case 'waterJar':
    case 'oilJar':
      return [cyl(Math.min(t.sx, t.sz) / 2)];
    case 'gong':
      return [box()];
    default:
      return []; // a hanging lantern stops nobody
  }
}

/** 铁索: one chain thing for every pair of linked boats, from rail to rail. */
function chainsOf(things: readonly MapThing[]): MapThing[] {
  const out: MapThing[] = [];
  const boats = things.filter((t) => t.type === 'boat' || t.type === 'strawBoat');
  for (const a of boats) {
    for (const id of a.links ?? []) {
      const b = boats.find((t) => t.id === id);
      if (!b || out.some((c) => c.links!.includes(a.id) && c.links!.includes(b.id))) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const l = Math.sqrt(dx * dx + dz * dz) || 1;
      const gap = Math.max(1, l - (a.sx + b.sx) / 2 + 1.2);
      const k = (a.sx / 2 - 0.6 + gap / 2) / l;
      out.push({ id: `chain:${a.id}:${b.id}`, type: 'chain', x: a.x + dx * k, y: (a.y + b.y) / 2 + 0.5, z: a.z + dz * k, rot: Math.atan2(-dz, dx) || 0, sx: gap, sy: 0.3, sz: 0.3, links: [a.id, b.id] });
    }
  }
  return out;
}

/** Put things on the map (after those already there): their volumes go to MapData.colliders. Before the nav grid is built. */
export function addThings(map: MapData, things: readonly MapThing[]): void {
  const added = [...things, ...chainsOf(things)].map((t): MapThing => {
    const cs = thingColliders(t);
    const first = map.colliders.length;
    map.colliders.push(...cs);
    return { ...t, col: [first, cs.length] };
  });
  map.things = [...(map.things ?? []), ...added];
}

/** Is there nothing solid left of it? A wreck, an open gate. */
export const thingIsOpen = (v: Pick<ViewEntity, 'sub' | 'flags'>): boolean => (v.flags & VF_DEAD) !== 0 || (v.sub === 'gate' && (v.flags & VF_OPENED) !== 0);

/**
 * A client's own CollisionWorld follows what a snapshot says of the things: a sunken deck, an open gate
 * is not there for its prediction either. `off` remembers what is switched off (one Set per world).
 */
export function syncThingColliders(cw: CollisionWorld, ents: readonly ViewEntity[], off: Set<string>): void {
  const things = cw.map.things;
  if (!things) return;
  for (const v of ents) {
    if (v.kind !== 'thing' || v.name === undefined) continue;
    const t = things.find((m) => m.id === v.name);
    if (!t?.col) continue;
    // (a boat still sailing to its place is not there yet either)
    const gone = thingIsOpen(v) || Math.abs(v.x - t.x) + Math.abs(v.z - t.z) > 0.3;
    if (gone === off.has(v.name)) continue;
    if (gone) off.add(v.name);
    else off.delete(v.name);
    setRange(cw, t.col[0], t.col[1], !gone);
  }
}

// ── ground grid ─────────────────────────────────────────────────────────────
export function makeGround(size: number, at: (x: number, z: number) => GroundMaterial): GroundGrid {
  const n = Math.ceil(size / GROUND_CELL);
  const mat = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) mat[r * n + c] = GROUND.indexOf(at(-size / 2 + (c + 0.5) * GROUND_CELL, -size / 2 + (r + 0.5) * GROUND_CELL));
  return { cols: n, rows: n, mat };
}

export function groundCell(map: MapData, x: number, z: number): number {
  const g = map.ground;
  if (!g) return -1;
  const c = Math.floor((x + map.size / 2) / GROUND_CELL);
  const r = Math.floor((z + map.size / 2) / GROUND_CELL);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
}

export function groundMaterialAt(map: MapData, x: number, z: number): GroundMaterial {
  const i = groundCell(map, x, z);
  return i < 0 ? 'none' : GROUND[map.ground!.mat[i]];
}

export function cellCentre(map: MapData, i: number): { x: number; z: number } {
  const n = map.ground!.cols;
  return { x: -map.size / 2 + ((i % n) + 0.5) * GROUND_CELL, z: -map.size / 2 + (Math.floor(i / n) + 0.5) * GROUND_CELL };
}
