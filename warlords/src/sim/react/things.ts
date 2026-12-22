// Map things: the volumes they stand on / hide behind, and the grid of ground materials. Shared by the
// sim (collision, reactions), the generators and the renderer. Anything a thing loses when it breaks is
// taken out of the collision world by its MapThing.col range.
import type { Collider, GroundGrid, GroundMaterial, MapData, MapProp, MapThing, PropType } from '../../core/map';
import { GROUND, GROUND_CELL } from '../../core/map';
import { propColliders } from '../map/props';

/** Things that are built like an existing prop (same mesh proportions, same volumes). */
export const THING_AS_PROP: Partial<Record<MapThing['type'], { type: PropType; variant: number }>> = {
  boat: { type: 'ship', variant: 1 },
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

/** Put the things on the map: their volumes go to MapData.colliders (call once, before the nav grid is built). */
export function addThings(map: MapData, things: readonly MapThing[]): void {
  map.things = things.map((t) => {
    const cs = thingColliders(t);
    const first = map.colliders.length;
    map.colliders.push(...cs);
    return { ...t, col: [first, cs.length] };
  });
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
