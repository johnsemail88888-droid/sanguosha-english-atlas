// Which way a hit threw its victim, from what the client knows: the shot that ended on him, the blast
// beside him, the man who swung at him. World space, flat, any length; null = no direction (fire under
// his feet, the zone, poison): he only flinches.
import type { EntityId, GameEvent } from '../../core/types';

type HitEvent = Extract<GameEvent, { t: 'hit' }>;

export interface HitDir {
  x: number;
  z: number;
}

/** `at`: where an entity stands (undefined: not in view). `out` is reused by the caller. */
export function hitDirection(ev: HitEvent, batch: readonly GameEvent[], at: (id: EntityId) => { x: number; z: number } | undefined, out: HitDir): HitDir | null {
  if (ev.dtype === 'zone') return null;
  const me = at(ev.target) ?? ev.pos;
  // the very round (the credit of a soldier's shot is his commander's: his own muzzle says where it came from)
  for (let i = batch.length - 1; i >= 0; i--) {
    const e = batch[i];
    if (e.t === 'shot' && e.hit === ev.target) return set(out, e.to.x - e.from.x, e.to.z - e.from.z);
  }
  if (ev.dtype === 'explosive' || ev.dtype === 'fire' || ev.dtype === 'thunder') {
    for (const e of batch) {
      if (e.t !== 'explosion') continue;
      const dx = me.x - e.pos.x;
      const dz = me.z - e.pos.z;
      if (dx * dx + dz * dz <= (e.radius + 1.5) * (e.radius + 1.5)) return set(out, dx, dz);
    }
    // burning ground, a status: nobody pushed him
    if (ev.dtype !== 'explosive') return null;
  }
  for (const e of batch) {
    if (e.t !== 'melee') continue;
    const dx = me.x - e.pos.x;
    const dz = me.z - e.pos.z;
    if (dx * dx + dz * dz <= (e.range + 1) * (e.range + 1) && dx * e.dir.x + dz * e.dir.z > 0) return set(out, dx, dz);
  }
  if (ev.src === undefined || ev.src === ev.target || ev.squad) return null;
  const s = at(ev.src);
  return s ? set(out, me.x - s.x, me.z - s.z) : null;
}

function set(out: HitDir, x: number, z: number): HitDir | null {
  if (Math.abs(x) + Math.abs(z) < 1e-4) return null;
  out.x = x;
  out.z = z;
  return out;
}
